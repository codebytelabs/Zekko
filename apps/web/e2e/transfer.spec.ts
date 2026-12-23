// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  LIVE_BALANCE_TIMEOUT_MS,
  LIVE_FAUCET_PASSES,
  QA_MODE,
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

test.describe('Wallet Transfers & Validation', () => {
  test('[FE-E-08] transfer validation errors and live pending->confirmed balance updates for sender & recipient', async ({
    page,
    context,
    request,
  }, testInfo) => {
    requireDesktop(testInfo);
    if (QA_MODE === 'live' && LIVE_FAUCET_PASSES <= 0) {
      allowSkip(testInfo, 'LIVE_FAUCET_PASSES=0 skips live faucet-funded transfer test.');
    }
    test.setTimeout(120_000);

    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    // Derive a second fresh recipient wallet address via a separate context
    const recipientCtx = await context.browser()?.newContext();
    if (!recipientCtx) throw new Error('Unable to create recipient browser context.');
    const recipientPage = await recipientCtx.newPage();
    const recipientErrors = attachErrorCollector(recipientPage);
    await seedLocalRpcIfNeeded(recipientPage);
    const recipientWallet = await newWallet(recipientPage);

    // Create and fund sender wallet
    await newWallet(page);
    const claim = await claimFaucet(page, { useConnectedWallet: true });
    if (claim.status === 429) {
      await recipientCtx.close();
      throw new Error(
        `Faucet 429 while funding transfer test: scope=${claim.scope ?? 'unknown'} retry_after_secs=${claim.retryAfterSecs ?? 'unknown'}`
      );
    }
    expect(claim.status).toBe(200);
    if (claim.txId) {
      await waitForTxConfirmed(request, claim.txId);
    }

    // Open recipient's explorer page BEFORE sending (live watch, zero manual reload)
    await recipientPage.goto(`/explorer/address/${encodeURIComponent(recipientWallet.address)}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(recipientPage.locator('[data-testid="addr-balance-zko"]')).toContainText(/^0\b/);

    // Navigate to sender /wallet and wait for funded balance
    await page.getByRole('link', { name: 'Open Web Wallet' }).click();
    await expect(page).toHaveURL(/\/wallet$/);
    await waitForBalance(page, '[data-testid="wallet-balance-zko"]', '1,000,000', LIVE_BALANCE_TIMEOUT_MS);

    const sendSection = page.locator('section[aria-labelledby="wallet-send-heading"]');
    const recipientInput = page.locator('#wallet-send-recipient');
    const amountInput = page.locator('#wallet-send-amount');
    const sendButton = sendSection.locator('button[type="submit"]');

    // Validation: invalid recipient disables send and shows inline error
    await recipientInput.fill('invalid-zk-address');
    await amountInput.fill('1');
    await expect(sendSection).toContainText(/Invalid zk1/i);
    await expect(sendButton).toBeDisabled();

    // Validation: valid recipient + amount 0
    await recipientInput.fill(recipientWallet.address);
    await amountInput.fill('0');
    await sendButton.click();
    await expect(sendSection.locator('[role="alert"]')).toContainText(/greater than zero/i);

    // Validation: amount > balance
    await amountInput.fill('1000001');
    await sendButton.click();
    await expect(sendSection.locator('[role="alert"]')).toContainText(/exceeds your available/i);

    // Validation: fee shortfall (exact full 1,000,000 ZKO leaves 0 for 0.001 ZKO fee)
    await amountInput.fill('1000000');
    await sendButton.click();
    await expect(sendSection.locator('[role="alert"]')).toContainText(/fee|exceeds/i);

    // Valid transfer: send 10 ZKO
    await amountInput.fill('10');
    await expect(sendButton).toBeEnabled();
    await sendButton.click();

    const receipt = sendSection.locator('[role="status"]');
    await expect(receipt).toBeVisible({ timeout: 25_000 });
    await expect(receipt).toContainText(/Confirming Transfer|Transfer Confirmed|Transfer Submitted/);

    const txHref = await receipt.getByRole('link', { name: 'Verify Proof in Explorer' }).getAttribute('href');
    const transferTxId = extractTxIdFromHref(txHref);
    await waitForTxConfirmed(request, transferTxId);

    // Sender balance drops below 999,990 ZKO (999,989.999 ZKO after 0.001 fee) without reload
    await expect(page.locator('[data-testid="wallet-balance-zko"]')).toContainText(/999,989\.99\d*/, {
      timeout: LIVE_BALANCE_TIMEOUT_MS,
    });
    await assertNoHorizontalOverflow(page, '/wallet');

    // Recipient explorer page updates live to 10 ZKO + tx row without reload
    await recipientPage.bringToFront();
    await waitForBalance(
      recipientPage,
      '[data-testid="addr-balance-zko"]',
      '10',
      LIVE_BALANCE_TIMEOUT_MS
    );
    await expect(recipientPage.locator('[data-testid="addr-tx-row"]').first()).toBeVisible({
      timeout: LIVE_BALANCE_TIMEOUT_MS,
    });
    await expect(recipientPage.locator('[data-testid="addr-tx-count"]')).toContainText('1', {
      timeout: LIVE_BALANCE_TIMEOUT_MS,
    });

    await recipientCtx.close();
    recipientErrors.assertClean();
    errors.assertClean();
  });
});
