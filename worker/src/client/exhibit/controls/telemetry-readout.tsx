import type { Telemetry } from '@/shared/contracts/robot.ts';
import { formatTime } from '@/client/ui/format.ts';
import { CoreMeter } from '@/client/exhibit/board/core-meter.tsx';

type Props = { telemetry?: Telemetry; received: number; spectrumCount: number };

export function TelemetryReadout({ telemetry, received, spectrumCount }: Props) {
  const hardware = telemetry?.hardware;
  const temperature = hardware?.chipTemperatureMc;
  const internal = hardware?.internal.free ?? telemetry?.heap;
  return (
    <section
      className="min-w-0 border-t border-line px-4 py-5 sm:px-6 lg:col-start-1 lg:row-start-4 lg:pr-[16%]"
      aria-labelledby="telemetry-heading"
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h2 id="telemetry-heading" className="text-lg font-medium tracking-tight">
          Board telemetry
        </h2>
        <p className="text-xs text-muted">
          Uptime{' '}
          <span className="font-mono">{telemetry ? formatTime(telemetry.uptimeMs) : '–:––'}</span>
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4 py-3 sm:grid-cols-4 sm:gap-2 [&_dt]:text-xs [&_dt]:text-muted [&_dd]:mt-1 [&_dd]:font-mono [&_dd]:text-xl [&_small]:text-xs [&_small]:text-muted">
        <div>
          <dt>Chip temp.</dt>
          <dd data-testid="chip-temperature">
            {temperature == null ? '––' : Math.round(temperature / 1000)}
            <small> °C</small>
          </dd>
        </div>
        <div>
          <dt>Wi-Fi</dt>
          <dd>
            {telemetry?.rssi ?? '––'}
            <small> dBm</small>
          </dd>
        </div>
        <div>
          <dt>Free RAM</dt>
          <dd data-testid="internal-free">
            {internal === undefined ? '––' : Math.round(internal / 1024)}
            <small> KiB</small>
          </dd>
        </div>
        <div>
          <dt>Free PSRAM</dt>
          <dd data-testid="psram-free">
            {hardware ? (hardware.psram.free / (1024 * 1024)).toFixed(1) : '––'}
            <small> MiB</small>
          </dd>
        </div>
      </dl>
      <div className="mt-2 grid gap-x-6 border-t border-line pt-2 sm:grid-cols-2">
        <CoreMeter core={0} task="Wi-Fi · str0m radio" busyBps={hardware?.cpuBusyBps[0]} />
        <CoreMeter core={1} task="Opus decode → live FFT" busyBps={hardware?.cpuBusyBps[1]} />
      </div>
      <p className="mt-2 text-xs text-muted">HTTPS signaling can run on either core.</p>
      <p className="mt-2 text-xs tabular-nums text-muted">
        {received.toLocaleString()} telemetry messages · {spectrumCount.toLocaleString()} spectrum
        frames
      </p>
    </section>
  );
}
