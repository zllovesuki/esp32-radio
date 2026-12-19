import type { Ack, Command } from '@/shared/contracts/robot.ts';
import { commandId } from './protocol.ts';
import type { CommandAck } from './session-state.ts';

/** The board confirms one command at a time, identified by its command_id. */
export class Commands {
  private pending?: { id: string; at: number; timer: ReturnType<typeof setTimeout> };

  send(channel: RTCDataChannel, command: Command, report: (ack: CommandAck) => void) {
    if (channel.readyState !== 'open' || this.pending) return;
    const at = performance.now();
    if (channel.bufferedAmount > 4096) {
      report({ state: 'error', text: 'Connection busy. Try again shortly.', at });
      return;
    }
    const id = commandId();
    try {
      channel.send(JSON.stringify({ ...command, command_id: id }));
    } catch {
      report({ state: 'error', text: 'Command not sent. Reconnect and try again.', at });
      return;
    }
    const timer = setTimeout(() => {
      this.pending = undefined;
      report({ state: 'error', text: 'No board confirmation. Try again.', at: performance.now() });
    }, 5000);
    this.pending = { id, at, timer };
    report({ state: 'pending', text: 'Waiting for board confirmation…', at });
  }

  confirm(message: Ack, at: number): CommandAck | undefined {
    if (this.pending?.id !== message.command_id) return;
    const rtt = Math.round(at - this.pending.at);
    this.clear();
    return {
      state: message.result === 0 ? 'confirmed' : 'error',
      text:
        message.result === 0
          ? `Board confirmed · ${rtt} ms round trip`
          : 'The board could not apply the command.',
      at,
      rtt,
    };
  }

  clear() {
    clearTimeout(this.pending?.timer);
    this.pending = undefined;
  }
}
