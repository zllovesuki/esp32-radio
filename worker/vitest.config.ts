import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { aliases } from './dev/aliases.ts';
import { bindings } from './tests/helpers/bindings.ts';

export default defineConfig({
  resolve: { alias: aliases },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings,
      },
    }),
  ],
  test: {
    include: ['tests/runtime/**/*.test.ts'],
    setupFiles: ['tests/runtime/setup.ts'],
    testTimeout: 40000,
    hookTimeout: 15000,
  },
});
