// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  BASE_URL,
  LIVE_BALANCE_TIMEOUT_MS,
  LIVE_FAUCET_PASSES,
  QA_MODE,
  RPC_URL,
  allowSkip,
  assertNoHorizontalOverflow,
  attachErrorCollector,
  claimFaucet,
  newWallet,
  recordLiveReport,
  requireDesktop,
  seedLocalRpcIfNeeded,
  waitForBalance,
} from './fixtures';

test.describe('Live Post-Faucet Balances & Explorer Propagation', () => {
  test('[FE-E-04] [FE-E-05] [LIVE-01] [LIVE-04] [LIVE-05] faucet drip updates navbar, drawer, /wallet, and open explorer address tab within 8s without reload', async ({
    page,
    context,
  }, testInfo) => {
    requireDesktop(testInfo, 'Stateful faucet balance regression runs once on desktop.');
    if (QA_MODE === 'live' && LIVE_FAUCET_PASSES <= 0) {
      allowSkip(testInfo, 'LIVE_FAUCET_PASSES=0 explicitly requested no live faucet claim.');
    }
    test.setTimeout(90_000);

    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    // 1. Create a brand-new wallet in Tab A
    const wallet = await newWallet(page);

    // 2. Open Tab B to /explorer/address/<addr> BEFORE claiming faucet (0 balance, 0 txs)
    const explorerPage = await context.newPage();
    const explorerErrors = attachErrorCollector(explorerPage);
    await seedLocalRpcIfNeeded(explorerPage);
    await explorerPage.goto(`/explorer/address/${encodeURIComponent(wallet.address)}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(explorerPage.locator('[data-testid="addr-balance-zko"]')).toContainText(/^0\b/, {
      timeout: 15_000,
    });
    await expect(explorerPage.locator('[data-testid="addr-tx-count"]')).toContainText('0');

    // 3. Claim faucet in Tab A (without reloading or clicking Refresh anywhere after)
    const claim = await claimFaucet(page, { useConnectedWallet: true });
    if (claim.status === 429) {
      const msg = `Faucet rate-limited (HTTP 429): scope=${claim.scope ?? 'unknown'} retry_after_secs=${claim.retryAfterSecs ?? 'unknown'}`;
      recordLiveReport({
        timestampIso: new Date().toISOString(),
        mode: QA_MODE,
        baseUrl: BASE_URL,
        rpcUrl: RPC_URL,
        test: 'balances-live',
        status: 'fail',
        txIds: [],
        elapsedMs: claim.elapsedMs,
        notes: msg,
      });
      throw new Error(msg);
    }

    expect(claim.status, `Expected HTTP 200 from POST /v1/faucet, got ${claim.status}`).toBe(200);
    expect(claim.txId, 'Faucet response must include tx_id').toBeTruthy();

    const faucetConfirmedStart = Date.now();

    // 4. Verify faucet receipt status transitions to confirmed block #N with honest heading
    const faucetStatus = page.locator('[data-testid="faucet-status"]');
    await expect(faucetStatus).toBeVisible({ timeout: LIVE_BALANCE_TIMEOUT_MS });
    await expect(faucetStatus).toContainText(/Confirmed\s+in\s+block\s+#\d+/i, {
      timeout: LIVE_BALANCE_TIMEOUT_MS,
    });
    const faucetConfirmationSection = page.locator('section[aria-label="Faucet confirmation"]');
    await expect(faucetConfirmationSection).toContainText(
      /Testnet transaction confirmed(?:\s+in\s+block\s+#\d+)?/i
    );
    await expect(faucetConfirmationSection).toContainText(/Receipt ZKO/i);
    await expect(faucetConfirmationSection).toContainText(/Receipt USDC/i);

    // 5. Navbar chip MUST update to 1,000,000 ZKO without reload or Refresh click
    await waitForBalance(page, '[data-testid="nav-balance-zko"]', '1,000,000', LIVE_BALANCE_TIMEOUT_MS);

    // 6. Wallet drawer MUST show 1,000,000 ZKO + 5,000 USDC without reload or Refresh click
    await page.getByRole('button', { name: /zk1/ }).click();
    const drawerDialog = page.getByRole('dialog', { name: 'Zekko Post-Quantum Wallet Connector' });
    await expect(drawerDialog).toBeVisible();
    await waitForBalance(page, '[data-testid="drawer-balance-zko"]', '1,000,000', LIVE_BALANCE_TIMEOUT_MS);
    await expect(drawerDialog).toContainText(/5,?000(?:\.0+)?\s*USDC/);
    await page.getByRole('button', { name: 'Close wallet drawer' }).first().click();

    // 7. Navigate in-app to /wallet (no reload) — portfolio MUST show 1,000,000 ZKO + 5,000 USDC
    await page.getByRole('link', { name: 'Open Web Wallet' }).click();
    await expect(page).toHaveURL(/\/wallet$/);
    await waitForBalance(page, '[data-testid="wallet-balance-zko"]', '1,000,000', LIVE_BALANCE_TIMEOUT_MS);
    const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
    await expect(portfolio).toContainText(/USDC[\s\S]*5,?000(?:\.0+)?/, { timeout: LIVE_BALANCE_TIMEOUT_MS });
    await assertNoHorizontalOverflow(page, '/wallet');

    // 8. Switch to already-open Explorer Tab B — MUST show pending/confirmed row + 1,000,000 ZKO + tx_count >= 1 WITHOUT reload
    await explorerPage.bringToFront();
    const pendingOrConfirmed = explorerPage.locator(
      '[data-testid="addr-pending-row"], [data-testid="addr-tx-row"]'
    );
    await expect(pendingOrConfirmed.first()).toBeVisible({ timeout: LIVE_BALANCE_TIMEOUT_MS });
    await expect(explorerPage.locator('[data-testid="addr-tx-row"]').first()).toBeVisible({
      timeout: LIVE_BALANCE_TIMEOUT_MS,
    });
    await waitForBalance(
      explorerPage,
      '[data-testid="addr-balance-zko"]',
      '1,000,000',
      LIVE_BALANCE_TIMEOUT_MS
    );
    await expect(explorerPage.locator('[data-testid="addr-tx-count"]')).not.toHaveText('0', {
      timeout: LIVE_BALANCE_TIMEOUT_MS,
    });
    await assertNoHorizontalOverflow(explorerPage, `/explorer/address/${wallet.address}`);

    const totalPropagationMs = Date.now() - faucetConfirmedStart;
    recordLiveReport({
      timestampIso: new Date().toISOString(),
      mode: QA_MODE,
      baseUrl: BASE_URL,
      rpcUrl: RPC_URL,
      test: 'balances-live',
      status: 'pass',
      txIds: claim.txId ? [claim.txId] : [],
      elapsedMs: totalPropagationMs,
      notes: `address=${wallet.address} propagation_ms=${totalPropagationMs}`,
    });

    await explorerPage.close();
    explorerErrors.assertClean();
    errors.assertClean();
  });

  test('[LIVE-03] CORS headers from web origin and WebSocket handshake succeed', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo, 'Network CORS + WS handshake check runs once on desktop.');

    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    const corsResponses: Array<{ url: string; acao: string | undefined; status: number }> = [];
    page.on('response', (res) => {
      if (res.url().startsWith(RPC_URL) && res.url().includes('/v1/')) {
        corsResponses.push({
          url: res.url(),
          acao: res.headers()['access-control-allow-origin'],
          status: res.status(),
        });
      }
    });

    await page.goto('/status', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Operational — All 5 Telemetry Probes Healthy')).toBeVisible({
      timeout: 25_000,
    });

    if (QA_MODE === 'live') {
      expect(corsResponses.length, 'Expected live RPC responses from /status').toBeGreaterThan(0);
      const origin = new URL(BASE_URL).origin;
      for (const item of corsResponses) {
        expect(item.status, `Unexpected status on ${item.url}`).toBeLessThan(400);
        expect(
          item.acao === '*' || item.acao === origin,
          `Missing/mismatched ACAO header on ${item.url}: got "${item.acao ?? 'none'}" for origin "${origin}"`
        ).toBe(true);
      }

      // Verify wss:// WebSocket upgrade succeeds over HTTPS RPC
      const wsUrl = RPC_URL.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:') + '/ws';
      const wsOk = await page.evaluate(
        (targetWs: string) =>
          new Promise<boolean>((resolve) => {
            const ws = new WebSocket(targetWs);
            const timer = window.setTimeout(() => {
              ws.close();
              resolve(false);
            }, 6_000);
            ws.onopen = () => {
              window.clearTimeout(timer);
              ws.close(1000, 'qa-check');
              resolve(true);
            };
            ws.onerror = () => {
              window.clearTimeout(timer);
              resolve(false);
            };
          }),
        wsUrl
      );
      expect(wsOk, `WebSocket handshake failed for ${wsUrl}`).toBe(true);
    }

    errors.assertClean();
  });
});
