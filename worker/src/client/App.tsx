import { Icon } from './ui/icons.tsx';
import { Exhibit } from './exhibit/exhibit.tsx';
import { useRadio } from './radio/use-radio.ts';

export function App() {
  const { state, signal, actions, audioRef } = useRadio();
  const online = state.auth === 'ready' && state.room.online;
  const viewers = state.room.viewers;
  const status =
    state.auth === 'required'
      ? 'Private access'
      : state.auth === 'checking'
        ? 'Checking board'
        : online
          ? 'On air'
          : 'Board offline';
  return (
    <div className="mx-auto max-w-[1344px] px-3 pb-6 sm:px-6 lg:px-9 max-lg:max-w-[720px]">
      <a
        className="sr-only z-10 rounded bg-paper focus:not-sr-only focus:fixed focus:top-3 focus:left-5 focus:p-3"
        href="#exhibit"
      >
        Skip to the exhibit
      </a>
      <header className="flex items-center justify-between gap-2 py-4 sm:py-6">
        <h1>
          <a
            className="flex items-center gap-2.5 sm:gap-3"
            href="/"
            aria-label="Pocket Radio exhibit home"
          >
            <span className="size-9 rounded-xl bg-ink p-1.5 text-lime-200 sm:size-11 sm:p-2 [&_svg]:size-full">
              <Icon name="wave" strokeWidth={2} />
            </span>
            <span className="flex flex-col sm:flex-row sm:items-center sm:gap-4">
              <span className="text-xl font-medium leading-tight tracking-tight sm:text-[26px]">
                Pocket Radio
              </span>
              <span className="text-xs text-muted sm:border-l sm:border-line sm:pl-4 sm:text-base">
                ESP32 × Cloudflare
              </span>
            </span>
          </a>
        </h1>
        <div className="flex flex-col items-end sm:flex-row sm:items-center sm:gap-5">
          <span className="flex items-center gap-2 text-sm font-medium">
            <span
              className={`size-2 rounded-full ${online ? 'bg-spectrum ring-4 ring-spectrum/10' : 'bg-muted'}`}
            />
            {status}
          </span>
          {online && (
            <span className="text-xs tabular-nums text-muted sm:border-l sm:border-line sm:pl-5 sm:text-sm">
              {viewers} {viewers === 1 ? 'listener' : 'listeners'}
            </span>
          )}
        </div>
      </header>
      <main id="exhibit">
        <Exhibit state={state} signal={signal} actions={actions} />
      </main>
      <audio ref={audioRef} autoPlay playsInline />
    </div>
  );
}
