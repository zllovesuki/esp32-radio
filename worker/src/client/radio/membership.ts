import type { Joined } from '@/shared/contracts/signaling.ts';
import type { RadioApi } from './api.ts';

export async function leaveViewer(api: RadioApi, viewer: Joined) {
  try {
    await api.leaveViewer(viewer);
  } catch {
    // Server membership expires after inactivity.
  }
}

/** One viewer's lease. Pending responses belong to this membership alone. */
export class Membership {
  readonly viewer: Joined;
  private api: RadioApi;
  private renewing = false;
  private changing = false;
  private renewalFailed = false;
  private revision = 0;

  constructor(api: RadioApi, viewer: Joined) {
    this.api = api;
    this.viewer = viewer;
  }

  beacon() {
    navigator.sendBeacon(
      `/api/viewers/${this.viewer.id}/leave`,
      new Blob([JSON.stringify({ viewerToken: this.viewer.viewerToken })], {
        type: 'application/json',
      }),
    );
  }

  /** A status poll can report other listeners, but cannot restore a failed lease. */
  pollController() {
    const revision = this.revision;
    return (incoming: string | null, current: string | null) => {
      if (this.changing || revision !== this.revision) return current;
      return this.renewalFailed && incoming === this.viewer.id ? null : incoming;
    };
  }

  async heartbeat() {
    if (this.renewing) return;
    this.renewing = true;
    const revision = this.revision;
    try {
      const result = await this.api.heartbeatViewer(this.viewer);
      if (this.changing || revision !== this.revision) return;
      this.renewalFailed = false;
      ++this.revision;
      return result;
    } catch (error) {
      if (this.changing || revision !== this.revision) return;
      this.renewalFailed = true;
      ++this.revision;
      throw error;
    } finally {
      this.renewing = false;
    }
  }

  async toggle(held: boolean) {
    this.changing = true;
    ++this.revision;
    try {
      const result = held
        ? await this.api.releaseControl(this.viewer)
        : await this.api.claimControl(this.viewer);
      this.renewalFailed = false;
      return result;
    } finally {
      ++this.revision;
      this.changing = false;
    }
  }
}
