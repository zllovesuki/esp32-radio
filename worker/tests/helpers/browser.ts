import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  chromium,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from 'playwright-core';
import type { RoomStatus } from '@/shared/contracts/signaling.ts';

export const testUrl = process.env.RADIO_TEST_URL ?? 'http://localhost:11880';
export const output = new URL('../../../artifacts/worker/', import.meta.url);

export async function connectBrowser() {
  await fs.mkdir(output, { recursive: true });
  return chromium.connectOverCDP(process.env.RADIO_CDP_URL ?? 'http://127.0.0.1:19223');
}

export function waitForPaint(page: Page) {
  return page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

type OpenPage = (options: BrowserContextOptions) => Promise<Page>;

export async function runOfflineTest(
  name: 'layout' | 'popovers',
  result: object,
  test: (openPage: OpenPage) => Promise<void>,
) {
  const browser = await connectBrowser();
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  const status: RoomStatus = { online: false, viewers: 0, controller: null, generation: null };
  const openPage: OpenPage = async (options) => {
    const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
    contexts.push(context);
    await context.route('**/api/status', (route) => route.fulfill({ json: status }));
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(testUrl);
    return page;
  };

  let error: string | undefined;
  try {
    await test(openPage);
    assert.deepEqual(errors, []);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    process.exitCode = 1;
  } finally {
    const report = { ...result, passed: error === undefined, error, errors };
    await fs.writeFile(
      new URL(`${name}-result.json`, output),
      JSON.stringify(report, null, 2) + '\n',
    );
    console.log(JSON.stringify(report));
    for (const context of contexts) await context.close();
    await browser.close();
  }
}
