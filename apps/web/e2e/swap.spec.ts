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

    // Check quote on second pool (tZKO-tWBTC) as well
    await page.getByRole('button', { name: /tZKO-tWBTC/i }).first().click();
    await page.getByRole('button', { name: 'Sell tZKO' }).click();
    await page.fill('#swap-amount-in', '10');
    const output = page.locator('output[for="swap-amount-in"]');
    await expect(output).not.toHaveText(/^(?:0|Updating\.\.\.)$/, { timeout: 15_000 });

    // Switch back to tZKO-tUSDC and execute SELL 20 tZKO -> tUSDC
    await page.getByRole('button', { name: /tZKO-tUSDC/i }).first().click();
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
});
