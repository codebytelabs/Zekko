// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  LIVE_FAUCET_PASSES,
  QA_MODE,
  RPC_URL,
  allowSkip,
  assertNoHorizontalOverflow,
  attachErrorCollector,
  claimFaucet,
  newWallet,
  requireDesktop,
  seedLocalRpcIfNeeded,
  waitForTxConfirmed,
} from './fixtures';

interface TxsPageDto {
  txs: Array<{ tx_id: string; envelope: { pq_sig: number[] } }>;
}

test.describe('Explorer Search, Blocks, Tx Proof Re-Verify & Tamper Detection', () => {
  test('[FE-E-10] search bar validation, block prev/next, tx Re-Verify PASS/FAIL on tamper, and unknown tx 404', async ({
    page,
    request,
  }, testInfo) => {
    requireDesktop(testInfo);

    const unknownTxId = 'f'.repeat(64);
    const errors = attachErrorCollector(page, {
      allow404Urls: [new RegExp(`/v1/tx/${unknownTxId}`)],
    });
    await seedLocalRpcIfNeeded(page);

    // Ensure at least one confirmed tx exists (reuse existing if live or local already seeded)
    let sampleTxId: string | null = null;
    const txsRes = await request.get(`${RPC_URL}/v1/txs?limit=5`);
    if (txsRes.ok()) {
      const body = (await txsRes.json()) as TxsPageDto;
      sampleTxId = body.txs[0]?.tx_id ?? null;
    }

    if (!sampleTxId) {
      if (QA_MODE === 'live' && LIVE_FAUCET_PASSES <= 0) {
        allowSkip(testInfo, 'No existing tx on live chain and LIVE_FAUCET_PASSES=0.');
      }
      const w = await newWallet(page);
      const claim = await claimFaucet(page, { address: w.address });
      expect(claim.status).toBe(200);
      if (!claim.txId) throw new Error('Expected faucet tx_id to inspect in explorer.');
      await waitForTxConfirmed(request, claim.txId);
      sampleTxId = claim.txId;
    }

    // 1. Search bar: invalid input shows inline error and stays on /explorer
    await page.goto('/explorer', { waitUntil: 'domcontentloaded' });
    const searchInput = page.locator('[data-testid="explorer-search-input"]');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('not-a-valid-query');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page).toHaveURL(/\/explorer$/);
    await expect(page.locator('#explorer-search-error')).toBeVisible();

    // 2. Search by block height 0 -> /explorer/block/0, navigate Next -> #1, Prev -> #0
    await searchInput.fill('0');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page).toHaveURL(/\/explorer\/block\/0$/);
    await expect(page.getByRole('heading', { name: 'Block #0' })).toBeVisible();
    await assertNoHorizontalOverflow(page, '/explorer/block/0');

    const nextLink = page.locator('nav[aria-label="Block navigation"]').getByRole('link', { name: 'Next' });
    if (await nextLink.isVisible()) {
      await nextLink.click();
      await expect(page).toHaveURL(/\/explorer\/block\/1$/);
      await page.locator('nav[aria-label="Block navigation"]').getByRole('link', { name: 'Prev' }).click();
      await expect(page).toHaveURL(/\/explorer\/block\/0$/);
    }

    // 3. Search by tx id with 0x prefix -> /explorer/tx/<txid> -> Re-Verify PASS
    await page.goto('/explorer', { waitUntil: 'domcontentloaded' });
    await searchInput.fill(`0x${sampleTxId}`);
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page).toHaveURL(new RegExp(`/explorer/tx/${sampleTxId}$`));
    await expect(page.locator('[data-testid="tx-status"]')).toContainText(/confirmed/i, { timeout: 15_000 });

    const reverifyBtn = page.getByRole('button', {
      name: 'Re-Verify Signature Locally in Browser WASM',
    });
    await reverifyBtn.click();
    const verifyStatus = page.locator('section[aria-labelledby="proof-inspector-heading"] [role="status"]');
    await expect(verifyStatus).toContainText('VERIFY PASSED', { timeout: 25_000 });
    await assertNoHorizontalOverflow(page, `/explorer/tx/${sampleTxId}`);

    // 4. Tampered envelope MUST FAIL local WASM verification
    await page.route(`**/v1/tx/${sampleTxId}`, async (route) => {
      const upstream = await route.fetch();
      const json = (await upstream.json()) as { envelope: { pq_sig: number[] } };
      if (json.envelope.pq_sig.length > 0 && json.envelope.pq_sig[0] !== undefined) {
        json.envelope.pq_sig[0] = json.envelope.pq_sig[0] ^ 0x01;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(json),
      });
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await reverifyBtn.click();
    await expect(verifyStatus).toContainText('VERIFY FAILED', { timeout: 25_000 });
    await page.unroute(`**/v1/tx/${sampleTxId}`);

    // 5. Unknown tx shows friendly not-found/error state without crashing
    await page.goto(`/explorer/tx/${unknownTxId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main')).toContainText(/not found|unable to load|404/i, {
      timeout: 20_000,
    });

    errors.assertClean();
  });
});
