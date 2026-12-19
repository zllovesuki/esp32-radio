import { useRef, useState } from 'react';
import { playbackView } from '@/client/radio/playback.ts';
import type { SessionState, SignalBuffer } from '@/client/radio/session-state.ts';
import type { RadioActions } from '@/client/radio/use-radio.ts';
import { Login } from '@/client/ui/login.tsx';
import { BoardNode } from './board/board-node.tsx';
import { AudioPanel } from './audio/audio-panel.tsx';
import { PhonePanel } from './phone-panel.tsx';
import { SpectrumPanel } from './spectrum/spectrum-panel.tsx';
import { ControlsPanel } from './controls/controls-panel.tsx';
import { SignalPopover } from './details/signal-popover.tsx';
import { SfuNode } from './diagram/sfu-node.tsx';
import { Wires } from './diagram/wires.tsx';
import { TelemetryReadout } from './controls/telemetry-readout.tsx';
import type { ExplanationTrigger, Selection, SignalDetails } from './diagram/diagram-model.ts';

/** Adapts the radio snapshot to the exhibit; panels receive only their own data and actions. */
export function Exhibit({
  state,
  signal,
  actions,
}: {
  state: SessionState;
  signal: SignalBuffer;
  actions: RadioActions;
}) {
  const diagramRef = useRef<HTMLDivElement>(null);
  const [details, setDetails] = useState<SignalDetails | null>(null);
  const selected = details?.selection ?? null;
  const select = (selection: Selection, anchor: HTMLButtonElement) =>
    setDetails((previous) =>
      previous?.selection === selection && previous.anchor === anchor
        ? null
        : { selection, anchor },
    );
  const connected = state.phase === 'connected';
  const playback = playbackView(state);
  const active = {
    phone: !!state.room.phone?.callers,
    audio: connected && state.audio.at > 0 && state.now - state.audio.at < 3000,
    spectrum: connected && signal.at > 0 && state.now - signal.at < 1200,
    robot: connected && state.telemetryAt > 0 && state.now - state.telemetryAt < 3000,
  };
  const explanation = (selection: Selection): ExplanationTrigger => ({
    expanded: selected === selection,
    onSelect: (anchor) => select(selection, anchor),
  });
  const held = connected && !!state.viewerId && state.room.controller === state.viewerId;
  return (
    <>
      {state.auth === 'required' ? <Login onLogin={actions.login} /> : null}
      <div
        ref={diagramRef}
        className="relative isolate grid grid-cols-1 overflow-clip rounded-2xl border border-line bg-leaf lg:grid-cols-2"
      >
        <Wires
          container={diagramRef}
          active={active}
          selected={selected}
          returning={
            state.ack.state === 'pending' ||
            (state.ack.state === 'confirmed' && state.now - state.ack.at < 2000)
          }
        />
        <AudioPanel
          phase={state.phase}
          message={
            state.auth === 'required' ? 'Unlock the radio to start listening.' : state.message
          }
          error={state.issues.connection ?? state.issues.status}
          paused={playback.paused}
          available={state.auth === 'ready' && (state.room.online || state.phase !== 'idle')}
          track={playback.track}
          position={playback.position}
          duration={playback.duration}
          kbps={state.audio.kbps}
          live={active.audio}
          muted={state.muted}
          volume={state.volume}
          audioBlocked={state.audioBlocked}
          onConnect={actions.connect}
          onDisconnect={actions.disconnect}
          onToggleAudio={actions.toggleAudio}
          onVolumeChange={actions.setVolume}
          {...explanation('audio')}
        />
        <PhonePanel
          phone={state.room.phone}
          auth={state.auth}
          online={state.room.online}
          error={state.issues.phone}
          paused={playback.paused}
          busy={state.phoneBusy}
          onEnd={actions.endCalls}
          {...explanation('phone')}
        />
        <div className="signal-field grid grid-cols-[40%_1fr] items-center gap-x-[12%] border-t border-line px-3 py-6 sm:px-7 lg:col-start-1 lg:row-start-1 lg:row-span-3 lg:grid-cols-[46%_1fr] lg:gap-x-[11%] lg:border-t-0 lg:pr-[15%] lg:pl-[6%]">
          <BoardNode led={state.led} {...explanation('board')} />
          <SfuNode dialIn={!!state.room.phone} {...explanation('sfu')} />
        </div>
        <SpectrumPanel
          signal={signal}
          live={active.spectrum}
          paused={playback.paused}
          {...explanation('spectrum')}
        />
        <ControlsPanel
          error={state.issues.control ?? state.issues.heartbeat}
          trackCount={playback.trackCount}
          paused={playback.paused}
          led={state.led}
          auth={state.auth}
          connected={connected}
          held={held}
          occupied={!!state.room.controller && !held}
          busy={state.busy}
          ack={state.ack}
          live={active.robot}
          onToggleControl={actions.toggleControl}
          onSend={actions.send}
          {...explanation('robot')}
        />
        <TelemetryReadout
          telemetry={state.telemetry}
          received={state.received}
          spectrumCount={state.spectrumCount}
        />
      </div>
      <SignalPopover
        details={details}
        analysis={state.telemetry?.spectrum}
        hardware={state.telemetry?.hardware}
        radioStack={state.telemetry?.stackFree}
        close={() => setDetails(null)}
      />
    </>
  );
}
