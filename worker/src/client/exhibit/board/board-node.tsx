import type { RGB } from '@/shared/contracts/robot.ts';
import { Icon } from '@/client/ui/icons.tsx';
import { anchors } from '@/client/exhibit/diagram/diagram-model.ts';
import type { ExplanationTrigger } from '@/client/exhibit/diagram/diagram-model.ts';
import { BoardIllustration, ledColor } from './board-illustration.tsx';

export function BoardNode({ led, expanded, onSelect }: { led?: RGB } & ExplanationTrigger) {
  const ledOn = led?.some((value) => value > 0);
  return (
    <section
      data-anchor={anchors.board}
      className="relative z-1 min-w-0 text-center"
      aria-labelledby="board-title"
    >
      <h2 id="board-title">
        <button
          className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-base font-medium tracking-tight underline-offset-4 hover:underline aria-expanded:underline sm:text-xl lg:text-2xl"
          onClick={(event) => onSelect(event.currentTarget)}
          aria-haspopup="dialog"
          aria-expanded={expanded}
          aria-controls={expanded ? 'signal-detail' : undefined}
        >
          ESP32-S3 <Icon name="info" className="size-4! text-muted" />
        </button>
      </h2>
      <p className="hidden text-xs text-muted sm:block">N32R16V · 240 MHz</p>
      <div className="mx-auto my-1 w-full max-w-32 lg:my-4 lg:max-w-[204px]">
        <BoardIllustration led={led} />
        <div
          className="mt-1 hidden grid-cols-2 px-[16%] font-mono text-xs text-muted lg:grid"
          aria-label="Board connectors, left to right"
        >
          <span>UART</span>
          <span>USB</span>
        </div>
      </div>
      <p className="flex min-h-6 items-center justify-center gap-1.5 text-xs text-muted">
        <span
          className="size-2 shrink-0 rounded-full ring-1 ring-ink/15"
          style={{ background: ledColor(led) }}
        />
        {led ? (ledOn ? 'LED on' : 'LED off') : 'LED unknown'}
      </p>
    </section>
  );
}
