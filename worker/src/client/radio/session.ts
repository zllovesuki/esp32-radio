import type { Command } from '@/shared/contracts/robot.ts';
import type { NowPlaying } from '@/shared/contracts/track.ts';
import { radioApi, ApiError, errorText } from './api.ts';
import type { RadioApi } from './api.ts';
import { Commands } from './commands.ts';
import { Membership, leaveViewer } from './membership.ts';
import { RadioPeer } from './peer.ts';
import { PersonalAudio } from './personal-audio.ts';
import { acceptMetadata, matchesPlayback } from './playback.ts';
import { parseRobot, parseSpectrum } from './protocol.ts';
import { initialState } from './session-state.ts';
import type { IssueSource, SessionState, SignalBuffer } from './session-state.ts';

/** React subscribes to session snapshots. The canvas reads the signal buffer directly. */
export class RadioSession {
  readonly signal: SignalBuffer = { at: 0, count: 0 };
  private state = initialState();
  private listeners = new Set<() => void>();
  private api: RadioApi;
  private commands = new Commands();
  private audio?: PersonalAudio;
  private connection?: AbortController;
  private peer?: RadioPeer;
  private membership?: Membership;
  private poll?: symbol;
  private clock?: ReturnType<typeof setInterval>;
  private mount = 0;

  constructor(api: RadioApi = radioApi) {
    this.api = api;
  }
  getSnapshot = (): SessionState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  private issue(source: IssueSource, message?: string) {
    this.update({ issues: { ...this.state.issues, [source]: message } });
  }
  get held(): boolean {
    return this.state.phase === 'connected' && this.state.room.controller === this.state.viewerId;
  }

  start(element: HTMLAudioElement): () => void {
    if (this.audio?.element !== element) this.audio = new PersonalAudio(element);
    element.volume = this.state.volume;
    element.muted = this.state.muted;
    void this.refreshStatus();
    const timer = setInterval(() => {
      if (!document.hidden) void this.refreshStatus();
      if (this.state.phase === 'connected') void this.heartbeat();
    }, 5000);
    const pagehide = () => {
      this.membership?.beacon();
      if (this.connection) void this.disconnect();
    };
    window.addEventListener('pagehide', pagehide);
    return () => {
      ++this.mount;
      this.poll = undefined;
      clearInterval(timer);
      window.removeEventListener('pagehide', pagehide);
      if (this.connection) void this.disconnect();
      this.audio?.suspend();
      if (this.state.phoneBusy) this.update({ phoneBusy: false });
    };
  }

  async refreshStatus(): Promise<void> {
    if (this.poll) return;
    const poll = Symbol();
    this.poll = poll;
    const resolveController = this.membership?.pollController();
    try {
      const room = await this.api.getStatus();
      if (poll !== this.poll) return;
      const changed = room.generation !== this.state.room.generation;
      if (changed) {
        this.signal.frame = undefined;
        this.signal.at = 0;
      }
      this.update({
        room:
          resolveController && room.generation === this.membership?.viewer.generation
            ? {
                ...room,
                controller: resolveController(room.controller, this.state.room.controller),
              }
            : room,
        auth: 'ready',
        issues: { ...this.state.issues, status: undefined },
        ...(changed ? { nowPlaying: undefined, paused: undefined } : {}),
      });
      if (room.nowPlaying) this.acceptNowPlaying(room.nowPlaying);
      if (
        this.membership &&
        (!room.online || room.generation !== this.membership.viewer.generation)
      ) {
        await this.disconnect('Board connection changed. Start listening when it is online.');
      } else if (this.state.phase === 'idle') {
        this.update({
          message: room.online
            ? 'Board online. Start listening.'
            : 'Board offline. You can still explore the diagram.',
        });
      }
    } catch (error) {
      if (poll !== this.poll) return;
      if (error instanceof ApiError && error.status === 401) {
        this.issue('status');
        this.update({ auth: 'required', room: { ...this.state.room, phone: undefined } });
        if (this.connection) await this.disconnect('Enter the viewer password to reconnect.');
      } else {
        this.issue('status', 'Radio service unavailable. Retrying shortly.');
      }
    } finally {
      if (this.poll === poll) this.poll = undefined;
    }
  }

  async login(password: string): Promise<void> {
    const mount = this.mount;
    await this.api.login(password);
    if (mount !== this.mount) return;
    this.poll = undefined;
    this.update({ auth: 'ready', issues: { ...this.state.issues, connection: undefined } });
    await this.refreshStatus();
  }

  async connect(): Promise<void> {
    if (this.state.phase !== 'idle' || !this.audio) return;
    const audio = this.audio;
    this.connection = new AbortController();
    const { signal } = this.connection;
    this.update({
      phase: 'connecting',
      message: 'Opening data channels…',
      issues: { ...this.state.issues, connection: undefined },
    });
    try {
      // Resume within the user gesture. There is no microphone or camera track.
      const resumed = audio.resume();
      if (resumed) await resumed;
      signal.throwIfAborted();
      const peer = new RadioPeer(signal, {
        track: (track) => void audio.attach(track, (audioBlocked) => this.update({ audioBlocked })),
        state: (state) => this.peerState(state),
        receive: (name, data) => this.receive(name, data),
        channelClosed: () => void this.disconnect('Data channel closed. Start listening again.'),
        connectingAudio: () => this.update({ message: 'Connecting audio…' }),
      });
      this.peer = peer;
      const viewer = await this.api.joinViewer();
      if (signal.aborted) {
        await leaveViewer(this.api, viewer);
        return;
      }
      // A poll started before this viewer joined describes an earlier membership.
      this.poll = undefined;
      this.membership = new Membership(this.api, viewer);
      this.update({ viewerId: viewer.id });
      await peer.negotiate(this.api, viewer);
      if (signal.aborted) return;
      this.clock = setInterval(() => void this.tick(peer), 1000);
      this.update({ phase: 'connected', message: 'Connected to the board.' });
      this.poll = undefined;
      await this.refreshStatus();
    } catch (error) {
      if (signal.aborted) return;
      this.issue('connection', errorText(error));
      await this.disconnect();
    }
  }

  private peerState(state: RTCPeerConnectionState) {
    if (state === 'failed' || state === 'closed')
      void this.disconnect('Connection closed. Start listening again.');
    else if (state === 'disconnected')
      this.update({ message: 'Connection interrupted. Waiting for the signal…' });
    else if (state === 'connected' && this.state.phase === 'connected')
      this.update({ message: 'Connected to the board.' });
  }

  private async tick(peer: RadioPeer) {
    this.update({ now: performance.now(), spectrumCount: this.signal.count });
    const audio = await peer.audioStats(this.state.audio);
    if (audio && peer === this.peer) this.update({ audio });
  }

  async disconnect(message = 'Disconnected. Shared playback is unchanged.'): Promise<void> {
    const leaving = this.membership;
    this.membership = undefined;
    this.poll = undefined;
    clearInterval(this.clock);
    this.connection?.abort();
    this.connection = undefined;
    this.peer = undefined;
    this.audio?.stop();
    this.commands.clear();
    this.signal.frame = undefined;
    this.signal.at = 0;
    this.signal.count = 0;
    const initial = initialState();
    this.update({
      phase: 'idle',
      viewerId: undefined,
      paused: undefined,
      issues: { status: this.state.issues.status, connection: this.state.issues.connection },
      telemetry: undefined,
      led: undefined,
      telemetryAt: 0,
      received: 0,
      spectrumCount: 0,
      audio: initial.audio,
      ack: initial.ack,
      busy: false,
      audioBlocked: false,
      message,
    });
    if (leaving) await leaveViewer(this.api, leaving.viewer);
  }

  private setController(controller: string | null, heartbeat?: string) {
    this.update({
      issues: { ...this.state.issues, heartbeat },
      room: { ...this.state.room, controller },
    });
  }

  private async heartbeat() {
    const member = this.membership;
    if (!member) return;
    try {
      const result = await member.heartbeat();
      if (result && this.membership === member) this.setController(result.controller);
    } catch (error) {
      if (this.membership !== member) return;
      this.setController(null, 'Connection renewal failed. Controls are unavailable.');
      if (error instanceof ApiError && [401, 403, 409].includes(error.status))
        await this.disconnect('Session expired. Start listening again.');
    }
  }

  async toggleControl(): Promise<void> {
    const member = this.membership;
    if (!member || this.state.phase !== 'connected' || this.state.busy) return;
    this.update({ busy: true, issues: { ...this.state.issues, control: undefined } });
    try {
      const result = await member.toggle(this.held);
      if (this.membership === member) this.setController(result.controller);
    } catch (error) {
      if (this.membership === member) this.issue('control', errorText(error));
    } finally {
      if (this.membership === member) this.update({ busy: false });
    }
  }

  async endCalls() {
    if (this.state.auth !== 'ready' || !this.state.room.phone?.callers || this.state.phoneBusy)
      return;
    const mount = this.mount;
    this.update({ phoneBusy: true, issues: { ...this.state.issues, phone: undefined } });
    try {
      await this.api.endCalls();
      if (mount !== this.mount) return;
      this.poll = undefined;
      await this.refreshStatus();
    } catch (error) {
      if (mount === this.mount) this.issue('phone', errorText(error));
    } finally {
      if (mount === this.mount) this.update({ phoneBusy: false });
    }
  }

  send(command: Command): void {
    if (this.held && this.peer?.robot)
      this.commands.send(this.peer.robot, command, (ack) => this.update({ ack }));
  }

  private acceptNowPlaying(next: NowPlaying) {
    const previous = this.state.nowPlaying;
    if (acceptMetadata(previous, next) === previous) return;
    this.signal.frame = undefined;
    this.signal.at = 0;
    this.update({ nowPlaying: next });
  }

  private receive(channel: 'robot' | 'spectrum', data: unknown) {
    const now = performance.now();
    if (channel === 'spectrum') {
      const frame = parseSpectrum(data, this.signal.frame?.pts);
      if (frame && matchesPlayback(frame.revision, this.state.nowPlaying)) {
        this.signal.frame = frame;
        this.signal.at = now;
        ++this.signal.count;
      }
      return;
    }
    const message = parseRobot(data);
    if (!message) return;
    if (message.event === 'nowPlaying') {
      this.acceptNowPlaying(message.nowPlaying);
    } else if (message.event === 'telemetry') {
      if (!matchesPlayback(message.playbackRevision, this.state.nowPlaying)) return;
      this.update({
        telemetry: message,
        paused: message.paused,
        led: message.led,
        telemetryAt: now,
        now,
        received: this.state.received + 1,
      });
    } else {
      const ack = this.commands.confirm(message, now);
      if (ack) this.update({ led: message.led, paused: message.paused, ack });
    }
  }

  async toggleAudio(): Promise<void> {
    if (!this.audio || this.state.phase !== 'connected') return;
    const peer = this.peer;
    const result = await this.audio.toggle(this.state.audioBlocked);
    if (result && this.peer === peer) this.update(result);
  }

  setVolume(volume: number) {
    const clamped = Math.max(0, Math.min(1, volume));
    if (this.audio) this.audio.element.volume = clamped;
    this.update({ volume: clamped });
  }
}
