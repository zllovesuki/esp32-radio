import { channelListSchema } from '@/shared/contracts/channels.ts';
import type { AllocationReceipt } from '@/server/realtime/client.ts';
import type { Sessions } from '@/server/realtime/sessions.ts';
import { demand } from '@/server/rpc.ts';
import type { RoomState, SessionResources, Viewer } from './state.ts';
import { VIEWER_TIMEOUT } from './state.ts';

export type Save = () => Promise<void>;

export function retain(session: SessionResources, save: Save) {
  return async ({ channelIds, mids }: AllocationReceipt) => {
    if (channelIds.length)
      session.pendingChannels = [...new Set([...(session.pendingChannels ?? []), ...channelIds])];
    if (mids.length) session.pendingMids = [...new Set([...(session.pendingMids ?? []), ...mids])];
    if (channelIds.length || mids.length) await save();
  };
}

export async function closePending(sfu: Sessions, session: SessionResources) {
  if (session.pendingChannels?.length) {
    await sfu.closeChannels(session.sessionId, session.pendingChannels);
    delete session.pendingChannels;
  }
  if (session.pendingMids?.length) {
    await sfu.closeTracks(session.sessionId, session.pendingMids);
    delete session.pendingMids;
  }
}

export async function openChannels(
  sfu: Sessions,
  session: SessionResources,
  save: Save,
  publisher?: string,
) {
  if (!session.channels.length) {
    await closePending(sfu, session);
    const result = await sfu.openChannels(session.sessionId, publisher, retain(session, save));
    const parsed = channelListSchema.safeParse(result.dataChannels);
    demand(parsed.success, 502, 'The SFU did not return both data channels.');
    // Only the board opens server-events on stream zero. Viewer IDs are independent.
    demand(
      publisher || parsed.data.every((channel) => channel.id !== 0),
      502,
      'The board reserves channel zero.',
    );
    session.channels = parsed.data;
    delete session.pendingChannels;
  }
  return { channels: session.channels };
}

export async function closeViewer(sfu: Sessions, state: RoomState, id: string, viewer: Viewer) {
  viewer.closing = true;
  // Coalesce provisional and usable IDs so even a partial join takes at most two closes.
  const channels = [
    ...new Set([...(viewer.pendingChannels ?? []), ...viewer.channels.map((c) => c.id)]),
  ];
  const mids = [...new Set([...(viewer.pendingMids ?? []), ...(viewer.mid ? [viewer.mid] : [])])];
  if (channels.length) {
    try {
      await sfu.closeChannels(viewer.sessionId, channels);
      viewer.channels = [];
      delete viewer.pendingChannels;
    } catch {
      /* Retain failed IDs for the next alarm. */
    }
  }
  if (mids.length) {
    try {
      await sfu.closeTracks(viewer.sessionId, mids);
      delete viewer.mid;
      delete viewer.pendingMids;
    } catch {
      /* Track and channel cleanup retry independently. */
    }
  }
  if (
    !viewer.channels.length &&
    !viewer.pendingChannels?.length &&
    !viewer.mid &&
    !viewer.pendingMids?.length
  ) {
    delete state.viewers[id];
  } else {
    // Closing viewers cannot heartbeat. Use their timestamp to rotate failed retries.
    viewer.seen = Date.now();
  }
}

/** One viewer per turn keeps a room full of slow closes from starving the board. */
export async function cleanOneViewer(sfu: Sessions, state: RoomState) {
  const now = Date.now();
  const candidate = Object.entries(state.viewers)
    .filter(
      ([id, v]) => id !== state.controller?.id && (v.closing || now - v.seen >= VIEWER_TIMEOUT),
    )
    .sort(([, a], [, b]) => a.seen - b.seen)[0];
  if (candidate) await closeViewer(sfu, state, ...candidate);
}
