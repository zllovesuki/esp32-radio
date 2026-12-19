import type { ReactNode } from 'react';
import { Icon } from '@/client/ui/icons.tsx';
import { anchors, branchStyles } from './diagram/diagram-model.ts';
import type { Output, ExplanationTrigger } from './diagram/diagram-model.ts';

type Props = ExplanationTrigger & {
  branch: Output;
  status?: string;
  title: string;
  caption?: string;
  label: string;
  live: boolean;
  children: ReactNode;
};

/** A labelled endpoint on the diagram. The title opens its signal explanation. */
export function BranchPanel({
  branch,
  title,
  label,
  caption,
  status,
  expanded,
  onSelect,
  live,
  children,
}: Props) {
  const dark = branch === 'spectrum';
  const placement = {
    audio: 'lg:row-start-1 bg-leaf pt-3 pb-4 sm:pt-4 sm:pb-5',
    phone: 'lg:row-start-2 border-t border-line bg-phone/[0.035] pt-1.5 pb-3',
    spectrum: 'lg:row-start-3 bg-ink text-paper pt-2 pb-4',
    robot: 'lg:row-start-4 bg-leaf pt-3 pb-4 sm:py-5',
  }[branch];
  return (
    <section
      data-anchor={anchors.receivers[branch]}
      className={`relative z-1 min-w-0 px-4 sm:px-6 lg:col-start-2 lg:border-l lg:border-line ${placement} ${branchStyles[branch].variable}`}
      aria-label={label}
    >
      <span
        aria-hidden="true"
        className="absolute top-1/2 -left-[5px] hidden size-2.5 -translate-y-1/2 rounded-full border-2 border-(--branch) bg-leaf lg:block"
      />
      <div className="flex items-center justify-between gap-2">
        <h2>
          <button
            type="button"
            aria-label={title}
            className={`flex min-h-11 items-center gap-2 rounded-sm text-left text-base font-medium tracking-tight underline-offset-4 hover:underline aria-expanded:underline sm:text-lg ${dark ? 'text-lime-200 focus-visible:outline-lime-200!' : 'text-(--branch)'}`}
            aria-haspopup="dialog"
            aria-expanded={expanded}
            aria-controls={expanded ? 'signal-detail' : undefined}
            onClick={(event) => onSelect(event.currentTarget)}
          >
            <Icon name={branchStyles[branch].icon} />
            {title}
            <Icon name="info" className="size-4! opacity-80" />
          </button>
        </h2>
        <div className={`flex items-center gap-3 text-xs ${dark ? 'text-paper/80' : 'text-muted'}`}>
          {caption && <span className="hidden sm:inline">{caption}</span>}
          {status && (
            <span
              className={`flex items-center gap-1.5 whitespace-nowrap font-medium ${live ? (dark ? 'text-lime-200' : 'text-(--branch)') : ''}`}
            >
              <i
                className={`size-1.5 rounded-full ${live ? 'bg-current' : 'border border-current'}`}
              />
              {status}
            </span>
          )}
        </div>
      </div>
      {children}
    </section>
  );
}
