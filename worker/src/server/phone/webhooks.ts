import { Hono } from 'hono';
import { z } from 'zod';
import { parse, parseJson, readBytes } from '@/server/http.ts';
import type { HttpApp } from '@/server/http.ts';
import { demand } from '@/server/rpc.ts';
import { phoneEnabled } from './line.ts';
import { voiceResponse } from './twiml.ts';
import { equal } from '@/server/crypto.ts';
import { room } from '@/server/routes/context.ts';

const app = new Hono<HttpApp>();
const encoder = new TextEncoder();

const eventSchema = z.object({
  id: z.string().min(1).max(256),
  type: z.enum(['sip.incoming_call', 'sip.call_connected', 'sip.call_ended']),
  appId: z.string(),
  sipConfigId: z.string(),
  callId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
});

app.post('/sip', async (c) => {
  const { SIP_SIGNING_SECRET: secret, SIP_CONFIG_ID: configId } = c.env;
  demand(phoneEnabled(c.env) && /^[0-9a-f]{64}$/.test(secret), 404, 'Dial-in is not configured.');
  const id = c.req.header('Webhook-Id');
  const time = c.req.header('Webhook-Timestamp') ?? '';
  const signed = c.req.header('Webhook-Signature') ?? '';
  demand(
    id &&
      /^\d+$/.test(time) &&
      Math.abs(Math.floor(Date.now() / 1000) - Number(time)) <= 300 &&
      /^v1=[0-9a-f]{64}$/.test(signed),
    403,
    'Invalid webhook headers.',
  );
  const bytes = await readBytes(c.req.raw);
  const prefix = encoder.encode(id + '.' + time + '.');
  const message = new Uint8Array(prefix.length + bytes.length);
  message.set(prefix);
  message.set(bytes, prefix.length);
  const digest = Uint8Array.from(signed.slice(3).match(/../g)!, (hex) => parseInt(hex, 16));
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  demand(
    await crypto.subtle.verify('HMAC', key, digest, message),
    403,
    'Invalid webhook signature.',
  );
  const event = parse(eventSchema, parseJson(bytes));
  demand(
    event.id === id && event.appId === c.env.REALTIME_APP_ID && event.sipConfigId === configId,
    403,
    'Unexpected SIP event.',
  );
  await room(c).queueCall(event.id, event.callId, event.type === 'sip.call_ended');
  return c.body(null, 204);
});

app.post('/voice', async (c) => {
  const env = c.env;
  demand(phoneEnabled(env) && env.TWILIO_WEBHOOK_PASSWORD, 404, 'Dial-in is not configured.');
  // A dedicated callback password keeps Twilio account credentials off the Worker.
  const auth = 'Basic ' + btoa('radio:' + env.TWILIO_WEBHOOK_PASSWORD);
  if (!(await equal(c.req.header('Authorization') ?? '', auth)))
    return new Response(null, {
      status: 401,
      headers: { 'WWW-Authenticate': 'Basic realm="Pocket Radio"' },
    });
  const form = new URLSearchParams(new TextDecoder().decode(await readBytes(c.req.raw)));
  demand(form.get('To') === env.TWILIO_PHONE_NUMBER, 403, 'Unexpected phone line.');
  const digits = form.get('Digits');
  const result = await room(c).dial(digits);
  return voiceResponse(result, env);
});

export default app;
