import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import { liveBackend } from './dev/live-backend.ts';
import { developmentHosts } from './dev/hosts.ts';
import { aliases } from './dev/aliases.ts';

export default defineConfig(({ mode }) => {
  const secrets = new URL('.dev.vars', import.meta.url);
  // A clean frontend checkout only needs Node. Still check orphaned exports.
  if (existsSync(new URL('../.credential.env', import.meta.url)) || existsSync(secrets))
    execFileSync(
      process.env.PYTHON ?? 'python3',
      [
        fileURLToPath(new URL('../scripts/prepare_secrets.py', import.meta.url)),
        '--sync',
        '--if-present',
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
  const env = loadEnv(mode, process.cwd(), '');
  const dialIn = existsSync(secrets) && /^SIP_CONFIG_ID=/m.test(readFileSync(secrets, 'utf8'));
  const allowedHosts = developmentHosts(env.RADIO_DEV_HOSTS);
  return {
    resolve: { alias: aliases },
    plugins: [
      liveBackend(env.RADIO_API_ORIGIN, allowedHosts),
      react(),
      tailwindcss(),
      cloudflare({
        inspectorPort: false,
        remoteBindings: false,
        config(config) {
          // Deploying a secrets file preserves omitted secrets from older versions.
          config.vars = { ...config.vars, PHONE_ENABLED: dialIn };
          if (!dialIn && config.secrets?.required)
            config.secrets.required = config.secrets.required.filter(
              (key) => !/^(SIP|TWILIO)_/.test(key),
            );
        },
      }),
    ],
    server: {
      host: '0.0.0.0',
      port: 11880,
      strictPort: true,
      allowedHosts,
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.crt',
          '*.pem',
          '**/.git/**',
          '**/.dev.vars*',
          '**/.credential.env',
        ],
      },
    },
    preview: { host: '0.0.0.0', port: 11880, strictPort: true, allowedHosts },
  };
});
