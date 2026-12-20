// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  RPC_URL,
  assertNoHorizontalOverflow,
  attachErrorCollector,
  requireDesktop,
  seedLocalRpcIfNeeded,
} from './fixtures';

const OFFLINE_RPC_URL = 'http://127.0.0.1:19999';

test.describe('Status Probes & RPC Switcher', () => {
  test('[FE-E-11] /status reports all 5 probes operational on live RPC and degraded/unreachable when RPC is down', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/status', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Operational — All 5 Telemetry Probes Healthy')).toBeVisible({
      timeout: 25_000,
    });
    await expect(page.getByText('GET /health')).toBeVisible();
    await expect(page.getByText('GET /v1/info')).toBeVisible();
    await expect(page.getByText('GET /v1/metrics')).toBeVisible();
    await expect(page.getByRole('cell', { name: 'GET /v1/pools' })).toBeVisible();
    await expect(page.getByText('WS /ws')).toBeVisible();
    await assertNoHorizontalOverflow(page, '/status');
    errors.assertClean();

    // Simulate unreachable RPC via route abort (separate error collector allowing offline network)
    const offlineErrors = attachErrorCollector(page, { allowOfflineNetwork: true });
    await page.route(`${RPC_URL}/**`, (route) => route.abort('connectionrefused'));
    await page.getByRole('button', { name: 'Refresh Probes' }).click();
    await expect(page.getByText(/Unreachable|Degraded/i).first()).toBeVisible({
      timeout: 15_000,
    });
    await page.unroute(`${RPC_URL}/**`);

    expect(offlineErrors.pageErrors).toEqual([]);
  });

  test('[FE-E-12] RPC switcher surfaces honest checking/stale/unavailable states, recovers, and persists across reload', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page, { allowOfflineNetwork: true });
    await seedLocalRpcIfNeeded(page);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const rpcTrigger = page.getByRole('button', { name: 'Select Zekko Testnet RPC endpoint' });
    const ticker = page.locator('section[aria-label="Live Testnet Telemetry"]');
    await expect(ticker).toContainText('Live Telemetry (zekko-testnet-1)', { timeout: 20_000 });

    // Switch to an unreachable RPC -> should surface RPC unavailable (after 2 consecutive failures)
    await rpcTrigger.click();
    await page.fill('#zekko-custom-rpc-input', OFFLINE_RPC_URL);
    await page.getByRole('button', { name: 'Use', exact: true }).click();
    await page.keyboard.press('Escape');

    // Landing ticker shows checking first, then RPC unavailable with Retry action
    await expect(ticker).toContainText(/RPC unavailable/i, { timeout: 20_000 });
    await expect(ticker.getByRole('button', { name: 'Retry' })).toBeVisible();

    // /faucet shows unable-to-reach treasury message
    await page.goto('/faucet', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/RPC unavailable|unable to reach/i).first()).toBeVisible({
      timeout: 20_000,
    });

    // /wallet persists offline RPC endpoint in localStorage
    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    const storedAfterOffline = await page.evaluate(() =>
      window.localStorage.getItem('zekko_active_rpc_url_v1')
    );
    expect(storedAfterOffline).toBe(OFFLINE_RPC_URL);

    // Switch back to working RPC and confirm persistence across reload
    await rpcTrigger.click();
    await page.fill('#zekko-custom-rpc-input', RPC_URL);
    await page.getByRole('button', { name: 'Use', exact: true }).click();
    await page.keyboard.press('Escape');

    await page.reload({ waitUntil: 'domcontentloaded' });
    const storedAfterRestore = await page.evaluate(() =>
      window.localStorage.getItem('zekko_active_rpc_url_v1')
    );
    expect(storedAfterRestore).toBe(RPC_URL);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(ticker).toContainText('Live Telemetry (zekko-testnet-1)', { timeout: 20_000 });
    expect(errors.pageErrors).toEqual([]);
  });

  test('[L03-01] delayed cold /v1/info (1.5s) shows Checking testnet… and never flashes Offline/unavailable', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.route('**/v1/info', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const ticker = page.locator('section[aria-label="Live Testnet Telemetry"]');
    const rpcTrigger = page.getByRole('button', { name: 'Select Zekko Testnet RPC endpoint' });

    // During the 1.5s cold probe window, neither ticker nor selector may say Offline or unavailable
    await expect(ticker).toContainText(/Checking testnet/i, { timeout: 5_000 });
    await expect(ticker).not.toContainText(/Offline|unavailable/i);
    await expect(rpcTrigger).not.toContainText(/Offline|unavailable/i);

    await expect(ticker).toContainText('Live Telemetry (zekko-testnet-1)', { timeout: 15_000 });
    await page.unroute('**/v1/info');
    errors.assertClean();
  });

  test('[L03-02] first failure after success shows Stale with last-known figures; second failure shows RPC unavailable with Retry', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page, { allowOfflineNetwork: true });
    await seedLocalRpcIfNeeded(page);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const ticker = page.locator('section[aria-label="Live Testnet Telemetry"]');
    await expect(ticker).toContainText('Live Telemetry (zekko-testnet-1)', { timeout: 20_000 });

    let failCount = 0;
    await page.route('**/v1/info', async (route) => {
      failCount += 1;
      await route.abort('connectionrefused');
    });

    // Trigger 1st failure -> Stale, retaining last-known values
    await ticker.getByRole('button', { name: /Refresh|Retry/i }).click();
    await expect(ticker).toContainText(/Stale · last checked/i, { timeout: 10_000 });
    await expect(ticker).toContainText(/Last known/i);

    // Trigger 2nd consecutive failure -> RPC unavailable with Retry
    await ticker.getByRole('button', { name: /Refresh|Retry/i }).click();
    await expect(ticker).toContainText(/RPC unavailable/i, { timeout: 10_000 });
    await expect(ticker.getByRole('button', { name: 'Retry' })).toBeVisible();
    expect(failCount).toBeGreaterThanOrEqual(2);

    // Recover
    await page.unroute('**/v1/info');
    await ticker.getByRole('button', { name: 'Retry' }).click();
    await expect(ticker).toContainText('Live Telemetry (zekko-testnet-1)', { timeout: 15_000 });
    expect(errors.pageErrors).toEqual([]);
  });
});
