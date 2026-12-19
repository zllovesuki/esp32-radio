import type { SignalBuffer } from '@/client/radio/session-state.ts';
import { BranchPanel } from '@/client/exhibit/branch-panel.tsx';
import type { ExplanationTrigger } from '@/client/exhibit/diagram/diagram-model.ts';
import { SpectrumCanvas } from './spectrum-canvas.tsx';

export function SpectrumPanel({
  signal,
  live,
  paused,
  ...explanation
}: ExplanationTrigger & { signal: SignalBuffer; live: boolean; paused: boolean }) {
  return (
    <BranchPanel
      branch="spectrum"
      label="Spectrum stream"
      title="Spectrum"
      caption="32 bands · 25 Hz"
      status={paused ? 'Paused' : live ? 'Live' : 'Idle'}
      live={live}
      {...explanation}
    >
      <div className="relative mt-2">
        <SpectrumCanvas signal={signal} live={live} />
        {!live && (
          <p className="absolute inset-0 grid place-items-center px-3 text-center text-sm text-paper/80">
            Waiting for spectrum data
          </p>
        )}
      </div>
      <div className="mt-2 flex justify-between font-mono text-xs text-paper/75" aria-hidden="true">
        <span>30 Hz</span>
        <span>100</span>
        <span>1k</span>
        <span>5k</span>
        <span>20k</span>
      </div>
    </BranchPanel>
  );
}
