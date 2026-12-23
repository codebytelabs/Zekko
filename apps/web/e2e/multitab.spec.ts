// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  LIVE_BALANCE_TIMEOUT_MS,
  LIVE_FAUCET_PASSES,
  QA_MODE,
  allowSkip,
  attachErrorCollector,
  claimFaucet,
  newWallet,
  requireDesktop,
  seedLocalRpcIfNeeded,
  waitForBalance,
} from './fixtures';

test.describe('Multi-Tab Live Balance Synchronization', () => {
  test('[FE-E-14] faucet claim in tab A updates tab B navbar balance within 8s without reload', async ({
    page,
    context,
  }, testInfo) => {
    requireDesktop(testInfo);
    if (QA_MODE === 'live' && LIVE_FAUCET_PASSES <= 0) {
      allowSkip(testInfo, 'LIVE_FAUCET_PASSES=0 skips live multi-tab faucet claim.');
    }
    test.setTimeout(90_000);

    const passphrase = 'zekko-e2e-multitab';
    const errorsA = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    // Tab A creates wallet (stores encrypted vault in shared localStorage)
    const wallet = await newWallet(page, { passphrase });

    // Tab B opens /wallet, unlocks same vault, observes initial 0 ZKO balance
    const pageB = await context.newPage();
    const errorsB = attachErrorCollector(pageB);
    await seedLocalRpcIfNeeded(pageB);
    await pageB.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await expect(pageB.locator('#wallet-unlock-passphrase')).toBeVisible({ timeout: 15_000 });
    await pageB.fill('#wallet-unlock-passphrase', passphrase);
    await pageB.getByRole('button', { name: 'Unlock Web Vault' }).click();
    await expect(pageB.locator('[data-testid="nav-balance-zko"]')).toContainText(/^0\b/, {
      timeout: 15_000,
    });

    // Tab A claims faucet
    const claim = await claimFaucet(page, { address: wallet.address });
    if (claim.status === 429) {
      await pageB.close();
      throw new Error(
        `Faucet 429 in multitab test: scope=${claim.scope ?? 'unknown'} retry_after_secs=${claim.retryAfterSecs ?? 'unknown'}`
      );
    }
    expect(claim.status).toBe(200);

    // Tab B navbar chip updates to 1,000,000 ZKO within 8s with NO reload or Refresh click
    await pageB.bringToFront();
    await waitForBalance(pageB, '[data-testid="nav-balance-zko"]', '1,000,000', LIVE_BALANCE_TIMEOUT_MS);

    await pageB.close();
    errorsB.assertClean();
    errorsA.assertClean();
  });
});
