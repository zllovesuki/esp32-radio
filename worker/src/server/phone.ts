import type { PhoneStatus } from '@/shared/contracts/signaling.ts';
import type { Publisher } from './room-state.ts';
import type { SfuClient } from './sfu.ts';
import { demand } from './rpc.ts';

export const CALL_SECONDS = 600;
type Call = { connected?: number; checkAt: number; deadline: number; closing?: boolean };
type Line = { generation?: string; calls: Map<string, Call> };
type Notice = { callId: string; ended: boolean };
const prefix = 'sip:';

function makePin() {
  // Discard the incomplete range at the end of the 32-bit space.
  let value: number;
  do value = crypto.getRandomValues(new Uint32Array(1))[0];
  while (value >= 4294000000);
  return (value % 1000000).toString().padStart(6, '0');
}

/** Phone calls outlive browser sessions and need explicit teardown across board boots. */
export class PhoneLine {
  private state: Line = { calls: new Map() };
  private readonly storage: DurableObjectStorage;
  private readonly env: Env;
  private readonly sfu: SfuClient;

  constructor(storage: DurableObjectStorage, env: Env, sfu: SfuClient) {
    this.storage = storage;
    this.env = env;
    this.sfu = sfu;
  }

  async load() {
    this.state = (await this.storage.get<Line>('phone')) ?? this.state;
  }

  // Acknowledge durably even when room signaling is waiting on a slow SFU operation.
  async enqueue(id: string, callId: string, ended: boolean) {
    await this.storage.transaction(async (tx) => {
      await tx.put(prefix + id, { callId, ended });
      await tx.setAlarm(Date.now());
    });
  }

  status(publisher?: Publisher): PhoneStatus | undefined {
    if (!this.env.SIP_CONFIG_ID) return;
    // The publisher owns the PIN. Its normal room save also covers boards that
    // were already online when the operator enabled the phone line.
    if (publisher) publisher.phonePin ??= makePin();
    return {
      number: this.env.TWILIO_PHONE_NUMBER,
      pin: publisher?.phonePin ?? null,
      callers: Array.from(this.state.calls.values()).filter((call) => call.connected).length,
    };
  }

  dial(digits: string | null, publisher?: Publisher) {
    if (!publisher || !this.env.SIP_CONFIG_ID) return 'closed' as const;
    if (digits === null) return 'prompt' as const;
    if (digits !== publisher.phonePin) return 'invalid' as const;
    return { destination: publisher.generation };
  }

  async endCalls() {
    demand(this.env.SIP_CONFIG_ID, 409, 'Dial-in is not configured.');
    for (const call of this.state.calls.values()) {
      call.closing = true;
      call.checkAt = 0;
    }
    await this.storage.put('phone', this.state);
    return { ok: true as const };
  }

  next(publisher?: Publisher) {
    const { generation, calls } = this.state;
    if (calls.size && generation !== publisher?.generation) return Date.now();
    let next = Infinity;
    for (const call of calls.values())
      next = Math.min(next, call.checkAt, call.closing ? Infinity : call.deadline);
    return next;
  }

  async tick(publisher?: Publisher) {
    const events = await this.storage.list<Notice>({ prefix, limit: 128 });
    const { calls } = this.state;
    if (!calls.size && !events.size) return;
    const changed = this.state.generation !== publisher?.generation;
    this.state.generation = publisher?.generation;

    const due = new Set<string>();
    const ended = new Set<string>();
    for (const event of events.values()) {
      due.add(event.callId);
      if (event.ended) ended.add(event.callId);
    }
    for (const [id, call] of calls) {
      if (changed || (!call.closing && call.deadline <= Date.now()) || call.checkAt <= Date.now())
        due.add(id);
    }
    // Coalesce retries and out-of-order notifications. Only Cloudflare's current
    // state authorizes a decision after a timeout or a lost response.
    await Promise.all(
      Array.from(due, async (id) => {
        if (ended.has(id)) return calls.delete(id);
        const call = calls.get(id) ?? { deadline: Date.now() + CALL_SECONDS * 1000, checkAt: 0 };
        try {
          let info = await this.sfu.sip(id);
          if (!info || info.sipConfigId !== this.env.SIP_CONFIG_ID) return calls.delete(id);
          const eligible =
            publisher &&
            info.destination === publisher.generation &&
            !call.closing &&
            call.deadline > Date.now();
          if (!eligible) call.closing = true;
          if (info.status === 'SIP_CALL_STATUS_PENDING') {
            info = eligible
              ? await this.sfu.sip(id, 'accept', {
                  initialMixConfig: {
                    inputs: [{ sessionId: publisher.sessionId, trackName: 'music' }],
                  },
                })
              : await this.sfu.sip(id, 'reject', {
                  statusCode: 480,
                  reason: 'Temporarily Unavailable',
                });
          } else if (!eligible) {
            info = await this.sfu.sip(id, 'terminate', { reason: 'radio_unavailable' });
          }
          if (!info) return calls.delete(id);
          if (info.status === 'SIP_CALL_STATUS_CONNECTED') {
            call.connected = info.connectedAtMs ?? call.connected ?? Date.now();
            call.deadline = call.connected + CALL_SECONDS * 1000;
          }
          call.checkAt = Date.now() + (call.connected ? 20000 : 2000);
        } catch {
          // Keep the ID, even if an accept timed out. Read it back before retrying.
          call.checkAt = Date.now() + 2000;
          console.warn(JSON.stringify({ phase: 'phone', error: 'call_control_retry' }));
        }
        calls.set(id, call);
      }),
    );
    await this.storage.put('phone', this.state);
    if (events.size) await this.storage.delete([...events.keys()]);
    if (events.size === 128) await this.storage.setAlarm(Date.now());
  }
}
