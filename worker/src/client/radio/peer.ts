import type { Joined } from '@/shared/contracts/signaling.ts';
import type { Channel } from '@/shared/contracts/channels.ts';
import type { RadioApi } from './api.ts';
import type { SessionState } from './session-state.ts';
import { acknowledge, gatheredAnswer } from './webrtc.ts';

type PeerEvents = {
  track: (track: MediaStreamTrack) => void;
  state: (state: RTCPeerConnectionState) => void;
  receive: (name: Channel['dataChannelName'], data: unknown) => void;
  channelClosed: () => void;
  connectingAudio: () => void;
};

export class RadioPeer {
  private connection = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
  private events: PeerEvents;
  private signal: AbortSignal;
  private readingStats = false;
  robot?: RTCDataChannel;

  constructor(signal: AbortSignal, events: PeerEvents) {
    this.events = events;
    this.signal = signal;
    const peer = this.connection;
    signal.addEventListener('abort', () => peer.close(), { once: true });
    peer.ontrack = ({ track }) => {
      if (!signal.aborted && track.kind === 'audio') events.track(track);
    };
    peer.onconnectionstatechange = () => {
      if (!signal.aborted) events.state(peer.connectionState);
    };
  }

  private openChannel({ dataChannelName, ...options }: Channel) {
    const channel = this.connection.createDataChannel(dataChannelName, {
      negotiated: true,
      ...options,
    });
    channel.binaryType = 'arraybuffer';
    channel.onmessage = ({ data }) => {
      if (!this.signal.aborted) this.events.receive(dataChannelName, data);
    };
    channel.onclose = () => {
      if (!this.signal.aborted) this.events.channelClosed();
    };
    if (dataChannelName === 'robot') this.robot = channel;
    return channel;
  }

  async negotiate(api: RadioApi, viewer: Joined) {
    const { connection, signal } = this;
    await connection.setRemoteDescription(viewer.sessionDescription);
    signal.throwIfAborted();
    const answer = await gatheredAnswer(connection, signal);
    signal.throwIfAborted();
    const response = await api.answerViewer(viewer, answer);
    signal.throwIfAborted();
    const channels = response.channels.map((config) => this.openChannel(config));
    await Promise.all(channels.map((channel) => acknowledge(channel, signal)));
    signal.throwIfAborted();
    this.events.connectingAudio();
    const remote = await api.subscribeAudio(viewer);
    signal.throwIfAborted();
    await connection.setRemoteDescription(remote.sessionDescription);
    signal.throwIfAborted();
    const audioAnswer = await gatheredAnswer(connection, signal);
    signal.throwIfAborted();
    await api.renegotiateViewer(viewer, audioAnswer);
    signal.throwIfAborted();
    // A close event can still be queued when the final HTTP response arrives.
    if (channels.some((channel) => channel.readyState !== 'open'))
      throw new Error('Data channel closed during setup. Try again.');
  }

  async audioStats(previous: SessionState['audio']) {
    if (this.readingStats) return;
    this.readingStats = true;
    try {
      const report = await this.connection.getStats();
      if (this.signal.aborted) return;
      const now = performance.now();
      for (const stat of report.values()) {
        if (stat.type !== 'inbound-rtp' || stat.kind !== 'audio') continue;
        const bytes = Number(stat.bytesReceived ?? 0);
        const packets = Number(stat.packetsReceived ?? 0);
        return {
          bytes,
          packets,
          lost: Number(stat.packetsLost ?? 0),
          kbps: previous.at ? Math.max(0, ((bytes - previous.bytes) * 8) / (now - previous.at)) : 0,
          at: packets > previous.packets ? now : previous.at,
        };
      }
    } catch {
      // Statistics are optional. Media and control keep working.
    } finally {
      this.readingStats = false;
    }
  }
}
