import { expect, test, vi } from 'vitest';
import { exports } from 'cloudflare:workers';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { bindings } from '@tests/helpers/sfu-fixture.ts';
import { createHarness } from './harness.ts';

function voice(digits?: string, authorized = true) {
  const body = new URLSearchParams({ To: bindings.TWILIO_PHONE_NUMBER });
  if (digits !== undefined) body.set('Digits', digits);
  const auth = 'Basic ' + btoa('radio:' + bindings.TWILIO_WEBHOOK_PASSWORD);
  return exports.default.fetch(
    new Request('https://radio.example/webhooks/voice', {
      method: 'POST',
      headers: authorized ? { Authorization: auth } : {},
      body,
    }),
  );
}

async function notify(callId: string, type = 'sip.incoming_call', age = 0, tamper = false) {
  const id = type + ':' + callId;
  const time = Math.floor(Date.now() / 1000) - age;
  const body = JSON.stringify({
    id,
    type,
    callId,
    appId: bindings.REALTIME_APP_ID,
    sipConfigId: bindings.SIP_CONFIG_ID,
  });
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(bindings.SIP_SIGNING_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(id + '.' + time + '.' + body),
  );
  const hex = Array.from(new Uint8Array(signature), (v) => v.toString(16).padStart(2, '0')).join(
    '',
  );
  const response = await exports.default.fetch(
    new Request('https://radio.example/webhooks/sip', {
      method: 'POST',
      body: tamper ? body + ' ' : body,
      headers: {
        'Webhook-Id': id,
        'Webhook-Timestamp': String(time),
        'Webhook-Signature': 'v1=' + hex,
      },
    }),
  );
  await response.text();
  return response.status;
}

async function setup() {
  const connected = new Map<string, number>();
  const ended = new Set<string>();
  let destination = '';
  let loseAnswer = false;
  const failLookup = new Set<string>();
  const h = createHarness(({ path }) => {
    const match = path.match(/\/sip\/calls\/([^/]+)(?:\/(\w+))?$/);
    if (!match) return;
    const [, callId, action] = match;
    if (!action && failLookup.has(callId)) return new Response(null, { status: 503 });
    if (action === 'accept') {
      connected.set(callId, Date.now());
      if (loseAnswer) return new Response(null, { status: 503 });
    }
    if (action === 'reject' || action === 'terminate') ended.add(callId);
    const status = ended.has(callId)
      ? 'TERMINATED'
      : connected.has(callId)
        ? 'CONNECTED'
        : 'PENDING';
    return Response.json({
      sipConfigId: bindings.SIP_CONFIG_ID,
      callId,
      destination,
      status: 'SIP_CALL_STATUS_' + status,
      connectedAtMs: connected.get(callId)?.toString(),
    });
  });
  const endCalls = () => h.call('/phone', { action: 'end' });
  expect((await endCalls()).status).toBe(401);
  expect((await h.call('/status')).status).toBe(401);
  await h.login();
  const { identity } = await h.start();
  expect((await h.status()).viewers).toBe(0);
  const pin = (await h.status()).phone!.pin!;
  expect(pin).toMatch(/^\d{6}$/);
  const xml = await (await voice(pin)).text();
  expect(xml).toContain('timeLimit="600"');
  expect(xml).toContain('password="a&amp;b"');
  expect(xml).toContain('sip:test-user@sip.rtc.live.cloudflare.com;destination=');
  destination = xml.match(/;destination=([\w-]+);transport=tls/)![1];
  return {
    ...h,
    endCalls,
    pin,
    ended,
    failLookup,
    loseAnswer: () => {
      loseAnswer = true;
    },
    async keepOnlineUntil(time: number) {
      for (let at = Date.now(); at < time; at += 20000) {
        vi.setSystemTime(Math.min(at + 20000, time));
        expect((await h.room.deviceHeartbeat(identity)).ok).toBe(true);
      }
    },
    tick: () => runDurableObjectAlarm(h.room),
  };
}

test('the voice webhook checks its own password, the PIN and current publisher', async () => {
  const h = await setup();
  const denied = await voice(undefined, false);
  expect(denied.status).toBe(401);
  expect(denied.headers.get('WWW-Authenticate')).toContain('Basic');
  expect(await (await voice()).text()).toContain('<Gather');
  expect(await (await voice(h.pin === '111111' ? '222222' : '111111')).text()).not.toContain(
    '<Sip',
  );
  expect(await notify('one', 'sip.incoming_call', 301)).toBe(403);
  expect(await notify('one', 'sip.incoming_call', 0, true)).toBe(403);
  await h.start({ bootId: 'b'.repeat(32) });
  await notify('late');
  await h.tick();
  expect(h.ended.has('late')).toBe(true);
  expect(h.calls.some((c) => c.path.endsWith('/accept'))).toBe(false);
});

test('multiple calls share one music publication and hang up independently', async () => {
  const h = await setup();
  expect(await notify('one')).toBe(204);
  expect(await notify('two')).toBe(204);
  await h.tick();
  await notify('one');
  await notify('two', 'sip.call_connected');
  await h.tick();
  const accepted = h.calls.filter((c) => c.path.endsWith('/accept'));
  expect(accepted).toHaveLength(2);
  for (const call of accepted)
    expect(call.input.initialMixConfig).toEqual({
      inputs: [{ sessionId: 'session-1', trackName: 'music' }],
    });
  expect(h.allocations()).toBe(1);
  const status = await h.status();
  expect(status.phone?.callers).toBe(2);
  expect(status.viewers).toBe(0);
  expect(status.phone?.pin).toBe(h.pin);
  h.ended.add('one');
  await notify('one', 'sip.call_ended');
  await h.tick();
  await notify('one', 'sip.call_connected');
  await h.tick();
  expect((await h.status()).phone?.callers).toBe(1);
  expect((await h.endCalls()).status).toBe(200);
  await h.tick();
  expect(h.ended.has('two')).toBe(true);
  expect((await h.status()).phone?.callers).toBe(0);
  expect((await h.status()).phone?.pin).toBe(h.pin);
});

test('unknown acceptance recovers from call state and a reboot closes the original call', async () => {
  const h = await setup();
  h.loseAnswer();
  await notify('uncertain');
  await h.tick();
  // Avoid racing the real retry timer during forced eviction.
  await runInDurableObject(h.room, (_instance, state) => state.storage.deleteAlarm());
  await h.evict();
  expect((await h.status()).phone?.pin).toBe(h.pin);
  await notify('uncertain');
  await h.tick();
  expect(h.calls.filter((c) => c.path.endsWith('/accept'))).toHaveLength(1);
  expect((await h.status()).phone?.callers).toBe(1);
  await h.start({ bootId: 'b'.repeat(32) });
  await h.tick();
  expect(h.ended.has('uncertain')).toBe(true);
  expect((await h.status()).phone?.pin).toMatch(/^\d{6}$/);
});

test('each caller gets ten minutes and the PIN stays available while the board is online', async () => {
  const h = await setup();
  vi.useFakeTimers({ toFake: ['Date'] });
  const now = Date.now();
  await notify('first');
  await h.tick();
  await h.keepOnlineUntil(now + 10000);
  await notify('second');
  await h.tick();
  await h.keepOnlineUntil(now + 601000);
  await h.tick();
  expect([...h.ended]).toEqual(['first']);
  await h.keepOnlineUntil(now + 611000);
  await h.tick();
  expect(h.ended.has('second')).toBe(true);
  expect(await (await voice(h.pin)).text()).toContain('<Sip');
  vi.setSystemTime(now + 640000);
  expect((await h.status()).phone?.pin).toBeNull();
  expect(await (await voice(h.pin)).text()).toContain('<Reject');
});

test('an expired call backs off on lookup failure while the other caller keeps listening', async () => {
  const h = await setup();
  vi.useFakeTimers({ toFake: ['Date'] });
  const now = Date.now();
  await notify('first');
  await h.tick();
  await h.keepOnlineUntil(now + 10000);
  await notify('second');
  await h.tick();
  await h.keepOnlineUntil(now + 601000);
  h.failLookup.add('first');
  await h.tick();
  expect(await runInDurableObject(h.room, (_, state) => state.storage.getAlarm())).toBe(
    Date.now() + 2000,
  );
  await h.evict();
  h.failLookup.clear();
  vi.setSystemTime(now + 603000);
  await h.tick();
  expect([...h.ended]).toEqual(['first']);
  expect((await h.status()).phone).toMatchObject({ callers: 1, pin: h.pin });
});
