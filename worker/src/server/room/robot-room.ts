import { DurableObject } from 'cloudflare:workers';
import { PhoneLine } from '@/server/phone/line.ts';
import { SfuClient } from '@/server/realtime/client.ts';
import { Sessions } from '@/server/realtime/sessions.ts';
import { SipClient } from '@/server/realtime/sip.ts';
import { demand, OperationError } from '@/server/rpc.ts';
import type { RpcResult } from '@/server/rpc.ts';
import type {
  Description,
  DeviceStart,
  RoomStatus,
  ViewerKey,
} from '@/shared/contracts/signaling.ts';
import type { NowPlaying } from '@/shared/contracts/track.ts';
import { nextDeadline, schedule } from './alarms.ts';
import { cleanOneViewer, closeViewer, openChannels } from './cleanup.ts';
import { activeController, claim, release, revokeExpired } from './control.ts';
import { device, discardGeneration, heartbeat, start } from './publisher.ts';
import { BOARD_EXPIRY, LEASE_DURATION, onlinePublisher, VIEWER_TIMEOUT } from './state.ts';
import type { RoomState } from './state.ts';
import { join, publisher, subscribe, viewer } from './viewers.ts';

/** One physical board, its publisher, its viewers, and one renewable controller. */
export class RobotRoom extends DurableObject<Env> {
  private state: RoomState = { viewers: {} };
  private tail: Promise<void> = Promise.resolve();
  private readonly sfu: Sessions;
  private readonly phone: PhoneLine;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const client = new SfuClient(env);
    this.sfu = new Sessions(client);
    this.phone = new PhoneLine(ctx.storage, env, new SipClient(client));
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<RoomState>('room')) ?? { viewers: {} };
      await this.phone.load();
      if (this.phone.prepare(this.state.publisher)) await this.save();
    });
  }

  // SFU mutations must remain serialized even across external network awaits.
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(() => {
      // A heartbeat or startup retry can reach the queue before a delayed alarm.
      const p = this.state.publisher;
      if (!p || Date.now() - p.seen >= BOARD_EXPIRY) discardGeneration(this.state);
      return fn();
    });
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private run<T>(fn: () => Promise<T>): Promise<RpcResult<T>> {
    return this.serialize(async () => {
      try {
        return { ok: true, value: await fn() };
      } catch (error) {
        if (!(error instanceof OperationError)) throw error;
        return { ok: false, status: error.status, error: error.message };
      } finally {
        await this.save();
      }
    });
  }

  private schedule() {
    const phone = this.phone.next(onlinePublisher(this.state));
    return schedule(this.ctx.storage, nextDeadline(this.state, phone));
  }

  private save = async () => {
    await this.ctx.storage.put('room', this.state);
    await this.schedule();
  };

  async alarm() {
    await this.serialize(async () => {
      try {
        // A failed revoke keeps its owner and is retried independently of SIP.
        try {
          await revokeExpired(this.sfu, this.state);
        } catch (error) {
          if (!(error instanceof OperationError)) throw error;
          console.warn(JSON.stringify({ phase: 'control', error: 'revoke_retry' }));
        }
        await this.phone.tick(onlinePublisher(this.state));
        await cleanOneViewer(this.sfu, this.state);
      } finally {
        await this.save();
      }
    });
  }

  queueCall(id: string, callId: string, ended: boolean) {
    return this.phone.enqueue(id, callId, ended);
  }
  dial(digits: string | null) {
    return this.phone.dial(digits, onlinePublisher(this.state));
  }
  endCalls() {
    return this.run(() => this.phone.endCalls());
  }

  async getStatus(): Promise<RpcResult<RoomStatus>> {
    // Read only. Restore a missing alarm without queuing behind SFU requests or
    // rewriting the room on every visible browser's five-second poll.
    await this.schedule();
    const p = onlinePublisher(this.state);
    return {
      ok: true,
      value: {
        online: !!p,
        phone: this.phone.status(p),
        viewers: Object.values(this.state.viewers).filter(
          (v) => !v.closing && Date.now() - v.seen < VIEWER_TIMEOUT,
        ).length,
        controller: activeController(this.state),
        generation: p?.generation ?? null,
        track: p?.track ?? null,
        nowPlaying: p?.nowPlaying ?? null,
      },
    };
  }

  startDevice(input: DeviceStart) {
    return this.run(() => start(this.sfu, this.state, input, this.save));
  }
  createDeviceChannels(generation: string) {
    return this.run(() => openChannels(this.sfu, device(this.state, generation), this.save));
  }
  deviceReady(generation: string) {
    return this.run(async () => {
      const p = device(this.state, generation);
      demand(p.channels.length === 2, 409, 'Device channels are missing.');
      p.ready = true;
      this.phone.prepare(p);
      return { ok: true as const };
    });
  }
  deviceHeartbeat(value: string | { generation: string; nowPlaying?: NowPlaying }) {
    return this.run(async () => heartbeat(this.state, value));
  }

  joinViewer() {
    return this.run(() => join(this.sfu, this.state));
  }
  answerViewer(key: ViewerKey, answer: Description) {
    return this.run(async () => {
      const v = viewer(this.state, key),
        p = publisher(this.state);
      await this.sfu.renegotiate(v.sessionId, answer);
      return openChannels(this.sfu, v, this.save, p.sessionId);
    });
  }
  subscribeAudio(key: ViewerKey) {
    return this.run(() => subscribe(this.sfu, this.state, key, this.save));
  }
  renegotiateViewer(key: ViewerKey, answer: Description) {
    return this.run(async () => {
      const v = viewer(this.state, key);
      publisher(this.state);
      await this.sfu.renegotiate(v.sessionId, answer);
      return { ok: true as const };
    });
  }
  heartbeatViewer(key: ViewerKey) {
    return this.run(async () => {
      viewer(this.state, key);
      publisher(this.state);
      const controller = activeController(this.state);
      if (controller === key.id)
        this.state.controller = { id: key.id, until: Date.now() + LEASE_DURATION };
      return { controller };
    });
  }
  claimControl(key: ViewerKey) {
    return this.run(async () => {
      const v = viewer(this.state, key);
      publisher(this.state);
      return claim(this.sfu, this.state, key.id, v, this.save);
    });
  }
  releaseControl(key: ViewerKey) {
    return this.run(async () => {
      viewer(this.state, key);
      publisher(this.state);
      await release(this.sfu, this.state, key.id);
      return { controller: activeController(this.state) };
    });
  }
  leaveViewer(key: ViewerKey) {
    return this.run(async () => {
      const v = viewer(this.state, key);
      await release(this.sfu, this.state, key.id);
      await closeViewer(this.sfu, this.state, key.id, v);
      return { ok: true as const };
    });
  }
}
