import { digest } from '@/server/crypto.ts';
import {
  startupMetadata,
  checkStartupMetadata,
  heartbeatMetadata,
} from '@/server/publisher-metadata.ts';
import type { Sessions } from '@/server/realtime/sessions.ts';
import { demand } from '@/server/rpc.ts';
import { answerSchema } from '@/shared/contracts/signaling.ts';
import type { DeviceStart } from '@/shared/contracts/signaling.ts';
import type { NowPlaying } from '@/shared/contracts/track.ts';
import { retain } from './cleanup.ts';
import type { Save } from './cleanup.ts';
import type { Publisher, RoomState } from './state.ts';

export function device(state: RoomState, generation: string) {
  const publisher = state.publisher;
  demand(
    publisher && generation === publisher.generation,
    409,
    'Device generation is no longer current.',
  );
  publisher.seen = Date.now();
  return publisher;
}

export function heartbeat(
  state: RoomState,
  value: string | { generation: string; nowPlaying?: NowPlaying },
) {
  // Accept the earlier RPC shape during a compatible Worker rollout.
  const input = typeof value === 'string' ? { generation: value } : value;
  const p = device(state, input.generation);
  if (input.nowPlaying) {
    p.nowPlaying = heartbeatMetadata(p.nowPlaying, input.nowPlaying);
    p.track = p.nowPlaying.track ?? undefined;
  }
  return { ok: true as const };
}

export function discardGeneration(state: RoomState) {
  delete state.controller;
  delete state.publisher;
  state.viewers = {};
}

export async function start(sfu: Sessions, state: RoomState, input: DeviceStart, save: Save) {
  const { sessionDescription: offer, bootId } = input;
  const metadata = startupMetadata(input);
  const offerHash = bootId ? await digest(offer.sdp) : undefined;
  const existing = state.publisher;
  if (bootId && existing?.bootId === bootId) {
    demand(
      existing.offerHash === offerHash,
      409,
      'A boot identifier cannot be reused with another offer.',
    );
    checkStartupMetadata(existing, metadata);
    demand(existing.answer, 409, 'This startup did not complete. Restart the device to recover.');
    existing.seen = Date.now();
    return { generation: existing.generation, sessionDescription: existing.answer };
  }
  const audio = offer.sdp.split(/\r?\nm=/).find((section) => section.startsWith('audio '));
  const mid = audio?.match(/(?:^|\n)a=mid:([^\r\n]+)/)?.[1];
  demand(
    mid && /^[A-Za-z0-9_-]{1,32}$/.test(mid),
    400,
    'The S3 offer must contain an audio track.',
  );
  // Obsolete sessions expire independently. Retire them before any allocation.
  discardGeneration(state);
  await save();
  const publisher: Publisher = {
    sessionId: await sfu.create(),
    generation: crypto.randomUUID(),
    mid,
    ready: false,
    seen: Date.now(),
    channels: [],
    bootId,
    offerHash,
    ...metadata,
    initialNowPlaying: input.nowPlaying,
  };
  state.publisher = publisher;
  const published = await sfu.publish(publisher.sessionId, offer, mid, retain(publisher, save));
  const answer = answerSchema.safeParse(published.sessionDescription);
  demand(answer.success, 502, 'The SFU did not return a publisher answer.');
  publisher.answer = answer.data;
  publisher.pendingMids = publisher.pendingMids?.filter((value) => value !== mid);
  return { generation: publisher.generation, sessionDescription: publisher.answer };
}
