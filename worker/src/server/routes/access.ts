import { Hono } from 'hono';
import { loginSchema, phoneActionSchema } from '@/shared/contracts/signaling.ts';
import { login } from '@/server/auth.ts';
import type { HttpApp } from '@/server/http.ts';
import { input, result, room } from './context.ts';

const app = new Hono<HttpApp>();
app.post('/login', async (c) => login((await input(c, loginSchema)).password, c));
app.get('/status', async (c) => result(c, await room(c).getStatus()));
app.post('/phone', async (c) => {
  await input(c, phoneActionSchema);
  return result(c, await room(c).endCalls());
});

export default app;
