import type { Sessions } from '@/server/realtime/sessions.ts';
import { demand } from '@/server/rpc.ts';
import { offerSchema } from '@/shared/contracts/signaling.ts';
import type { ViewerKey } from '@/shared/contracts/signaling.ts';
import { cleanOneViewer, closePending, retain } from './cleanup.ts';
import type { Save } from './cleanup.ts';
import { onlinePublisher, VIEWER_LIMIT, VIEWER_TIMEOUT } from './state.ts';
import type { RoomState, Viewer } from './state.ts';

export function publisher(state: RoomState) {
  const current = onlinePublisher(state);
  demand(current, 409, 'The board is offline. Try again when it is online.');
  return current;
}

export function viewer(state: RoomState, key: ViewerKey): Viewer {
  const v = state.viewers[key.id];
  demand(v && key.token === v.token, 403, 'This browser does not own that viewer session.');
  demand(
    !v.closing &&
      v.generation === state.publisher?.generation &&
      Date.now() - v.seen < VIEWER_TIMEOUT,
    409,
    'The S3 session changed. Reconnect to the radio.',
  );
  v.seen = Date.now();
  return v;
}

export async function join(sfu: Sessions, state: RoomState) {
  const { generation } = publisher(state);
  if (Object.keys(state.viewers).length >= VIEWER_LIMIT) await cleanOneViewer(sfu, state);
  demand(
    Object.keys(state.viewers).length < VIEWER_LIMIT,
    429,
    'All 8 listener spots are in use. Try again later.',
  );
  const sessionId = await sfu.create();
  const transport = await sfu.establish(sessionId);
  const offer = offerSchema.safeParse(transport.sessionDescription);
  demand(offer.success, 502, 'The SFU did not return a viewer offer.');
  // Until we have an offer the browser has no viewer key with which to leave.
  const id = crypto.randomUUID(),
    token = crypto.randomUUID();
  state.viewers[id] = { sessionId, token, generation, seen: Date.now(), channels: [] };
  return { id, viewerToken: token, generation, sessionDescription: offer.data };
}

export async function subscribe(sfu: Sessions, state: RoomState, key: ViewerKey, save: Save) {
  const v = viewer(state, key),
    p = publisher(state);
  demand(!v.mid, 409, 'Audio is already subscribed.');
  await closePending(sfu, v);
  const result = await sfu.subscribe(v.sessionId, p.sessionId, retain(v, save));
  const mid = result.tracks?.[0]?.mid;
  const offer = offerSchema.safeParse(result.sessionDescription);
  demand(offer.success && mid, 502, 'The SFU did not return an audio offer.');
  v.mid = mid;
  v.pendingMids = v.pendingMids?.filter((value) => value !== mid);
  return { sessionDescription: offer.data };
}
