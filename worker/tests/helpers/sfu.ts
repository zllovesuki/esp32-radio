import fs from 'node:fs/promises';
import type { TestContext } from 'node:test';
import { Miniflare, Response as MiniflareResponse, convertV4MiniflareOptions } from 'miniflare';
import type { Responder } from './sfu-fixture.ts';
import { bindings, createRadioClient, createSfu } from './sfu-fixture.ts';

export { offer, answer, track, nowPlaying, device } from './sfu-fixture.ts';

// The production bundle runs with its production compatibility flags, without
// the Node compatibility added by the source-test runner.
export async function createHarness(t: TestContext, respond?: Responder) {
  const sfu = createSfu(respond);
  const config = JSON.parse(
    await fs.readFile(new URL('../../dist/esp32_radio/wrangler.json', import.meta.url), 'utf8'),
  );
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'radio-test',
          modules: [
            {
              type: 'ESModule',
              path: 'worker.js',
              contents: await fs.readFile(
                new URL('../../dist/esp32_radio/index.js', import.meta.url),
                'utf8',
              ),
            },
          ],
          compatibilityDate: config.compatibility_date,
          compatibilityFlags: config.compatibility_flags,
          // A disabled deployment can inherit all of an earlier version's secrets.
          bindings: { ...bindings, PHONE_ENABLED: false },
          durableObjects: { ROBOTS: { className: 'RobotRoom', useSQLite: true } },
          outboundService: async (request) => {
            const response = await sfu.fetch(request);
            return new MiniflareResponse(await response.arrayBuffer(), {
              status: response.status,
              headers: Object.fromEntries(response.headers),
            });
          },
        },
      ],
    }),
  );
  t.after(() => mf.dispose());
  return {
    ...createRadioClient(async (request) => {
      const response = await mf.dispatchFetch(request.url, {
        method: request.method,
        headers: Object.fromEntries(request.headers),
        body: request.body ? await request.arrayBuffer() : undefined,
      });
      return new Response(await response.arrayBuffer(), {
        status: response.status,
        headers: Object.fromEntries(response.headers),
      });
    }),
    calls: sfu.calls,
    webhook: (path: string) =>
      mf.dispatchFetch('https://radio.example/webhooks/' + path, { method: 'POST' }),
    allocations: sfu.allocations,
  };
}
