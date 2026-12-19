import { ActionLabel } from '@/client/ui/action-label.tsx';
import { TrackMetadata } from './track-metadata.tsx';
import type { Track } from '@/shared/contracts/track.ts';
import type { ConnectionPhase } from '@/client/radio/session-state.ts';
import { formatTime } from '@/client/ui/format.ts';
import { Icon } from '@/client/ui/icons.tsx';
import { BranchPanel } from '@/client/exhibit/branch-panel.tsx';
import type { ExplanationTrigger } from '@/client/exhibit/diagram/diagram-model.ts';

const connectionLabels = ['Start listening', 'Cancel connection', 'Disconnect'] as const;

type Props = ExplanationTrigger & {
  phase: ConnectionPhase;
  message: string;
  error?: string;
  paused: boolean;
  available: boolean;
  track?: Track;
  position?: number;
  duration: number;
  kbps: number;
  live: boolean;
  muted: boolean;
  volume: number;
  audioBlocked: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onToggleAudio: () => void;
  onVolumeChange: (volume: number) => void;
};

export function AudioPanel({
  phase,
  message,
  error,
  paused,
  available,
  track,
  position,
  duration,
  kbps,
  live,
  muted,
  volume,
  audioBlocked,
  onConnect,
  onDisconnect,
  onToggleAudio,
  onVolumeChange,
  ...explanation
}: Props) {
  const connected = phase === 'connected';
  const connecting = phase === 'connecting';
  const soundLabel = audioBlocked ? 'Enable sound' : muted ? 'Unmute' : 'Mute';
  const label = connecting ? 'Cancel connection' : connected ? 'Disconnect' : 'Start listening';
  const status = connected && paused ? 'Paused' : live ? `${Math.round(kbps)} kb/s` : undefined;
  const progress = position !== undefined && duration ? Math.min(1, position / duration) : 0;
  return (
    <BranchPanel
      branch="audio"
      label="Audio stream"
      title="Audio"
      caption="Opus · 48 kHz stereo"
      live={live}
      status={status}
      {...explanation}
    >
      <TrackMetadata track={track} />
      <div className="my-3 flex items-center gap-3">
        <div
          className="h-1 flex-1 overflow-hidden rounded-full bg-core"
          role="progressbar"
          aria-label="Track position"
          aria-valuemin={0}
          aria-valuemax={duration || 1}
          aria-valuenow={position}
        >
          <span
            className="block size-full origin-left bg-audio"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
        <span className="font-mono text-xs">
          {position === undefined ? '–:––' : formatTime(position)}{' '}
          <span className="text-muted">/ {duration ? formatTime(duration) : '–:––'}</span>
        </span>
      </div>
      <div className="@container">
        <div className="grid items-center gap-x-4 gap-y-1 @min-[23rem]:grid-cols-[auto_1fr]">
          <button
            id="connect"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-ink px-4 text-sm font-medium text-paper enabled:hover:bg-ink-hover [&_svg]:text-lime-200"
            disabled={!available}
            onClick={phase === 'idle' ? onConnect : onDisconnect}
          >
            <Icon name={connected ? 'pause' : 'play'} fill={connected ? 'none' : 'currentColor'} />
            <ActionLabel value={label} alternatives={connectionLabels} />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <button
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md enabled:hover:bg-core"
              disabled={!connected}
              aria-label={soundLabel}
              title={soundLabel}
              onClick={onToggleAudio}
            >
              <Icon name={muted || audioBlocked ? 'muted' : 'sound'} />
            </button>
            <label className="flex min-w-0 flex-1 items-center gap-3">
              <span className="shrink-0 text-xs text-muted">Your volume</span>
              <input
                className="h-11 w-full min-w-0 cursor-pointer accent-ink"
                type="range"
                min="0"
                max="100"
                value={Math.round(volume * 100)}
                onChange={(event) => onVolumeChange(Number(event.target.value) / 100)}
                aria-label="Listening volume"
              />
            </label>
          </div>
        </div>
      </div>
      <div className="mt-1 flex min-h-5 items-center gap-2 text-sm leading-5 text-muted sm:mt-2">
        {error ? (
          <p role="alert" className="text-error">
            {error}
          </p>
        ) : audioBlocked ? (
          <button className="text-audio underline underline-offset-4" onClick={onToggleAudio}>
            Enable sound in this browser
          </button>
        ) : (
          <p role="status">{connected && paused ? 'Playback is paused for everyone.' : message}</p>
        )}
      </div>
    </BranchPanel>
  );
}
