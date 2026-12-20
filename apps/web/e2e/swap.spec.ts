// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  LIVE_BALANCE_TIMEOUT_MS,
  LIVE_FAUCET_PASSES,
  QA_MODE,
  RPC_URL,
  allowSkip,
  assertNoHorizontalOverflow,
  attachErrorCollector,
  claimFaucet,
  extractTxIdFromHref,
  newWallet,
  requireDesktop,
  seedLocalRpcIfNeeded,
  waitForBalance,
  waitForTxConfirmed,
} from './fixtures';

interface PoolDto {
  pool_id: string;
  reserve_a: string;
  reserve_b: string;
  swap_count: number;
}

test.describe('AMM Swap DEX (Both Pools & Directions)', () => {
  test('[FE-E-09] [LIVE-02] quotes both pools, flags price impact, executes signed sell & buy swaps, updates balances and reserves live', async ({
    page,
    request,
  }, testInfo) => {
    requireDesktop(testInfo);
    if (QA_MODE === 'live' && LIVE_FAUCET_PASSES <= 0) {
      allowSkip(testInfo, 'LIVE_FAUCET_PASSES=0 skips live swap execution.');
    }
    test.setTimeout(120_000);

    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    const poolsBeforeRes = await request.get(`${RPC_URL}/v1/pools`);
    expect(poolsBeforeRes.ok()).toBe(true);
    const poolsBeforeRaw = (await poolsBeforeRes.json()) as PoolDto[] | { pools: PoolDto[] };
    const poolsBefore = Array.isArray(poolsBeforeRaw) ? poolsBeforeRaw : poolsBeforeRaw.pools;
    const usdcPoolBefore = poolsBefore.find((p) => p.pool_id === 'tZKO-tUSDC');
    expect(usdcPoolBefore, 'tZKO-tUSDC pool must exist').toBeDefined();

    // Create + fund wallet
    await newWallet(page);
    const claim = await claimFaucet(page, { useConnectedWallet: true });
    if (claim.status === 429) {
      throw new Error(
        `Faucet 429 while funding swap test: scope=${claim.scope ?? 'unknown'} retry_after_secs=${claim.retryAfterSecs ?? 'unknown'}`
      );
    }
    expect(claim.status).toBe(200);
    if (claim.txId) {
      await waitForTxConfirmed(request, claim.txId);
    }

    await page.getByRole('link', { name: 'Swap on AMM' }).click();
    await expect(page).toHaveURL(/\/swap$/);
    await waitForBalance(page, '[data-testid="nav-balance-tzko"]', '100', LIVE_BALANCE_TIMEOUT_MS);

    // Default pool must be tZKO-tUSDC and tZKO-tWBTC must live inside Experimental pools optgroup
    const poolSelect = page.locator('#swap-pool-select');
    await expect(poolSelect).toHaveValue('tZKO-tUSDC');
    await expect(
      poolSelect.locator('optgroup[label="Experimental pools"] option[value="tZKO-tWBTC"]')
    ).toBeAttached();
    await expect(page.getByText('Estimated pool price impact; excludes fees.')).toBeVisible();
    await expect(page.getByText(/LP Fee \(/)).toBeVisible();
    await expect(page.getByText('Network Gas Fee')).toBeVisible();
    await expect(page.getByText('Slippage Tolerance')).toBeVisible();
    await expect(page.getByText('Minimum Received')).toBeVisible();

    // Check quote on experimental pool (tZKO-tWBTC) and verify honest label + live reserve
    await poolSelect.selectOption('tZKO-tWBTC');
    await expect(
      page.locator('p, span').filter({ hasText: 'Test asset · not BTC-backed' }).first()
    ).toBeVisible();
    await expect(page.getByText(/Current RPC reserve:/i)).toBeVisible();
    await page.getByRole('button', { name: 'Sell tZKO' }).click();
    await page.fill('#swap-amount-in', '10');
    const output = page.locator('output[for="swap-amount-in"]');
    await expect(output).not.toHaveText(/^(?:0|Updating\.\.\.)$/, { timeout: 15_000 });

    // Switch back to default tZKO-tUSDC and execute SELL 20 tZKO -> tUSDC
    await poolSelect.selectOption('tZKO-tUSDC');
    await page.getByRole('button', { name: 'Sell tZKO' }).click();
    await page.fill('#swap-amount-in', '20');
    const swapBtn = page.getByRole('button', { name: 'Sign & Swap (FIPS 204)' });
    await expect(swapBtn).toBeEnabled({ timeout: 20_000 });
    await swapBtn.click();

    const sellReceipt = page.locator('section[aria-labelledby="swap-card-heading"] [role="status"]', {
      hasText: /Confirming Swap|Swap Confirmed|Swap Submitted/,
    });
    await expect(sellReceipt).toBeVisible({ timeout: 25_000 });
    const sellTxId = extractTxIdFromHref(
      await sellReceipt.getByRole('link', { name: 'Inspect Proof in Explorer' }).getAttribute('href')
    );
    await waitForTxConfirmed(request, sellTxId);

    // Pool reserves & swap count MUST have changed after sell swap
    const poolsAfterSellRes = await request.get(`${RPC_URL}/v1/pools`);
    const poolsAfterSellRaw = (await poolsAfterSellRes.json()) as PoolDto[] | { pools: PoolDto[] };
    const poolsAfterSell = Array.isArray(poolsAfterSellRaw) ? poolsAfterSellRaw : poolsAfterSellRaw.pools;
    const usdcPoolAfterSell = poolsAfterSell.find((p) => p.pool_id === 'tZKO-tUSDC');
    expect(usdcPoolAfterSell?.swap_count).toBeGreaterThan(usdcPoolBefore?.swap_count ?? 0);
    expect(usdcPoolAfterSell?.reserve_a).not.toBe(usdcPoolBefore?.reserve_a);

    // Start new swap: BUY tZKO with 25 tUSDC
    await page.getByRole('button', { name: 'New Swap' }).click();
    await page.getByRole('button', { name: 'Buy tZKO' }).click();
    await page.fill('#swap-amount-in', '25');
    await expect(swapBtn).toBeEnabled({ timeout: 20_000 });
    await swapBtn.click();

    const buyReceipt = page.locator('section[aria-labelledby="swap-card-heading"] [role="status"]', {
      hasText: /Confirming Swap|Swap Confirmed|Swap Submitted/,
    });
    await expect(buyReceipt).toBeVisible({ timeout: 25_000 });
    const buyTxId = extractTxIdFromHref(
      await buyReceipt.getByRole('link', { name: 'Inspect Proof in Explorer' }).getAttribute('href')
    );
    await waitForTxConfirmed(request, buyTxId);

    // Swap count incremented again
    const poolsFinalRes = await request.get(`${RPC_URL}/v1/pools`);
    const poolsFinalRaw = (await poolsFinalRes.json()) as PoolDto[] | { pools: PoolDto[] };
    const poolsFinal = Array.isArray(poolsFinalRaw) ? poolsFinalRaw : poolsFinalRaw.pools;
    const usdcPoolFinal = poolsFinal.find((p) => p.pool_id === 'tZKO-tUSDC');
    expect(usdcPoolFinal?.swap_count).toBeGreaterThan(usdcPoolAfterSell?.swap_count ?? 0);

    await assertNoHorizontalOverflow(page, '/swap');
    errors.assertClean();
  });

  test('[L05-QUOTE-HONESTY] formats 0/1/nonzero bps impact, guards stale late quotes, blocks offline signing, and groups experimental pool', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo, 'Deterministic mocked swap economics test runs once on desktop.');
    test.setTimeout(60_000);

    const errors = attachErrorCollector(page, { allowOfflineNetwork: true });
    await seedLocalRpcIfNeeded(page);

    const mockPools = [
      {
        pool_id: 'tZKO-tUSDC',
        token_a: 'tZKO',
        token_b: 'tUSDC',
        reserve_a: '1000000000000000000000000',
        reserve_b: '500000000000',
        fee_bps: 30,
        swap_count: 4,
        volume_a: '200000000000000000000',
        volume_b: '100000000',
        spot_price_b_per_a: '0.50000000',
        spot_price_a_per_b: '2.00000000',
      },
      {
        pool_id: 'tZKO-tWBTC',
        token_a: 'tZKO',
        token_b: 'tWBTC',
        reserve_a: '500000000000000000000000',
        reserve_b: '100000000',
        fee_bps: 30,
        swap_count: 0,
        volume_a: '0',
        volume_b: '0',
        spot_price_b_per_a: '0.00000200',
        spot_price_a_per_b: '500000.00000000',
      },
    ];

    await page.route('**/v1/pools', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ pools: mockPools }),
      });
    });

    await page.route('**/v1/txs*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ txs: [] }),
      });
    });

    await page.route('**/v1/address/*', async (route) => {
      const url = route.request().url();
      const addr = url.split('/v1/address/')[1]?.split('?')[0] ?? 'zk1mock';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          address: addr,
          nonce: 0,
          balances: {
            tZKO: '500000000000000000000',
            tUSDC: '500000000',
            tWBTC: '0',
          },
        }),
      });
    });

    let quoteMode: 'bps0' | 'bps1' | 'bps123' | 'race' | 'offline' = 'bps0';
    let releaseStaleQuote: (() => void) | null = null;
    let markStaleQuoteStarted: (() => void) | null = null;
    const staleQuoteStarted = new Promise<void>((resolve) => {
      markStaleQuoteStarted = resolve;
    });

    await page.route('**/v1/swap/quote*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const pool = reqUrl.searchParams.get('pool') ?? 'tZKO-tUSDC';
      const tokenIn = reqUrl.searchParams.get('token_in') ?? 'tZKO';
      const amountIn = reqUrl.searchParams.get('amount_in') ?? '0';
      const tokenOut = tokenIn === 'tZKO' ? 'tUSDC' : 'tZKO';

      if (quoteMode === 'offline') {
        await route.abort('failed');
        return;
      }

      if (quoteMode === 'race' && amountIn === '1000000000000000000') {
        markStaleQuoteStarted?.();
        await new Promise<void>((resolve) => {
          releaseStaleQuote = resolve;
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            pool_id: pool,
            token_in: tokenIn,
            token_out: tokenOut,
            amount_in: amountIn,
            amount_out: '999000000',
            fee_amount: '3000000000000000',
            fee_bps: 30,
            price_impact_bps: 420,
            min_amount_out_1pct: '989010000',
            reserve_in: '1000000000000000000000000',
            reserve_out: '500000000000',
          }),
        });
        return;
      }

      const bps =
        quoteMode === 'bps0' ? 0 : quoteMode === 'bps1' ? 1 : quoteMode === 'bps123' ? 123 : 5;
      const amountOut = quoteMode === 'race' ? '9500000' : '4980000';

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          pool_id: pool,
          token_in: tokenIn,
          token_out: tokenOut,
          amount_in: amountIn,
          amount_out: amountOut,
          fee_amount: '30000000000000000',
          fee_bps: 30,
          price_impact_bps: bps,
          min_amount_out_1pct: '4930200',
          reserve_in: '1000000000000000000000000',
          reserve_out: '500000000000',
        }),
      });
    });

    await newWallet(page);
    await page
      .locator('section[aria-label="Try Zekko PQ in 60 Seconds"] a[href="/swap"], footer a[href="/swap"]')
      .first()
      .click();
    await expect(page).toHaveURL(/\/swap$/);
    await expect(page.getByRole('heading', { name: 'Testnet DEX Swap' })).toBeVisible();

    const poolSelect = page.locator('#swap-pool-select');
    const impactEl = page.locator('[data-testid="swap-price-impact"]');
    const amountInput = page.locator('#swap-amount-in');
    const outputEl = page.locator('output[for="swap-amount-in"]');
    const swapBtn = page.getByRole('button', { name: 'Sign & Swap (FIPS 204)' });

    // Default pool & honest empty state
    await expect(poolSelect).toHaveValue('tZKO-tUSDC');
    await expect(impactEl).toHaveText('—');
    await expect(page.getByText('Estimated pool price impact; excludes fees.')).toBeVisible();
    await expect(page.getByText(/LP Fee \(/)).toBeVisible();
    await expect(page.getByText('Network Gas Fee')).toBeVisible();
    await expect(page.getByText('Slippage Tolerance')).toBeVisible();
    await expect(page.getByText('Minimum Received')).toBeVisible();
    await expect(swapBtn).toBeDisabled();

    // Experimental group + honest asset label + live reserve (no hardcoded promise)
    await expect(
      poolSelect.locator('optgroup[label="Experimental pools"] option[value="tZKO-tWBTC"]')
    ).toBeAttached();
    await poolSelect.selectOption('tZKO-tWBTC');
    await expect(
      page.locator('p, span').filter({ hasText: 'Test asset · not BTC-backed' }).first()
    ).toBeVisible();
    await expect(page.getByText(/Current RPC reserve:.*1 tWBTC/i)).toBeVisible();
    await poolSelect.selectOption('tZKO-tUSDC');

    // Switch to Sell tZKO and test 0 bps -> "Under 0.01%" (never "0.00%")
    await page.getByRole('button', { name: 'Sell tZKO' }).click();
    quoteMode = 'bps0';
    await amountInput.fill('10');
    await expect(impactEl).toHaveText('Under 0.01%');
    await expect(impactEl).not.toHaveText(/0\.00%/);
    await expect(swapBtn).toBeEnabled();

    // 1 bps -> "0.01%"
    quoteMode = 'bps1';
    await amountInput.fill('11');
    await expect(impactEl).toHaveText('0.01%');

    // Nonzero bps -> "1.23%"
    quoteMode = 'bps123';
    await amountInput.fill('12');
    await expect(impactEl).toHaveText('1.23%');

    // Late/stale quote arriving after input change must be ignored
    quoteMode = 'race';
    await amountInput.fill('1');
    await staleQuoteStarted;
    await amountInput.fill('20');
    await expect(outputEl).toHaveText('9.5');
    await expect(impactEl).toHaveText('0.05%');
    if (releaseStaleQuote) {
      const done = releaseStaleQuote as () => void;
      done();
      await page.waitForTimeout(200);
    }
    await expect(outputEl).toHaveText('9.5');
    await expect(impactEl).toHaveText('0.05%');
    await expect(swapBtn).toBeEnabled();

    // Offline preview cannot enable signing and renders exact label
    quoteMode = 'offline';
    await amountInput.fill('25');
    await expect(page.getByText('Estimate only · live quote required').first()).toBeVisible();
    await expect(swapBtn).toBeDisabled();

    // Default tZKO/tUSDC Buy direction works too
    quoteMode = 'bps1';
    await page.getByRole('button', { name: 'Buy tZKO' }).click();
    await expect(swapBtn).toBeDisabled();
    await amountInput.fill('5');
    await expect(impactEl).toHaveText('0.01%');
    await expect(swapBtn).toBeEnabled();

    await assertNoHorizontalOverflow(page, '/swap');
    errors.assertClean();
  });
});
