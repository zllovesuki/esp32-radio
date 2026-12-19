import { CHANNEL_PROFILES } from '@/shared/contracts/channels.ts';
import type { Description } from '@/shared/contracts/signaling.ts';
import { demand } from '@/server/rpc.ts';
import type { AllocationReceipt, SfuClient } from './client.ts';

type Retain = (receipt: AllocationReceipt) => Promise<void>;

/** Cloudflare session operations. Allocation receipts precede response validation. */
export class Sessions {
  private readonly client: SfuClient;
  constructor(client: SfuClient) {
    this.client = client;
  }

  async create() {
    const { sessionId } = await this.client.call('/sessions/new');
    demand(sessionId, 502, 'The SFU did not create a session.');
    return sessionId;
  }

  establish(session: string) {
    return this.client.call(`/sessions/${session}/datachannels/establish`, {
      dataChannel: { location: 'remote', dataChannelName: 'server-events' },
    });
  }

  renegotiate(session: string, answer: Description) {
    return this.client.call(
      `/sessions/${session}/renegotiate`,
      { sessionDescription: answer },
      'PUT',
    );
  }

  publish(session: string, offer: Description, mid: string, retain: Retain) {
    return this.client.allocate(
      `/sessions/${session}/tracks/new`,
      {
        sessionDescription: offer,
        tracks: [{ location: 'local', mid, trackName: 'music' }],
      },
      retain,
    );
  }

  subscribe(session: string, publisher: string, retain: Retain) {
    return this.client.allocate(
      `/sessions/${session}/tracks/new`,
      {
        tracks: [{ location: 'remote', sessionId: publisher, trackName: 'music' }],
      },
      retain,
    );
  }

  openChannels(session: string, publisher: string | undefined, retain: Retain) {
    const dataChannels = CHANNEL_PROFILES.map((profile) =>
      publisher
        ? {
            ...profile,
            location: 'remote',
            sessionId: publisher,
            waitForAck: true,
            canReply: false,
          }
        : { ...profile, location: 'local' },
    );
    return this.client.allocate(`/sessions/${session}/datachannels/new`, { dataChannels }, retain);
  }

  permission(session: string, publisher: string, enabled: boolean) {
    return this.client.call(
      `/sessions/${session}/datachannels/update`,
      {
        dataChannels: [
          { location: 'remote', sessionId: publisher, dataChannelName: 'robot', canReply: enabled },
        ],
      },
      'PUT',
      !enabled,
    );
  }

  closeChannels(session: string, ids: number[]) {
    return this.client.call(
      `/sessions/${session}/datachannels/close`,
      { dataChannels: ids.map((id) => ({ id })) },
      'PUT',
    );
  }

  closeTracks(session: string, mids: string[]) {
    return this.client.call(
      `/sessions/${session}/tracks/close`,
      { tracks: mids.map((mid) => ({ mid })), force: true },
      'PUT',
    );
  }
}
