import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { ApiError } from './api.ts';
import type { RadioApi } from './api.ts';
import type { Joined, RoomStatus } from '@/shared/contracts/signaling.ts';
import { RadioSession } from './session.ts';
import { playbackView } from './playback.ts';

const joined: Joined = {
  id: 'viewer',
  viewerToken: 'capability',
  generation: 'generation',
  sessionDescription: { type: 'offer', sdp: 'v=0' },
};
const status: RoomStatus = {
  online: true,
  viewers: 1,
  controller: null,
  generation: joined.generation,
};

function stubApi(overrides: Partial<RadioApi> = {}): RadioApi {
  return {
    getStatus: async () => status,
    login: async () => ({ ok: true }),
    joinViewer: async () => joined,
    answerViewer: async () => ({
      channels: [
        { id: 1, dataChannelName: 'robot', ordered: true },
        { id: 3, dataChannelName: 'spectrum', ordered: false, maxRetransmits: 0 },
      ],
    }),
    subscribeAudio: async () => ({ sessionDescription: { type: 'offer', sdp: 'v=0' } }),
    renegotiateViewer: async () => ({ ok: true }),
    heartbeatViewer: async () => ({ controller: null }),
    claimControl: async () => ({ controller: joined.id }),
    endCalls: async () => ({ ok: true }),
    releaseControl: async () => ({ controller: null }),
    leaveViewer: async () => ({ ok: true }),
    ...overrides,
  };
}

test('phone participation is independent of a browser audio session', async () => {
  let callers = 2;
  const session = new RadioSession(
    stubApi({
      getStatus: async () => ({
        ...status,
        phone: { number: '+12025550100', pin: '001234', callers },
      }),
      endCalls: async () => {
        callers = 0;
        return { ok: true };
      },
    }),
  );
  await session.refreshStatus();
  assert.equal(session.getSnapshot().room.phone?.callers, 2);
  await session.endCalls();
  assert.equal(session.getSnapshot().room.phone?.callers, 0);
  assert.equal(session.getSnapshot().room.phone?.pin, '001234');
  assert.equal(session.getSnapshot().phase, 'idle');
  assert.equal(session.getSnapshot().room.controller, null);
});

test('a successful status retry clears the failed status operation', async () => {
  let fail = true;
  const session = new RadioSession(
    stubApi({
      getStatus: async () => {
        if (fail) throw new Error('offline');
        return status;
      },
    }),
  );
  await session.refreshStatus();
  assert.match(session.getSnapshot().issues.status!, /unavailable/);
  fail = false;
  await session.refreshStatus();
  assert.equal(session.getSnapshot().room.online, true);
  assert.equal(session.getSnapshot().issues.status, undefined);
});

test('track information follows the current publisher without fetching static assets', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected static metadata request');
  });
  let current: typeof status & {
    track?: { title: string; artist: string; durationMs: number } | null;
  } = {
    ...status,
    track: { title: 'First track', artist: 'Artist', durationMs: 2000 },
  };
  const session = startSession(t, { getStatus: async () => current });
  await Promise.resolve();
  assert.equal(playbackView(session.getSnapshot()).track?.title, 'First track');
  current = {
    ...status,
    generation: 'replacement',
    track: { title: 'Second track', artist: '', durationMs: 4000 },
  };
  await session.refreshStatus();
  assert.equal(playbackView(session.getSnapshot()).track?.title, 'Second track');
  current = { ...status, track: null };
  await session.refreshStatus();
  assert.equal(playbackView(session.getSnapshot()).track, undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

class Channel extends EventTarget {
  label: string;
  readyState = 'open';
  bufferedAmount = 0;
  onmessage?: (event: { data: unknown }) => void;
  onclose?: () => void;
  sent: string[] = [];
  constructor(label: string) {
    super();
    this.label = label;
  }
  send(value: string) {
    this.sent.push(value);
  }
}
class Peer extends EventTarget {
  static instances: Peer[] = [];
  connectionState = 'new';
  iceGatheringState = 'complete';
  localDescription?: RTCSessionDescriptionInit;
  channels: Channel[] = [];
  constructor() {
    super();
    Peer.instances.push(this);
  }
  async createAnswer() {
    return { type: 'answer' as const, sdp: 'v=0' };
  }
  async setLocalDescription(answer: RTCSessionDescriptionInit) {
    this.localDescription = answer;
  }
  async setRemoteDescription() {}
  close() {
    this.connectionState = 'closed';
  }
  createDataChannel(name: string) {
    const channel = new Channel(name);
    this.channels.push(channel);
    return channel;
  }
}

function startSession(
  t: TestContext,
  overrides: Partial<RadioApi> = {},
  audio: Partial<HTMLAudioElement> = {},
) {
  return mountSession(t, overrides, audio).session;
}

function mountSession(
  t: TestContext,
  overrides: Partial<RadioApi>,
  audio: Partial<HTMLAudioElement> = {},
) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const globals = {
    window: new EventTarget(),
    document: { hidden: false },
    RTCPeerConnection: Peer,
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const session = new RadioSession(stubApi(overrides));
  const element = { pause() {}, volume: 0, srcObject: null, ...audio } as HTMLAudioElement;
  const stop = session.start(element);
  t.after(() => {
    stop();
    for (const key of Object.keys(globals)) Reflect.deleteProperty(globalThis, key);
    Peer.instances.length = 0;
  });
  return { session, stop, element };
}

test('cancellation cleans up a viewer allocated after the user disconnected', async (t) => {
  const { promise, resolve } = Promise.withResolvers<Joined>();
  const left: string[] = [];
  const session = startSession(t, {
    joinViewer: () => promise,
    leaveViewer: async (member) => {
      left.push(member.id);
      return { ok: true };
    },
  });
  const connecting = session.connect();
  await session.disconnect();
  resolve(joined);
  await connecting;
  assert.equal(session.getSnapshot().phase, 'idle');
  assert.equal(session.getSnapshot().viewerId, undefined);
  assert.deepEqual(left, [joined.id]);
  assert.ok(Peer.instances.every((peer) => peer.connectionState === 'closed'));
});

test('live song metadata wins over delayed HTTP state and rejects old FFT frames', async (t) => {
  const first = { title: 'First', artist: '', durationMs: 2000 };
  const second = { title: 'Second', artist: 'Artist', durationMs: 3000 };
  const initial = { revision: 0, trackIndex: 0, trackCount: 2, track: first };
  let remote: RoomStatus = { ...status, track: first, nowPlaying: initial };
  const session = startSession(t, { getStatus: async () => remote });
  await session.connect();
  const peer = Peer.instances.at(-1)!;
  const [robot, spectrum] = peer.channels;
  robot.onmessage!({
    data: JSON.stringify({
      event: 'nowPlaying',
      nowPlaying: { ...initial, revision: 1, trackIndex: 1, track: second },
    }),
  });
  assert.equal(playbackView(session.getSnapshot()).track?.title, 'Second');
  await session.refreshStatus();
  assert.equal(playbackView(session.getSnapshot()).track?.title, 'Second');
  const frame = new ArrayBuffer(48);
  const view = new DataView(frame);
  view.setUint8(0, 2);
  view.setUint8(12, 200);
  view.setUint32(4, 100, true);
  view.setUint32(44, 1, true);
  const snapshot = session.getSnapshot();
  const signal = session.signal;
  spectrum.onmessage!({ data: frame });
  assert.equal(session.signal, signal);
  assert.equal(session.getSnapshot(), snapshot);
  assert.equal(signal.frame?.revision, 1);
  robot.onmessage!({
    data: JSON.stringify({ event: 'nowPlaying', nowPlaying: { ...initial, revision: 2 } }),
  });
  assert.equal(session.signal.frame, undefined);
  view.setUint32(4, 120, true);
  spectrum.onmessage!({ data: frame });
  assert.equal(session.signal.frame, undefined);
  assert.equal(peer.connectionState, 'new'); // the fake peer has not been closed/recreated
  remote = { ...status, generation: 'replacement', track: first, nowPlaying: initial };
  await session.refreshStatus();
  assert.equal(session.getSnapshot().nowPlaying?.revision, 0);
  assert.equal(session.getSnapshot().phase, 'idle');
});

test('commands require ownership and acknowledgment; disconnect ignores late channel events', async (t) => {
  const session = startSession(t);
  await session.connect();
  const channel = Peer.instances.at(-1)!.channels[0];
  assert.equal(session.getSnapshot().phase, 'connected');
  session.send({ led: [0, 10, 32] });
  assert.deepEqual(channel.sent, ['ack']);
  await session.toggleControl();
  session.send({ led: [0, 10, 32] });
  session.send({ led: [32, 0, 0] });
  assert.equal(channel.sent.length, 2);
  const command = JSON.parse(channel.sent[1]);
  channel.onmessage!({
    data: JSON.stringify({
      event: 'ack',
      command_id: command.command_id,
      result: 0,
      led: [0, 10, 32],
      paused: false,
    }),
  });
  assert.equal(session.getSnapshot().ack.state, 'confirmed');
  assert.deepEqual(session.getSnapshot().led, [0, 10, 32]);
  session.send({ action: 'pause' });
  const pause = JSON.parse(channel.sent.at(-1)!);
  channel.onmessage!({
    data: JSON.stringify({
      event: 'ack',
      command_id: pause.command_id,
      result: 0,
      led: [0, 10, 32],
      paused: true,
    }),
  });
  assert.equal(playbackView(session.getSnapshot()).paused, true);
  assert.equal(session.getSnapshot().telemetry, undefined);
  assert.equal(session.getSnapshot().telemetryAt, 0);
  session.send({ action: 'play' });
  assert.equal(session.getSnapshot().ack.state, 'pending');
  await session.disconnect();
  t.mock.timers.tick(5000);
  assert.equal(session.getSnapshot().ack.state, 'idle');
  channel.onmessage!({
    data: JSON.stringify({
      event: 'ack',
      command_id: command.command_id,
      result: 0,
      led: [32, 0, 0],
      paused: false,
    }),
  });
  assert.equal(session.getSnapshot().led, undefined);
});

test('heartbeat recovery clears its own error without hiding an interaction failure', async (t) => {
  let fail = true;
  const session = startSession(t, {
    claimControl: async () => {
      throw new Error('Lease request failed');
    },
    heartbeatViewer: async () => {
      if (fail) throw new Error('offline');
      return { controller: null };
    },
  });
  await session.connect();
  await session.toggleControl();
  t.mock.timers.tick(5000);
  await settle();
  assert.match(session.getSnapshot().issues.heartbeat!, /renewal failed/);
  fail = false;
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(session.getSnapshot().issues.heartbeat, undefined);
  assert.equal(session.getSnapshot().issues.control, 'Lease request failed');
});

test('login starts a fresh poll and ignores a late pre-login 401', async () => {
  const old = Promise.withResolvers<RoomStatus>();
  let polls = 0;
  const session = new RadioSession(
    stubApi({
      getStatus: () => (++polls === 1 ? old.promise : Promise.resolve(status)),
    }),
  );
  const pending = session.refreshStatus();
  await session.login('password');
  assert.equal(polls, 2);
  old.reject(new ApiError(401, 'Unauthorized'));
  await pending;
  assert.equal(session.getSnapshot().auth, 'ready');
  assert.equal(session.getSnapshot().room.online, true);
});

test('idle sessions skip clock updates, and cleanup invalidates the outstanding poll', async (t) => {
  const pending = Promise.withResolvers<RoomStatus>();
  const { session, stop } = mountSession(t, { getStatus: () => pending.promise });
  const initial = session.getSnapshot();
  t.mock.timers.tick(4000);
  assert.equal(session.getSnapshot(), initial);
  stop();
  pending.resolve(status);
  await settle();
  assert.equal(session.getSnapshot(), initial);
});

test('closing an acknowledged channel cancels audio negotiation and leaves once', async (t) => {
  const audio = Promise.withResolvers<Awaited<ReturnType<RadioApi['subscribeAudio']>>>();
  const leave = t.mock.fn(stubApi().leaveViewer);
  const renegotiate = t.mock.fn(stubApi().renegotiateViewer);
  const session = startSession(t, {
    subscribeAudio: () => audio.promise,
    renegotiateViewer: renegotiate,
    leaveViewer: leave,
  });
  const connecting = session.connect();
  await settle();
  const peer = Peer.instances.at(-1)!;
  const spectrum = peer.channels[1];
  assert.deepEqual(spectrum.sent, ['ack']);
  spectrum.readyState = 'closed';
  spectrum.onclose!();
  assert.equal(peer.connectionState, 'closed');
  audio.resolve({ sessionDescription: joined.sessionDescription });
  await connecting;
  assert.equal(session.getSnapshot().phase, 'idle');
  assert.equal(leave.mock.callCount(), 1);
  assert.equal(renegotiate.mock.callCount(), 0);
});

test('a closing channel cannot commit the connection before its close event arrives', async (t) => {
  const answer = Promise.withResolvers<{ ok: true }>();
  const session = startSession(t, { renegotiateViewer: () => answer.promise });
  const connecting = session.connect();
  await settle();
  const peer = Peer.instances.at(-1)!;
  peer.channels[0].readyState = 'closing';
  answer.resolve({ ok: true });
  await connecting;
  assert.equal(session.getSnapshot().phase, 'idle');
  assert.match(session.getSnapshot().issues.connection!, /channel closed/);
  assert.equal(peer.connectionState, 'closed');
});

test('a failed attempt finishing cleanup cannot report an error on its replacement', async (t) => {
  const leave = Promise.withResolvers<{ ok: true }>();
  let attempts = 0;
  const session = startSession(t, {
    subscribeAudio: async () => {
      if (++attempts === 1) throw new Error('First connection failed');
      return { sessionDescription: joined.sessionDescription };
    },
    leaveViewer: () => leave.promise,
  });
  const first = session.connect();
  await settle();
  assert.equal(session.getSnapshot().phase, 'idle');
  await session.connect();
  leave.resolve({ ok: true });
  await first;
  assert.equal(session.getSnapshot().phase, 'connected');
  assert.equal(session.getSnapshot().issues.connection, undefined);
});

test('a pending audio retry cannot unmute a replacement connection', async (t) => {
  const play = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const { session, element } = mountSession(
    t,
    {},
    {
      paused: false,
      play: () => {
        started.resolve();
        return play.promise;
      },
    },
  );
  await session.connect();
  await session.toggleAudio();
  assert.equal(session.getSnapshot().muted, true);
  Object.defineProperty(element, 'paused', { value: true });
  const retry = session.toggleAudio();
  await started.promise;
  await session.disconnect();
  await session.connect();
  play.resolve();
  await retry;
  assert.equal(element.muted, true);
  assert.equal(session.getSnapshot().muted, true);
});

for (const operation of ['claim', 'release']) {
  test(`a delayed poll and heartbeat cannot undo a ${operation}`, async (t) => {
    const poll = Promise.withResolvers<RoomStatus>();
    const heartbeat = Promise.withResolvers<{ controller: string | null }>();
    let delayed = false;
    const session = startSession(t, {
      getStatus: () => (delayed ? poll.promise : Promise.resolve(status)),
      heartbeatViewer: () => heartbeat.promise,
    });
    await session.connect();
    if (operation === 'release') await session.toggleControl();
    const controller = session.getSnapshot().room.controller;
    delayed = true;
    t.mock.timers.tick(5000);
    await session.toggleControl();
    heartbeat.resolve({ controller });
    poll.resolve({ ...status, controller, viewers: 3 });
    await settle();
    assert.equal(session.getSnapshot().room.viewers, 3);
    assert.equal(session.held, operation === 'claim');
  });
}

test('polls cannot restore control lost on heartbeat failure before a successful renewal', async (t) => {
  const poll = Promise.withResolvers<RoomStatus>();
  const held = { ...status, controller: joined.id };
  let fail = true;
  let delay = false;
  const session = startSession(t, {
    getStatus: () => (delay ? poll.promise : Promise.resolve(held)),
    heartbeatViewer: async () => {
      if (fail) throw new Error('Offline');
      return { controller: joined.id };
    },
  });
  await session.connect();
  assert.equal(session.held, true);
  delay = true;
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(session.held, false);
  poll.resolve(held);
  await settle();
  assert.equal(session.held, false);
  delay = false;
  await session.refreshStatus();
  assert.equal(session.held, false);
  fail = false;
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(session.held, true);
});

test('disconnect cancels ICE gathering immediately and releases the viewer', async (t) => {
  const leave = t.mock.fn(stubApi().leaveViewer);
  const session = startSession(t, { leaveViewer: leave });
  const connecting = session.connect();
  const peer = Peer.instances.at(-1)!;
  peer.iceGatheringState = 'gathering';
  await settle();
  assert.ok(peer.localDescription);
  await session.disconnect();
  await connecting;
  assert.equal(peer.connectionState, 'closed');
  assert.equal(leave.mock.callCount(), 1);
  assert.equal(session.getSnapshot().issues.connection, undefined);
});

test('an earlier membership cannot expire or block heartbeats for a new connection', async (t) => {
  const old = Promise.withResolvers<{ controller: string | null }>();
  let renewals = 0;
  const session = startSession(t, {
    heartbeatViewer: () =>
      ++renewals === 1 ? old.promise : Promise.resolve({ controller: joined.id }),
  });
  await session.connect();
  t.mock.timers.tick(5000);
  await session.disconnect();
  await session.connect();
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(renewals, 2);
  old.reject(new ApiError(409, 'Previous membership expired'));
  await settle();
  assert.equal(session.held, true);
  assert.equal(session.getSnapshot().phase, 'connected');
});
