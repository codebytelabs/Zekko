// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  assertNoHorizontalOverflow,
  attachErrorCollector,
  requireDesktop,
  seedLocalRpcIfNeeded,
} from './fixtures';

test.describe('Playground Hybrid Signer & Attack Lab', () => {
  test('[FE-E-13] sign OK and all tamper/downgrade/swap-key attacks FAIL verification locally in WASM', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/playground', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('WASM Engine Ready')).toBeVisible({ timeout: 25_000 });

    await page.getByRole('button', { name: 'Generate Random Keypair' }).click();
    await page.getByRole('button', { name: 'Sign HybridEnvelope' }).click();

    const signerPanel = page.locator('#panel-signer');
    const status = signerPanel.locator('[role="status"]').first();
    await expect(status).toContainText('VERIFY PASSED', { timeout: 20_000 });

    const attackButtons = [
      'Test Attack: Flip Classical Bit',
      'Test Attack: Flip ML-DSA Bit',
      'Test Attack: Swap PQ Key',
      'Test Attack: Attempt Downgrade',
    ];

    for (const label of attackButtons) {
      await page.getByRole('button', { name: label }).click();
      await expect(status, `Expected VERIFY FAILED for ${label}`).toContainText('VERIFY FAILED', {
        timeout: 20_000,
      });
    }

    // Restore valid envelope returns VERIFY PASSED
    await page.getByRole('button', { name: 'Restore Valid Envelope' }).click();
    await expect(status).toContainText('VERIFY PASSED', { timeout: 20_000 });

    await assertNoHorizontalOverflow(page, '/playground');
    errors.assertClean();
  });
});
