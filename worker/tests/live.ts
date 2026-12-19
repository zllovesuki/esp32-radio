// Explicit hardware/SFU test. Keep capabilities, passwords, and SDP out of output.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseEnv } from 'node:util';
import type { BrowserContext, Page } from 'playwright-core';
import type { RobotMessage, Telemetry } from '@/shared/contracts/robot.ts';
import type { NowPlaying } from '@/shared/contracts/track.ts';
import { connectBrowser, output, testUrl } from './helpers/browser.ts';

type Spectrum = {
  pts: number;
  position: number;
  paused: boolean;
  bands: number[];
  revision?: number;
};
type Receiver = RTCPeerConnection & {
  __telemetry?: Telemetry;
  __nowPlaying?: NowPlaying;
  __spectrum?: Spectrum;
};
declare global {
  interface Window {
    __peers: Receiver[];
  }
}

function playback() {
  const peer = window.__peers.at(-1);
  if (!peer?.__nowPlaying || !peer.__spectrum) throw new Error('Missing playback metadata');
  return { ...peer.__nowPlaying, pts: peer.__spectrum.pts };
}

async function sampleReceiver() {
  const peer = window.__peers.at(-1);
  const audio = document.querySelector('audio');
  const title = document.querySelector('[data-testid="track-title"]');
  if (!peer?.__telemetry || !audio || !title) throw new Error('Missing live receiver data');
  const report = await peer.getStats();
  let inbound: RTCInboundRtpStreamStats | undefined;
  let codec: string | undefined;
  report.forEach((stat) => {
    if (stat.type === 'inbound-rtp' && stat.kind === 'audio') {
      inbound = stat;
      codec = report.get(stat.codecId)?.mimeType;
    }
  });
  return {
    connection: peer.connectionState,
    packets: inbound?.packetsReceived,
    energy: inbound?.totalAudioEnergy,
    codec,
    firmware: peer.__telemetry.firmware,
    skippedFrames: peer.__telemetry.skippedFrames,
    music: peer.__telemetry.music,
    hardware: peer.__telemetry.hardware,
    radioStackFree: peer.__telemetry.stackFree,
    uptimeMs: peer.__telemetry.uptimeMs,
    hasRandom: Object.hasOwn(peer.__telemetry, 'random'),
    nowPlaying: peer.__nowPlaying,
    peerCount: window.__peers.length,
    source: peer.__telemetry.spectrum?.source,
    core: peer.__telemetry.spectrum?.core,
    audioTime: audio.currentTime,
    overflow: document.documentElement.scrollWidth > innerWidth,
    wires: document.querySelectorAll('.wire-track').length,
    liveWires: document.querySelectorAll('.wire-flow').length,
    trackTitle: title.textContent,
  };
}

type LiveResult = {
  receivers: Awaited<ReturnType<typeof sampleReceiver>>[];
  pausedReads?: number;
  skippedDuringTest?: number;
  metadataBeforeListening?: boolean;
  pathInspection?: boolean;
  personalAudio?: boolean;
  automaticAdvanceWithoutReconnect?: boolean;
  ledAndSpectator?: boolean;
  nextTrackWithoutReconnect?: boolean;
  pauseResumeRestart?: boolean;
  mobileHandoff?: boolean;
  noStaticTrackManifest?: boolean;
  passed?: boolean;
  error?: string;
  errors?: string[];
  [page: `page${number}`]: string[];
};

const { VIEWER_PASSWORD: password } = parseEnv(
  await fs.readFile(new URL('../../.credential.env', import.meta.url), 'utf8'),
);
assert.ok(password, 'Set VIEWER_PASSWORD in .credential.env before running the live test.');
const browser = await connectBrowser();
const contexts: BrowserContext[] = [];
const pages: Page[] = [];
const errors: string[] = [];
const result: LiveResult = { receivers: [] };
let staticTrackRequests = 0;
try {
  for (const width of [1380, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width < 600 ? 844 : 1100 },
      isMobile: width < 600,
      hasTouch: width < 600,
    });
    contexts.push(context);
    await context.addInitScript(() => {
      window.__peers = [];
      const Original = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Original {
        __channels: RTCDataChannel[] = [];
        __telemetry?: Telemetry;
        __nowPlaying?: NowPlaying;
        __spectrum?: Spectrum;
        constructor(...args: ConstructorParameters<typeof Original>) {
          super(...args);
          window.__peers.push(this);
        }
        createDataChannel(...args: Parameters<RTCPeerConnection['createDataChannel']>) {
          const channel = super.createDataChannel(...args);
          this.__channels.push(channel);
          channel.addEventListener('message', (event) => {
            if (channel.label === 'robot') {
              try {
                const value: RobotMessage = JSON.parse(event.data);
                if (value.event === 'telemetry') this.__telemetry = value;
                if (value.event === 'nowPlaying') this.__nowPlaying = value.nowPlaying;
              } catch {}
            }
            if (
              channel.label === 'spectrum' &&
              event.data instanceof ArrayBuffer &&
              (event.data.byteLength === 44 || event.data.byteLength === 48)
            ) {
              const view = new DataView(event.data);
              this.__spectrum = {
                pts: view.getUint32(4, true),
                position: view.getUint32(8, true),
                paused: !!view.getUint8(1),
                bands: Array.from(new Uint8Array(event.data, 12, 32)),
                revision: event.data.byteLength === 48 ? view.getUint32(44, true) : undefined,
              };
            }
          });
          return channel;
        }
      };
    });
    const page = await context.newPage();
    pages.push(page);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/track.json') staticTrackRequests++;
    });
    await page.goto(testUrl);
    await page.waitForFunction(
      () =>
        document.querySelector('input[name="password"]') ||
        !document.querySelector<HTMLButtonElement>('#connect')?.disabled,
    );
    if (await page.getByLabel('Viewer password', { exact: true }).count()) {
      await page.getByLabel('Viewer password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Unlock exhibit' }).click();
    }
    await page.locator('#connect').waitFor();
    await page.waitForFunction(
      () => document.querySelector<HTMLButtonElement>('#connect')?.disabled === false,
    );
    if (process.env.RADIO_EXPECT_TRACK) {
      await page.waitForFunction(
        (title) => document.querySelector('[data-testid="track-title"]')?.textContent === title,
        process.env.RADIO_EXPECT_TRACK,
        { timeout: 15000 },
      );
      result.metadataBeforeListening = true;
    }
    await page.locator('#connect').click();
    await page.waitForFunction(
      () => document.querySelector('#connect')?.textContent?.includes('Disconnect'),
      null,
      { timeout: 60000 },
    );
    await page.waitForFunction(
      () => window.__peers.at(-1)?.__spectrum?.bands.some((x) => x > 0),
      null,
      { timeout: 15000 },
    );
  }
  await pages[0].waitForTimeout(3500);
  for (const page of pages) {
    await page.waitForFunction(
      () => {
        const h = window.__peers.at(-1)?.__telemetry?.hardware;
        return h && h.cpuBusyBps.every((value) => value !== null) && h.chipTemperatureMc !== null;
      },
      undefined,
      { timeout: 15000 },
    );
    const sample = await page.evaluate(sampleReceiver);
    result.receivers.push(sample);
    assert.equal(sample.connection, 'connected');
    assert.ok(sample.packets !== undefined && sample.packets > 100);
    assert.ok(sample.energy !== undefined && sample.energy > 0);
    assert.equal(sample.codec?.toLowerCase(), 'audio/opus');
    assert.equal(sample.firmware, 'rust');
    assert.equal(sample.hasRandom, false);
    assert.ok(sample.hardware);
    assert.ok(
      sample.hardware.cpuBusyBps.every(
        (value) => value !== null && Number.isInteger(value) && value >= 0 && value <= 10000,
      ),
    );
    assert.ok(
      sample.hardware.chipTemperatureMc !== null &&
        sample.hardware.chipTemperatureMc >= -10000 &&
        sample.hardware.chipTemperatureMc <= 80000,
    );
    assert.ok(sample.hardware.internal.free > 0);
    assert.ok(sample.radioStackFree !== undefined && sample.radioStackFree > 0);
    assert.ok(sample.hardware.psram.free > 0 && sample.hardware.psram.free <= 16 * 1024 * 1024);
    assert.ok(sample.uptimeMs - sample.hardware.sampledAtMs <= 3000);
    assert.equal(sample.source, 'fft');
    assert.equal(sample.core, 1);
    assert.ok(sample.audioTime > 1);
    assert.equal(sample.overflow, false);
  }
  assert.equal(result.receivers[0].wires, 7);
  assert.equal(result.receivers[1].wires, 3);
  assert.ok(result.receivers[0].liveWires >= 6);
  await pages[0].getByRole('button', { name: 'Spectrum', exact: true }).click();
  await pages[0].getByRole('heading', { name: 'Live spectrum' }).waitFor();
  await pages[0].getByRole('button', { name: 'Close signal explanation' }).click();
  result.pathInspection = true;
  await pages[0].getByRole('button', { name: 'Mute', exact: true }).click();
  assert.equal(await pages[0].locator('audio').evaluate((el: HTMLAudioElement) => el.muted), true);
  assert.equal(await pages[1].locator('audio').evaluate((el: HTMLAudioElement) => el.muted), false);
  await pages[0].getByRole('button', { name: 'Unmute', exact: true }).click();
  result.personalAudio = true;
  if (process.env.RADIO_EXPECT_AUTO_ADVANCE) {
    const before = await pages[0].evaluate(playback);
    await pages[0].waitForFunction(
      (revision) => {
        const current = window.__peers.at(-1)?.__nowPlaying;
        return current && current.revision !== revision;
      },
      before.revision,
      { timeout: 45000 },
    );
    await pages[0].waitForFunction(() => {
      const peer = window.__peers.at(-1);
      return peer?.__nowPlaying && peer.__spectrum?.revision === peer.__nowPlaying.revision;
    });
    assert.ok(
      await pages[0].evaluate(
        (pts) => window.__peers.length === 1 && (window.__peers.at(-1)?.__spectrum?.pts ?? 0) > pts,
        before.pts,
      ),
    );
    result.automaticAdvanceWithoutReconnect = true;
  }

  await pages[0].locator('#claim').click();
  await pages[0].getByRole('button', { name: 'Set LED to blue' }).click();
  await pages[0].waitForFunction(() =>
    document.querySelector('[data-testid="ack"]')?.textContent?.includes('Board confirmed'),
  );
  await pages[1].waitForFunction(
    () =>
      document.querySelector('[data-testid="board-led"]')?.getAttribute('data-rgb') === '0,10,32',
  );
  assert.equal(await pages[1].getByRole('button', { name: 'Set LED to coral' }).isDisabled(), true);
  result.ledAndSpectator = true;
  await pages[0].locator('#pause').click();
  await pages[0].waitForFunction(() => {
    const spectrum = window.__peers.at(-1)?.__spectrum;
    return spectrum?.paused === true && spectrum.bands.every((x) => x === 0);
  });
  await pages[0].waitForFunction(() => window.__peers.at(-1)?.__telemetry?.paused);
  const paused = await pages[0].evaluate(() => window.__peers.at(-1)?.__telemetry);
  assert.ok(paused);
  await pages[0].waitForFunction((sequence) => {
    const sample = window.__peers.at(-1)?.__telemetry;
    return sample?.paused && sample.sequence >= sequence + 2;
  }, paused.sequence);
  const held = await pages[0].evaluate(() => window.__peers.at(-1)?.__telemetry);
  assert.equal(held?.positionMs, paused.positionMs);
  if (paused.music && held?.music) {
    result.pausedReads = held.music.reads - paused.music.reads;
    assert.equal(result.pausedReads, 0);
  }

  if (process.env.RADIO_EXPECT_PLAYLIST) {
    const before = await pages[0].evaluate(playback);
    assert.ok(before.trackCount > 1);
    assert.equal(await pages[1].locator('#next-track').isDisabled(), true);
    await pages[0].locator('#next-track').click();
    for (const page of pages) {
      await page.waitForFunction(
        (expected) => {
          const peer = window.__peers.at(-1);
          return (
            peer?.__nowPlaying?.trackIndex === expected &&
            peer.__spectrum?.revision === peer.__nowPlaying.revision
          );
        },
        (before.trackIndex + 1) % before.trackCount,
      );
      assert.equal(
        await page.getByTestId('track-title').textContent(),
        await page.evaluate(() => window.__peers.at(-1)?.__nowPlaying?.track?.title ?? 'Music'),
      );
      assert.equal(await page.evaluate(() => window.__peers.length), 1);
      assert.ok(
        await page.evaluate(
          (pts) => (window.__peers.at(-1)?.__spectrum?.pts ?? 0) > pts,
          before.pts,
        ),
      );
    }
    result.nextTrackWithoutReconnect = true;
  }
  await pages[0].getByRole('button', { name: 'Resume track' }).click();
  await pages[0].waitForFunction(() => {
    const spectrum = window.__peers.at(-1)?.__spectrum;
    return spectrum?.paused === false && spectrum.bands.some((x) => x > 0);
  });
  await pages[0].locator('#restart').click();
  await pages[0].waitForFunction(() => {
    const spectrum = window.__peers.at(-1)?.__spectrum;
    return spectrum && spectrum.position < 1000;
  });
  result.pauseResumeRestart = true;
  await pages[0].locator('#claim').click();
  await pages[1].waitForFunction(
    () => document.querySelector<HTMLButtonElement>('#claim')?.disabled === false,
  );
  await pages[1].locator('#claim').click();
  await pages[1].getByRole('button', { name: 'Set LED to green' }).click();
  await pages[1].waitForFunction(() =>
    document.querySelector('[data-testid="ack"]')?.textContent?.includes('Board confirmed'),
  );
  result.mobileHandoff = true;
  const first = result.receivers[0];
  const last = await pages[0].evaluate(sampleReceiver);
  assert.ok(
    last.packets !== undefined && first.packets !== undefined && last.packets > first.packets,
  );
  result.skippedDuringTest = last.skippedFrames - first.skippedFrames;
  for (let i = 0; i < pages.length; i++) {
    await pages[i].screenshot({
      path: new URL(i ? 'mobile-live.png' : 'desktop-live.png', output).pathname,
      mask: [pages[i].getByTestId('dial-in-details')],
      fullPage: true,
    });
  }
  await pages[1].locator('#claim').click();
  for (const page of pages) await page.locator('#connect').click();
  result.passed = true;
  assert.equal(staticTrackRequests, 0);
  result.noStaticTrackManifest = true;
  assert.deepEqual(errors, []);
} catch (error) {
  result.passed = false;
  result.error = error instanceof Error ? error.message : 'Live test failed';
  process.exitCode = 1;
  for (let i = 0; i < pages.length; i++) {
    result[`page${i}`] = await pages[i]
      .locator('[role="status"], [role="alert"]')
      .allInnerTexts()
      .catch(() => []);
    await pages[i]
      .screenshot({
        path: new URL(`failure-${i}.png`, output).pathname,
        fullPage: true,
        mask: [pages[i].getByTestId('dial-in-details')],
      })
      .catch(() => {});
  }
} finally {
  result.errors = errors;
  await fs.writeFile(new URL('live-result.json', output), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  for (const context of contexts) await context.close();
  await browser.close();
}
