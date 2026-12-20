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

const VALID_E2E_PASS = 'zekko-e2e-passphrase';
const SPACED_E2E_PASS = '  zekko pasted passphrase with spaces  ';

test.describe('Wallet Create, Import, Lock/Unlock & Persistence', () => {
  test('[FE-E-02] create wallet with both hybrid schemes, passphrase validation, and seed backup gate', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#wallet-create-scheme')).toBeVisible();
    await expect(page.locator('main')).toContainText(
      'Testnet only. Do not use a wallet or seed that holds real assets.'
    );

    // 14-code-point passphrase rejected inline (creation floor is 15)
    await page.fill('#wallet-create-passphrase', 'a'.repeat(14));
    await page.fill('#wallet-create-confirm', 'a'.repeat(14));
    await page.getByRole('button', { name: 'Create Hybrid Wallet' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('at least 15 characters');

    // Mismatch passphrase rejected inline
    await page.fill('#wallet-create-passphrase', 'zekko-pass-one-15');
    await page.fill('#wallet-create-confirm', 'zekko-pass-two-15');
    await page.getByRole('button', { name: 'Create Hybrid Wallet' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('do not match');

    // Scheme 1: hybrid-ed25519-mldsa65
    const edWallet = await newWallet(page, {
      scheme: 'hybrid-ed25519-mldsa65',
      passphrase: VALID_E2E_PASS,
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
      passphrase: VALID_E2E_PASS,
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
    await page.fill('#wallet-import-passphrase', VALID_E2E_PASS);
    await page.fill('#wallet-import-confirm', VALID_E2E_PASS);
    await page.getByRole('button', { name: 'Import Seed & Encrypt Vault' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('64-character hex recovery seed');

    // Valid 64-hex seed rejects 14-char passphrase
    await page.fill('#wallet-import-seed', DETERMINISTIC_SEED_HEX);
    await page.fill('#wallet-import-passphrase', 'a'.repeat(14));
    await page.fill('#wallet-import-confirm', 'a'.repeat(14));
    await page.getByRole('button', { name: 'Import Seed & Encrypt Vault' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('at least 15 characters');

    // Valid 64-hex seed imports deterministically with 15+ char passphrase
    await page.fill('#wallet-import-passphrase', VALID_E2E_PASS);
    await page.fill('#wallet-import-confirm', VALID_E2E_PASS);
    await page.getByRole('button', { name: 'Import Seed & Encrypt Vault' }).click();

    const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
    await expect(portfolio).toBeVisible({ timeout: 25_000 });
    const importedAddress = (await portfolio.locator('p').first().textContent())?.trim() ?? '';
    expect(importedAddress).toMatch(ZK_ADDRESS_RE);

    // Lock vault
    await portfolio.getByRole('button', { name: 'Lock' }).click();
    await expect(page.getByText('Encrypted Vault Locked')).toBeVisible();

    // Wrong passphrase error leaves vault intact
    const storedBefore = await page.evaluate(() => window.localStorage.getItem('zekko_web_vault_v1'));
    await page.fill('#wallet-unlock-passphrase', 'wrong-passphrase-15');
    await page.getByRole('button', { name: 'Unlock Web Vault' }).click();
    await expect(page.locator('main [role="alert"]')).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => window.localStorage.getItem('zekko_web_vault_v1'))).toBe(
      storedBefore
    );

    // Correct passphrase unlocks same address
    await page.fill('#wallet-unlock-passphrase', VALID_E2E_PASS);
    await page.getByRole('button', { name: 'Unlock Web Vault' }).click();
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    expect((await portfolio.locator('p').first().textContent())?.trim()).toBe(importedAddress);

    // Reload persists vault (locked state until unlocked again)
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Encrypted Vault Locked')).toBeVisible({ timeout: 15_000 });

    // Unlock again and disconnect
    await page.fill('#wallet-unlock-passphrase', VALID_E2E_PASS);
    await page.getByRole('button', { name: 'Unlock Web Vault' }).click();
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    await portfolio.getByRole('button', { name: 'Disconnect' }).click();
    await expect(portfolio).toBeHidden();

    // Seed 5/5 progress while vault exists (locked), confirm reload preserves it, then delete vault -> resets to 0/5
    await page.evaluate(() => {
      window.localStorage.setItem(
        'zekko_onboarding_v1',
        JSON.stringify({
          dismissed: false,
          completed: ['wallet', 'faucet', 'transfer', 'swap', 'verify'],
        })
      );
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    const tour = page.locator('section[aria-label="5-Step Testnet Tour"]');
    await expect(tour).toContainText('5/5', { timeout: 15_000 });

    await page.getByRole('button', { name: 'Replace or delete stored vault' }).click();
    await page.getByRole('button', { name: 'Delete Stored Vault' }).click();
    await expect(tour).toContainText('0/5');
    expect(
      await page.evaluate(() => {
        const raw = window.localStorage.getItem('zekko_onboarding_v1');
        return raw ? (JSON.parse(raw) as { completed?: string[] }).completed : null;
      })
    ).toEqual([]);

    errors.assertClean();
  });

  test('[FE-E-03b] spaced pasted passphrase preserved verbatim and legacy short backup still imports', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    // Spaced passphrase survives verbatim (leading/trailing spaces NOT trimmed)
    const spacedWallet = await newWallet(page, {
      scheme: 'hybrid-ed25519-mldsa65',
      passphrase: SPACED_E2E_PASS,
    });
    const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
    await portfolio.getByRole('button', { name: 'Lock' }).click();
    await expect(page.getByText('Encrypted Vault Locked')).toBeVisible();

    await page.fill('#wallet-unlock-passphrase', SPACED_E2E_PASS.trim());
    await page.getByRole('button', { name: 'Unlock Web Vault' }).click();
    await expect(page.locator('main [role="alert"]')).toBeVisible({ timeout: 15_000 });

    await page.fill('#wallet-unlock-passphrase', SPACED_E2E_PASS);
    await page.getByRole('button', { name: 'Unlock Web Vault' }).click();
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    expect((await portfolio.locator('p').first().textContent())?.trim()).toBe(spacedWallet.address);

    // Short (<15 char) passphrase is allowed on unlock and backup import (never hits creation floor)
    const savedVaultJson = await page.evaluate(
      () => window.localStorage.getItem('zekko_web_vault_v1') ?? ''
    );
    expect(savedVaultJson).toContain('"schema":1');

    await portfolio.getByRole('button', { name: 'Lock' }).click();
    await expect(page.getByText('Encrypted Vault Locked')).toBeVisible();

    await page.fill('#wallet-unlock-passphrase', 'old-pw');
    await page.getByRole('button', { name: 'Unlock Web Vault' }).click();
    const unlockAlert = page.locator('main [role="alert"]');
    await expect(unlockAlert).toBeVisible({ timeout: 15_000 });
    await expect(unlockAlert).not.toContainText('at least 15 characters');
    expect(await page.evaluate(() => window.localStorage.getItem('zekko_web_vault_v1'))).toBe(
      savedVaultJson
    );

    await page.getByRole('button', { name: 'Restore from encrypted JSON backup' }).click();
    await page.fill('#wallet-backup-json', savedVaultJson);
    await page.fill('#wallet-backup-passphrase', 'old-pw');
    await page.getByRole('button', { name: 'Restore & Unlock Backup' }).click();
    const backupAlert = page.locator('main [role="alert"]');
    await expect(backupAlert).toBeVisible({ timeout: 15_000 });
    await expect(backupAlert).not.toContainText('at least 15 characters');
    expect(await page.evaluate(() => window.localStorage.getItem('zekko_web_vault_v1'))).toBe(
      savedVaultJson
    );

    errors.assertClean();
  });
});
