import type { Sessions } from '@/server/realtime/sessions.ts';
import { demand } from '@/server/rpc.ts';
import { LEASE_DURATION } from './state.ts';
import type { RoomState, Viewer } from './state.ts';

export function activeController(state: RoomState) {
  const lease = state.controller;
  return lease && lease.until > Date.now() ? lease.id : null;
}

export async function release(sfu: Sessions, state: RoomState, id: string) {
  if (state.controller?.id !== id) return;
  const viewer = state.viewers[id];
  if (viewer?.channels.length && state.publisher)
    await sfu.permission(viewer.sessionId, state.publisher.sessionId, false);
  delete state.controller;
}

export async function revokeExpired(sfu: Sessions, state: RoomState) {
  if (state.controller && !activeController(state)) await release(sfu, state, state.controller.id);
}

export async function claim(sfu: Sessions, state: RoomState, id: string, viewer: Viewer) {
  const publisher = state.publisher;
  demand(publisher, 409, 'The board is offline.');
  demand(viewer.channels.length === 2, 409, 'Wait for the data channels to open.');
  await revokeExpired(sfu, state);
  demand(
    !state.controller || state.controller.id === id,
    409,
    'Another listener has control. Try again when it is available.',
  );
  await sfu.permission(viewer.sessionId, publisher.sessionId, true);
  state.controller = { id, until: Date.now() + LEASE_DURATION };
  return { controller: id };
}
