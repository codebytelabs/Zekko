// SPDX-License-Identifier: MIT OR Apache-2.0
import { defineConfig, devices } from '@playwright/test';

const QA_MODE = process.env['QA_MODE'] === 'live' ? 'live' : 'local';
const DEFAULT_BASE_URL =
  QA_MODE === 'live' ? 'https://zekko-web-teal.vercel.app' : 'http://127.0.0.1:3000';
const DEFAULT_RPC_URL =
  QA_MODE === 'live'
    ? 'https://zekko-testnet-node-production.up.railway.app'
    : 'http://127.0.0.1:26657';

const BASE_URL = process.env['PLAYWRIGHT_BASE_URL'] ?? DEFAULT_BASE_URL;
const RPC_URL =
  process.env['ZEKKO_E2E_RPC_URL'] ??
  process.env['NEXT_PUBLIC_ZEKKO_RPC_URL'] ??
  DEFAULT_RPC_URL;

const isLocalBase =
  BASE_URL.startsWith('http://127.0.0.1') ||
  BASE_URL.startsWith('http://localhost');
const shouldStartServers =
  QA_MODE === 'local' &&
  process.env['PLAYWRIGHT_START_SERVERS'] !== '0' &&
  isLocalBase;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI']
    ? [
        ['list'],
        ['./e2e/zero-skip-reporter.ts'],
        ['html', { open: 'never', outputFolder: 'playwright-report' }],
      ]
    : [['list'], ['./e2e/zero-skip-reporter.ts']],
  use: {
    baseURL: BASE_URL,
    channel: process.env['PLAYWRIGHT_CHROME_CHANNEL'] || undefined,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: process.env['CI'] ? 'retain-on-failure' : 'off',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: shouldStartServers
    ? [
        {
          command: 'cargo run -p zekko-testnet-node --locked',
          cwd: '../..',
          url: `${RPC_URL.replace(/\/+$/, '')}/health`,
          timeout: 180_000,
          reuseExistingServer: !process.env['CI'],
          env: {
            ...process.env,
            ZEKKO_LISTEN: '127.0.0.1:26657',
            ZEKKO_DATA_DIR: '/tmp/zekko-playwright-data',
            ZEKKO_FAUCET_COOLDOWN_SECS: process.env['ZEKKO_FAUCET_COOLDOWN_SECS'] ?? '0',
          },
        },
        {
          command: 'npm run start -- --hostname 127.0.0.1 --port 3000',
          cwd: '.',
          url: BASE_URL,
          timeout: 120_000,
          reuseExistingServer: !process.env['CI'],
          env: {
            ...process.env,
            NEXT_PUBLIC_ZEKKO_RPC_URL: RPC_URL,
            NEXT_PUBLIC_SITE_URL: BASE_URL,
          },
        },
      ]
    : undefined,
});
