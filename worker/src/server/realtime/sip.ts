import { z } from 'zod';
import { demand } from '@/server/rpc.ts';
import type { SfuClient } from './client.ts';

const callSchema = z.object({
  callId: z.string(),
  sipConfigId: z.string(),
  destination: z.string().optional(),
  status: z.enum([
    'SIP_CALL_STATUS_PENDING',
    'SIP_CALL_STATUS_ACCEPTED',
    'SIP_CALL_STATUS_CONNECTED',
    'SIP_CALL_STATUS_TERMINATED',
  ]),
  connectedAtMs: z.coerce.number().int().nonnegative().optional(),
});

export class SipClient {
  private readonly client: SfuClient;

  constructor(client: SfuClient) {
    this.client = client;
  }

  get(id: string) {
    return this.request(id);
  }
  accept(id: string, sessionId: string) {
    return this.request(id, 'accept', {
      initialMixConfig: { inputs: [{ sessionId, trackName: 'music' }] },
    });
  }
  reject(id: string) {
    return this.request(id, 'reject', { statusCode: 480, reason: 'Temporarily Unavailable' });
  }
  terminate(id: string) {
    return this.request(id, 'terminate', { reason: 'radio_unavailable' });
  }

  private async request(
    callId: string,
    operation?: 'accept' | 'reject' | 'terminate',
    input?: unknown,
  ) {
    const path = '/sip/calls/' + encodeURIComponent(callId) + (operation ? '/' + operation : '');
    const response = await this.client.fetch(path, input, operation ? 'POST' : 'GET', 4000);
    if (response.status === 404 || response.status === 410) return null;
    demand(response.ok, 502, 'Phone service unavailable.');
    const result = callSchema.safeParse(await response.json());
    demand(result.success && result.data.callId === callId, 502, 'Invalid phone response.');
    return result.data.status === 'SIP_CALL_STATUS_TERMINATED' ? null : result.data;
  }
}
