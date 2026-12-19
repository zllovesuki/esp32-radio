import type { RoomState } from './state.ts';
import { BOARD_EXPIRY, BOARD_ONLINE, VIEWER_TIMEOUT } from './state.ts';

const RETRY_DELAY = 2000;

// An overdue permission after a failed revoke stays owned until a retry succeeds.
export function nextDeadline(state: RoomState, phone: number, now = Date.now()) {
  let next = phone;
  const publisher = state.publisher;
  if (publisher) {
    next = Math.min(next, publisher.seen + BOARD_EXPIRY);
    const offline = publisher.seen + BOARD_ONLINE;
    if (Number.isFinite(phone) && offline > now) next = Math.min(next, offline);
  }
  const lease = state.controller;
  if (lease) next = Math.min(next, lease.until > now ? lease.until : now + RETRY_DELAY);
  for (const [id, v] of Object.entries(state.viewers)) {
    if (id === lease?.id) continue;
    next = Math.min(next, v.closing ? now + RETRY_DELAY : v.seen + VIEWER_TIMEOUT);
  }
  return next;
}

export async function schedule(storage: DurableObjectStorage, next: number) {
  if (!Number.isFinite(next)) return;
  // A concurrent webhook may have requested immediate service during an SFU await.
  await storage.transaction(async (tx) => {
    const existing = await tx.getAlarm();
    if (existing === null || existing > next) await tx.setAlarm(Math.max(Date.now(), next));
  });
}
