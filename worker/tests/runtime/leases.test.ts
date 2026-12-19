import { expect, test, vi } from 'vitest';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { createHarness, device } from './harness.ts';

test('failed revocation retains the controller until a successful retry', async () => {
  let failRevoke = false;
  const h = await createHarness(({ path, input }) =>
    path.endsWith('/datachannels/update') && input.dataChannels[0].canReply === false && failRevoke
      ? Response.json({ errorCode: 'retry_later' }, { status: 503 })
      : undefined,
  );
  await h.login();
  await h.start();
  const a = await h.viewer(),
    b = await h.viewer();
  expect((await h.call(`/viewers/${a.id}/claim`, {}, a.owner)).status).toBe(200);
  failRevoke = true;
  expect((await h.call(`/viewers/${a.id}/release`, {}, a.owner)).status).toBe(502);
  expect((await h.status()).controller).toBe(a.id);
  expect((await h.call(`/viewers/${b.id}/claim`, {}, b.owner)).status).toBe(409);
  failRevoke = false;
  expect((await h.call(`/viewers/${a.id}/release`, {}, a.owner)).status).toBe(200);
  expect((await h.call(`/viewers/${b.id}/claim`, {}, b.owner)).status).toBe(200);
});

test('reclaiming after a lost release response restores reply permission', async () => {
  let canReply = false;
  const h = createHarness(({ path, input }) => {
    if (!path.endsWith('/datachannels/update')) return;
    canReply = input.dataChannels[0].canReply === true;
    if (!canReply) return new Response('unreadable');
  });
  await h.login();
  await h.start();
  const v = await h.viewer();
  expect((await h.call(`/viewers/${v.id}/claim`, {}, v.owner)).status).toBe(200);
  expect((await h.call(`/viewers/${v.id}/release`, {}, v.owner)).status).toBe(502);
  expect(canReply).toBe(false);
  expect((await h.status()).controller).toBe(v.id);
  expect((await h.call(`/viewers/${v.id}/claim`, {}, v.owner)).status).toBe(200);
  expect(canReply).toBe(true);
});

test('status polling keeps the earliest alarm and an expired lease revokes SFU permission', async () => {
  const h = createHarness();
  await h.login();
  await h.start();
  const v = await h.viewer();
  expect((await h.call(`/viewers/${v.id}/claim`, {}, v.owner)).status).toBe(200);
  const scheduled = await runInDurableObject(h.room, (_instance, state) =>
    state.storage.getAlarm(),
  );
  expect(scheduled).not.toBeNull();
  vi.useFakeTimers({ toFake: ['Date'] });
  const now = Date.now();
  for (let i = 1; i <= 5; i++) {
    vi.setSystemTime(now + i * 1000);
    await h.status();
    expect(await runInDurableObject(h.room, (_instance, state) => state.storage.getAlarm())).toBe(
      scheduled,
    );
  }
  vi.setSystemTime(now + 16000);
  expect(await runDurableObjectAlarm(h.room)).toBe(true);
  expect((await h.status()).controller).toBeNull();
  expect(
    h.calls.some(
      (call) =>
        call.path.endsWith('/datachannels/update') && call.input.dataChannels[0].canReply === false,
    ),
  ).toBe(true);
});

test('publisher expiry discards its whole generation and stops cleanup alarms', async () => {
  let expired = false;
  const h = createHarness(() =>
    expired ? Response.json({ errorCode: 'internal_error' }, { status: 503 }) : undefined,
  );
  await h.login();
  const previous = await h.start();
  const viewer = await h.viewer();
  expect((await h.call(`/viewers/${viewer.id}/claim`, {}, viewer.owner)).status).toBe(200);
  const before = h.calls.length;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + 91000);
  expired = true;
  expect(await runDurableObjectAlarm(h.room)).toBe(true);
  expect(h.calls).toHaveLength(before);
  await h.evict();
  expect(await h.status()).toMatchObject({
    online: false,
    generation: null,
    viewers: 0,
    controller: null,
  });
  expect(await runInDurableObject(h.room, (_instance, state) => state.storage.getAlarm())).toBe(
    null,
  );
  expect((await h.call('/device/heartbeat', previous.identity, device)).status).toBe(409);
  expect((await h.call(`/viewers/${viewer.id}/heartbeat`, {}, viewer.owner)).status).toBe(403);
  expired = false;
  await h.start({ bootId: 'b'.repeat(32) });
  expect((await h.status()).online).toBe(true);
});

test('a lost grant response must be revoked before a new controller, even across eviction', async () => {
  let owner = '',
    failRevoke = true,
    loseGrant = true;
  const h = createHarness(({ path, input }) => {
    if (!path.endsWith('/datachannels/update')) return;
    const session = path.split('/').at(-3)!;
    if (input.dataChannels[0].canReply) {
      expect(owner).toBe('');
      owner = session;
      if (loseGrant) return new Response('unreadable');
    } else {
      expect(session).toBe(owner);
      if (failRevoke) return new Response(null, { status: 503 });
      owner = '';
    }
  });
  await h.login();
  await h.start();
  const a = await h.viewer();
  expect((await h.call(`/viewers/${a.id}/claim`, {}, a.owner)).status).toBe(502);
  expect(owner).toBe('session-2');
  await h.evict();
  expect((await h.status()).controller).toBeNull();
  expect(await (await h.call(`/viewers/${a.id}/heartbeat`, {}, a.owner)).json()).toEqual({
    controller: null,
  });
  // Listening is still allowed while the uncertain permission is being revoked.
  const b = await h.viewer();
  loseGrant = false;
  expect((await h.call(`/viewers/${b.id}/claim`, {}, b.owner)).status).toBe(502);
  expect(owner).toBe('session-2');
  failRevoke = false;
  expect((await h.call(`/viewers/${b.id}/claim`, {}, b.owner)).status).toBe(200);
  expect(owner).toBe('session-3');
});
