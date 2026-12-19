import { z } from 'zod';
import { descriptionSchema } from '@/shared/contracts/signaling.ts';
import { demand, OperationError } from '@/server/rpc.ts';

const resultSchema = z.object({
  sessionId: z.string().optional(),
  sessionDescription: descriptionSchema.optional(),
  requiresImmediateRenegotiation: z.boolean().optional(),
  errorCode: z.string().optional(),
  dataChannels: z
    .array(
      z.object({
        id: z.number().int().optional(),
        dataChannelName: z.string().optional(),
        ordered: z.boolean().optional(),
        maxRetransmits: z.number().int().optional(),
        errorCode: z.string().optional(),
      }),
    )
    .optional(),
  tracks: z
    .array(
      z.object({
        mid: z.string().optional(),
        trackName: z.string().optional(),
        errorCode: z.string().optional(),
      }),
    )
    .optional(),
});
export type SfuResult = z.infer<typeof resultSchema>;

// A malformed sibling or SDP must not hide a valid allocation receipt.
const receiptsSchema = z
  .object({
    dataChannels: z
      .array(z.object({ id: z.number().int().min(0).max(65534).optional() }).catch({}))
      .catch([]),
    tracks: z.array(z.object({ mid: z.string().min(1).max(128).optional() }).catch({})).catch([]),
  })
  .catch({ dataChannels: [], tracks: [] });
export type AllocationReceipt = { channelIds: number[]; mids: string[] };

export class SfuClient {
  private env: Pick<Env, 'REALTIME_APP_ID' | 'REALTIME_APP_TOKEN'>;
  constructor(env: Pick<Env, 'REALTIME_APP_ID' | 'REALTIME_APP_TOKEN'>) {
    this.env = env;
  }
  async call(
    path: string,
    input?: unknown,
    method = 'POST',
    goneIsClosed = false,
  ): Promise<SfuResult> {
    return this.request(path, input, method, goneIsClosed);
  }
  async allocate(
    path: string,
    input: unknown,
    retain: (receipt: AllocationReceipt) => Promise<void>,
  ): Promise<SfuResult> {
    return this.request(path, input, 'POST', false, retain);
  }
  async fetch(path: string, input: unknown, method: string, timeout: number) {
    try {
      return await fetch(
        `https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(this.env.REALTIME_APP_ID)}${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${this.env.REALTIME_APP_TOKEN}`,
            'Content-Type': 'application/json',
          },
          ...(input === undefined ? {} : { body: JSON.stringify(input) }),
          signal: AbortSignal.timeout(timeout),
          redirect: 'manual',
        },
      );
    } catch {
      throw new OperationError(502, 'Could not reach the SFU. Please reconnect.');
    }
  }
  private async request(
    path: string,
    input: unknown,
    method: string,
    goneIsClosed: boolean,
    retain?: (receipt: AllocationReceipt) => Promise<void>,
  ): Promise<SfuResult> {
    const closing = path.endsWith('/close');
    // Failed closes and revocations are retained. Keep each cleanup turn short
    // enough for heartbeats and lease expiry to make progress between retries.
    const timeout = closing || goneIsClosed ? 2000 : 15000;
    const response = await this.fetch(path, input, method, timeout);
    if ((closing || goneIsClosed) && [404, 410].includes(response.status)) return {};
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new OperationError(502, 'The SFU returned an unreadable response.');
    }
    if (retain) {
      const receipts = receiptsSchema.parse(payload);
      await retain({
        channelIds: [
          ...new Set(receipts.dataChannels.flatMap(({ id }) => (id === undefined ? [] : [id]))),
        ],
        mids: [...new Set(receipts.tracks.flatMap(({ mid }) => (mid === undefined ? [] : [mid])))],
      });
    }
    const parsed = resultSchema.safeParse(payload);
    demand(parsed.success, 502, 'The SFU returned an invalid response.');
    const value = parsed.data;
    // Explicit absence satisfies cleanup whether reported for the request or an item.
    const failed = (item: { errorCode?: string }) =>
      item.errorCode && !(closing && item.errorCode === 'close_track_error');
    if (
      !response.ok ||
      failed(value) ||
      value.tracks?.some(failed) ||
      value.dataChannels?.some(failed)
    ) {
      console.warn(
        JSON.stringify({
          phase: 'sfu',
          operation: path.split('/').slice(-2).join('/'),
          status: response.status,
          errorCode: value.errorCode,
          trackErrorCodes: value.tracks?.flatMap((item) =>
            item.errorCode ? [item.errorCode] : [],
          ),
          dataChannelErrorCodes: value.dataChannels?.flatMap((item) =>
            item.errorCode ? [item.errorCode] : [],
          ),
        }),
      );
    }
    demand(response.ok && !failed(value), 502, `SFU operation failed (${response.status}).`);
    demand(
      !value.dataChannels?.some(failed) && !value.tracks?.some(failed),
      502,
      'The SFU could not configure a channel or track.',
    );
    return value;
  }
}
