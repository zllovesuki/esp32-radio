import type { Sessions } from '@/server/realtime/sessions.ts';
import { demand } from '@/server/rpc.ts';
import { LEASE_DURATION } from './state.ts';
import type { RoomState, Viewer } from './state.ts';
import type { Save } from './cleanup.ts';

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

export async function claim(
  sfu: Sessions,
  state: RoomState,
  id: string,
  viewer: Viewer,
  save: Save,
) {
  const publisher = state.publisher;
  demand(publisher, 409, 'The board is offline.');
  demand(viewer.channels.length === 2, 409, 'Wait for the data channels to open.');
  await revokeExpired(sfu, state);
  demand(
    !state.controller || state.controller.id === id,
    409,
    'Another listener has control. Try again when it is available.',
  );
  if (!state.controller) {
    // An applied PUT can lose its response. Durably record who to revoke before
    // sending it. A heartbeat cannot renew this expired, unconfirmed lease.
    state.controller = { id, until: 0 };
    await save();
  }
  // Even the current owner may have lost the response to an applied release.
  await sfu.permission(viewer.sessionId, publisher.sessionId, true);
  state.controller = { id, until: Date.now() + LEASE_DURATION };
  return { controller: id };
}
