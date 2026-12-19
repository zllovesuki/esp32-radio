import type { Command, RGB } from '@/shared/contracts/robot.ts';
import type { AccessState, CommandAck } from '@/client/radio/session-state.ts';
import { ActionLabel } from '@/client/ui/action-label.tsx';
import { Icon } from '@/client/ui/icons.tsx';
import { BranchPanel } from '@/client/exhibit/branch-panel.tsx';
import type { ExplanationTrigger } from '@/client/exhibit/diagram/diagram-model.ts';
import { LedControls } from './led-controls.tsx';

type Props = ExplanationTrigger & {
  trackCount: number;
  paused: boolean;
  led?: RGB;
  auth: AccessState;
  connected: boolean;
  held: boolean;
  occupied: boolean;
  busy: boolean;
  ack: CommandAck;
  live: boolean;
  error?: string;
  onToggleControl: () => void;
  onSend: (command: Command) => void;
};

export function ControlsPanel({
  trackCount,
  paused,
  led,
  auth,
  connected,
  held,
  occupied,
  busy,
  ack,
  live,
  error,
  onToggleControl,
  onSend,
  ...explanation
}: Props) {
  const pending = ack.state === 'pending';
  const canSend = held && !pending && !busy;
  const canToggle = connected && !busy && !occupied;
  const send = (command: Command) => {
    if (canSend) onSend(command);
  };
  const prompt =
    auth === 'checking'
      ? 'Checking access…'
      : auth === 'required'
        ? 'Unlock the radio to use the controls.'
        : !connected
          ? 'Start listening to use the controls.'
          : held
            ? 'You have control.'
            : occupied
              ? 'Another listener has control.'
              : 'Controls available.';
  return (
    <BranchPanel
      branch="robot"
      label="Telemetry and board controls"
      title="Shared controls"
      live={live}
      {...explanation}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-[13ch] flex-1 text-sm leading-5 text-muted">{prompt}</p>
        <button
          id="claim"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-line px-3 text-sm font-medium whitespace-nowrap enabled:hover:bg-core [&_svg]:size-4"
          disabled={!connected || occupied}
          aria-disabled={!canToggle}
          aria-busy={busy}
          onClick={() => {
            if (canToggle) onToggleControl();
          }}
        >
          <ActionLabel
            value={busy ? 'Updating…' : held ? 'Release control' : 'Take control'}
            alternatives={['Updating…', 'Release control', 'Take control']}
          />
          <Icon name="arrow" />
        </button>
      </div>
      <p className="mt-2 text-sm text-muted">Playback and LED changes affect everyone.</p>
      <div className="mt-2 grid grid-cols-3 gap-1.5 [&_button]:inline-flex [&_button]:min-h-11 [&_button]:items-center [&_button]:justify-center [&_button]:gap-1.5 [&_button]:rounded-md [&_button]:border [&_button]:border-line [&_button]:text-xs sm:[&_button]:text-sm [&_button:enabled:hover]:bg-panel [&_svg]:size-4 max-sm:[&_button]:flex-col max-sm:[&_button]:py-2">
        <button
          id="pause"
          disabled={!held}
          aria-disabled={!canSend}
          onClick={() => send({ action: paused ? 'play' : 'pause' })}
        >
          <Icon name={paused ? 'play' : 'pause'} />
          <ActionLabel
            value={paused ? 'Resume track' : 'Pause track'}
            alternatives={['Resume track', 'Pause track']}
          />
        </button>
        <button
          id="restart"
          disabled={!held}
          aria-disabled={!canSend}
          onClick={() => send({ action: 'restart' })}
        >
          <Icon name="restart" />
          Restart
        </button>
        <button
          id="next-track"
          disabled={!held || trackCount < 2}
          aria-disabled={!canSend || trackCount < 2}
          onClick={() => {
            if (trackCount > 1) send({ action: 'next' });
          }}
        >
          <Icon name="arrow" />
          Next track
        </button>
      </div>
      <LedControls
        led={led}
        disabled={!held}
        pending={pending || busy}
        onChange={(rgb) => send({ led: rgb })}
      />
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <p
        className={`min-h-5 text-sm leading-5 wrap-anywhere ${ack.state === 'confirmed' ? 'text-spectrum' : ack.state === 'error' ? 'text-error' : 'text-muted'}`}
        role="status"
        data-testid="ack"
      >
        {ack.text}
      </p>
    </BranchPanel>
  );
}
