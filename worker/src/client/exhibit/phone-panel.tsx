import type { PhoneStatus } from '@/shared/contracts/signaling.ts';
import type { AccessState } from '@/client/radio/session-state.ts';
import type { ExplanationTrigger } from './diagram/diagram-model.ts';
import { BranchPanel } from './branch-panel.tsx';

// Suspected Cloudflare SIP beta bug. Audio stops and sip.call_ended arrives,
// but Twilio can keep the phone connected. Keep the control for retesting
// and restore it once a live call disconnects without a manual hangup.
const SHOW_END_CALL = false;

type Props = ExplanationTrigger & {
  phone?: PhoneStatus;
  auth: AccessState;
  online: boolean;
  error?: string;
  busy: boolean;
  paused: boolean;
  onEnd: () => void;
};

export function PhonePanel({
  phone,
  auth,
  online,
  error,
  busy,
  paused,
  onEnd,
  ...explanation
}: Props) {
  const callers = phone?.callers ?? 0;
  const number = phone?.number.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1 ($1) $2-$3');
  const status = callers
    ? callers + (callers === 1 ? ' CALLER' : ' CALLERS')
    : phone?.pin
      ? 'READY'
      : 'OFF';
  return (
    <BranchPanel
      branch="phone"
      label="Telephone dial-in"
      title="Dial in."
      caption="SIP · G.711 · 8 kHz MONO"
      live={callers > 0}
      status={status}
      {...explanation}
    >
      {phone && auth === 'ready' ? (
        <>
          <div
            data-testid="dial-in-details"
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono"
          >
            <span className="text-base tracking-tight sm:text-lg">
              {phone.pin ? (
                <a className="text-phone underline underline-offset-4" href={'tel:' + phone.number}>
                  {number}
                </a>
              ) : (
                number
              )}
            </span>
            {phone.pin ? (
              <span className="text-sm">
                PIN <strong className="tracking-widest text-phone">{phone.pin}</strong>
              </span>
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <p className="min-w-36 flex-1 leading-relaxed text-muted">
              {!online
                ? 'Waiting for the board.'
                : paused
                  ? 'Playback is paused for everyone.'
                  : 'Call and enter the PIN. Listen for up to 10 minutes.'}
            </p>
            {SHOW_END_CALL && callers > 0 ? (
              <button
                className="min-h-10 rounded-md border border-line px-3 font-medium text-error enabled:hover:bg-core"
                disabled={busy}
                onClick={onEnd}
              >
                {callers === 1 ? 'End call' : 'End all calls'}
              </button>
            ) : null}
          </div>
          {error && (
            <p role="alert" className="mt-2 text-xs text-error">
              {error}
            </p>
          )}
        </>
      ) : (
        <p className="text-xs text-muted">
          {auth === 'checking'
            ? 'Checking the line…'
            : auth === 'required'
              ? 'Sign in to check the line.'
              : 'SIP not configured'}
        </p>
      )}
    </BranchPanel>
  );
}
