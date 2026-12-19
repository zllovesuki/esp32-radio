import { Icon } from '@/client/ui/icons.tsx';
import { anchors, branchStyles } from './diagram-model.ts';
import type { ExplanationTrigger } from './diagram-model.ts';

const signals = [
  ['audio', 'Audio'],
  ['spectrum', 'Spectrum'],
  ['robot', 'Controls'],
] as const;

export function SfuNode({ dialIn, expanded, onSelect }: ExplanationTrigger & { dialIn: boolean }) {
  return (
    <section
      className="relative z-1 w-full max-w-[176px] justify-self-center text-center"
      aria-label="Cloudflare Realtime SFU relay"
    >
      <button
        data-anchor={anchors.sfuInput}
        className="relative flex min-h-24 w-full flex-col items-center justify-center rounded-t-xl border border-cloud-line bg-cloud px-1 py-3 hover:bg-cloud-hover aria-expanded:bg-cloud-hover sm:py-5"
        onClick={(event) => onSelect(event.currentTarget)}
        aria-haspopup="dialog"
        aria-expanded={expanded}
        aria-controls={expanded ? 'signal-detail' : undefined}
      >
        <Icon
          name="cloud"
          className="h-8! w-11! text-cloud-ink sm:h-11! sm:w-14!"
          strokeWidth={1.5}
        />
        <strong className="text-base font-medium tracking-tight sm:text-xl">Cloudflare</strong>
        <span className="text-xs text-cloud-dark sm:text-sm">Realtime SFU</span>
        <Icon name="info" className="absolute top-2 right-2 size-4! text-cloud-dark" />
      </button>
      <div className="rounded-b-xl border border-t-0 border-cloud-line bg-cloud-pale py-1.5">
        {signals.map(([key, label]) => (
          <span
            key={key}
            data-anchor={anchors.relay[key]}
            className={`relative -mx-1 flex h-7 items-center justify-center gap-1.5 text-xs font-medium sm:h-9 sm:text-sm [&_i]:absolute [&_i]:size-2 [&_i]:rounded-full [&_i]:border-[1.5px] [&_i]:border-current [&_i]:bg-surface ${branchStyles[key].text}`}
          >
            <i className="left-0" />
            {label}
            {key === 'audio' && dialIn && (
              <span className="text-phone lg:hidden" role="img" aria-label="Phone dial-in">
                <Icon name="phone" className="size-3.5" />
              </span>
            )}
            {key === 'robot' && <Icon name="exchange" className="size-4 lg:hidden" />}
            <i className="right-0 hidden lg:block" />
          </span>
        ))}
      </div>
    </section>
  );
}
