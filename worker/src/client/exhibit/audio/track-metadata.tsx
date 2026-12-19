import { useId, useState } from 'react';
import type { Track } from '@/shared/contracts/track.ts';
import { Icon } from '@/client/ui/icons.tsx';
import { AnchoredDialog } from '@/client/ui/anchored-dialog.tsx';

export function TrackMetadata({ track }: { track?: Track }) {
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        type="button"
        className="group block w-full min-w-0 text-left disabled:opacity-100!"
        disabled={!track}
        aria-label={track ? `Track information: ${track.title}` : 'Music'}
        aria-haspopup="dialog"
        aria-expanded={!!anchor && !!track}
        aria-controls={anchor && track ? id : undefined}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <span className="flex h-10 items-center gap-2">
          <span
            className="truncate text-2xl font-medium tracking-tight group-enabled:group-hover:underline underline-offset-4 sm:text-3xl"
            data-testid="track-title"
          >
            {track?.title ?? 'Shared playlist'}
          </span>
          {track && <Icon name="chevron" className="text-muted" />}
        </span>
        <span
          className="block h-6 truncate text-base leading-6 text-muted"
          data-testid="track-artist"
        >
          {track?.artist ?? ''}
        </span>
      </button>
      <AnchoredDialog
        id={id}
        closeLabel="Close track information"
        anchor={track ? anchor : null}
        title={track?.title}
        onClose={() => setAnchor(null)}
      >
        {track?.artist ? <p>{track.artist}</p> : null}
      </AnchoredDialog>
    </>
  );
}
