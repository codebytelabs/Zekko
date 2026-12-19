// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  ZK_ADDRESS_RE,
  assertNoHorizontalOverflow,
  attachErrorCollector,
  newWallet,
  requireDesktop,
  seedLocalRpcIfNeeded,
} from './fixtures';

const DETERMINISTIC_SEED_HEX =
  '1111111111111111111111111111111111111111111111111111111111111111';

test.describe('Wallet Create, Import, Lock/Unlock & Persistence', () => {
  test('[FE-E-02] create wallet with both hybrid schemes, passphrase validation, and seed backup gate', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#wallet-create-scheme')).toBeVisible();

    // Short passphrase rejected inline
    await page.fill('#wallet-create-passphrase', '123');
    await page.fill('#wallet-create-confirm', '123');
    await page.getByRole('button', { name: 'Create Hybrid Wallet' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('at least 6 characters');

    // Mismatch passphrase rejected inline
    await page.fill('#wallet-create-passphrase', 'zekko-pass-one');
    await page.fill('#wallet-create-confirm', 'zekko-pass-two');
    await page.getByRole('button', { name: 'Create Hybrid Wallet' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('do not match');

    // Scheme 1: hybrid-ed25519-mldsa65
    const edWallet = await newWallet(page, {
      scheme: 'hybrid-ed25519-mldsa65',
      passphrase: 'zekko-e2e-pass',
      captureSeed: true,
    });
    expect(edWallet.address).toMatch(ZK_ADDRESS_RE);
    expect(edWallet.seedHex).toMatch(/^[0-9a-f]{64}$/);
    await assertNoHorizontalOverflow(page, '/wallet (ed25519)');

    // Disconnect and wipe stored vault so we can test scheme 2 cleanly
    await page.evaluate(() => window.localStorage.clear());

    // Scheme 2: hybrid-secp256k1-mldsa65 (should expose EVM 0x binding)
    const secpWallet = await newWallet(page, {
      scheme: 'hybrid-secp256k1-mldsa65',
      passphrase: 'zekko-e2e-pass',
    });
    expect(secpWallet.address).toMatch(ZK_ADDRESS_RE);
    expect(secpWallet.ethAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
    await assertNoHorizontalOverflow(page, '/wallet (secp256k1)');

    errors.assertClean();
  });

  test('[FE-E-03] import seed validation, lock/unlock, wrong passphrase, reload persistence, and disconnect', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Import 64-Hex Seed' }).click();

    // Invalid seed hex rejected
    await page.fill('#wallet-import-seed', 'deadbeef');
    await page.fill('#wallet-import-passphrase', 'zekko-e2e-pass');
    await page.fill('#wallet-import-confirm', 'zekko-e2e-pass');
    await page.getByRole('button', { name: 'Import Seed & Encrypt Vault' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('64-character hex recovery seed');

    // Valid 64-hex seed imports deterministically
    await page.fill('#wallet-import-seed', DETERMINISTIC_SEED_HEX);
    await page.getByRole('button', { name: 'Import Seed & Encrypt Vault' }).click();

    const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
    await expect(portfolio).toBeVisible({ timeout: 25_000 });
    const importedAddress = (await portfolio.locator('p').first().textContent())?.trim() ?? '';
    expect(importedAddress).toMatch(ZK_ADDRESS_RE);

    // Lock vault
    await portfolio.getByRole('button', { name: 'Lock' }).click();
    await expect(page.getByText('Encrypted Vault Locked')).toBeVisible();

    // Wrong passphrase error
    await page.fill('#wallet-unlock-passphrase', 'wrong-passphrase');
    await page.getByRole('button', { name: 'Unlock Web Vault' }).click();
    await expect(page.locator('main [role="alert"]')).toBeVisible({ timeout: 15_000 });

    // Correct passphrase unlocks same address
    await page.fill('#wallet-unlock-passphrase', 'zekko-e2e-pass');
    await page.getByRole('button', { name: 'Unlock Web Vault' }).click();
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    expect((await portfolio.locator('p').first().textContent())?.trim()).toBe(importedAddress);

    // Reload persists vault (locked state until unlocked again)
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Encrypted Vault Locked')).toBeVisible({ timeout: 15_000 });

    // Unlock again and disconnect
    await page.fill('#wallet-unlock-passphrase', 'zekko-e2e-pass');
    await page.getByRole('button', { name: 'Unlock Web Vault' }).click();
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    await portfolio.getByRole('button', { name: 'Disconnect' }).click();
    await expect(portfolio).toBeHidden();

    errors.assertClean();
  });
});
