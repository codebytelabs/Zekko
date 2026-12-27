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

test.describe('Wallet Create, Restore, Recovery Words & Persistence', () => {
  test('[FE-E-02] create wallet 4-step flow, 12-char password validation, clean copy, and Technical Details', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#wallet-create-passphrase')).toBeVisible();
    await expect(page.locator('main')).toContainText(
      'Testnet only. Do not use a wallet or seed that holds real assets.'
    );
    await expect(page.locator('main')).toContainText('Zekko Wallet (this browser)');
    await expect(page.locator('main')).toContainText('Wallet Password');

    // Jargon must not appear in default views
    const initialText = (await page.locator('main').textContent()) ?? '';
    expect(initialText).not.toMatch(/EVM-Compatible|EVM Key Binding|Cat 3|Cat 5/i);

    // 11-code-point password rejected inline (creation floor is 12)
    await page.fill('#wallet-create-passphrase', 'a'.repeat(11));
    await page.fill('#wallet-create-confirm', 'a'.repeat(11));
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('at least 12 characters');

    // Mismatch password rejected inline
    await page.fill('#wallet-create-passphrase', 'zekko-pass-one-12');
    await page.fill('#wallet-create-confirm', 'zekko-pass-two-12');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('do not match');

    // Standard account (default)
    const edWallet = await newWallet(page, {
      scheme: 'hybrid-ed25519-mldsa65',
      passphrase: VALID_E2E_PASS,
      label: 'Primary Wallet',
    });
    expect(edWallet.address).toMatch(ZK_ADDRESS_RE);
    expect(edWallet.mnemonic?.split(' ')).toHaveLength(24);
    const dashText = (await page.locator('section[aria-label="Wallet portfolio summary"]').textContent()) ?? '';
    expect(dashText).toContain('Primary Wallet');
    expect(dashText).not.toMatch(/EVM-Compatible|EVM Key Binding|Cat 3|Cat 5/i);
    await assertNoHorizontalOverflow(page, '/wallet (standard)');

    // Clear stored vault and test Advanced Ethereum-style key option (companion 0x only in Technical Details)
    await page.evaluate(() => window.localStorage.clear());

    const secpWallet = await newWallet(page, {
      scheme: 'hybrid-secp256k1-mldsa65',
      passphrase: VALID_E2E_PASS,
    });
    expect(secpWallet.address).toMatch(ZK_ADDRESS_RE);
    expect(secpWallet.ethAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
    const secpDefaultText =
      (await page.locator('section[aria-label="Wallet portfolio summary"]').textContent()) ?? '';
    expect(secpDefaultText).not.toContain(secpWallet.ethAddress ?? 'NOMATCH');
    expect(secpDefaultText).not.toMatch(/EVM-Compatible|EVM Key Binding|Cat 3|Cat 5/i);
    await assertNoHorizontalOverflow(page, '/wallet (secp256k1)');

    errors.assertClean();
  });

  test('[FE-E-02b] wrong confirm word on Step 3 blocks wallet activation', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await page.fill('#wallet-create-passphrase', VALID_E2E_PASS);
    await page.fill('#wallet-create-confirm', VALID_E2E_PASS);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();

    await expect(
      page.getByRole('heading', { name: 'Save Your 24 Recovery Words' })
    ).toBeVisible({ timeout: 25_000 });

    const wroteDownBtn = page.getByRole('button', { name: /I wrote them down/ });
    await expect(wroteDownBtn).toBeDisabled();
    await expect(wroteDownBtn).toBeEnabled({ timeout: 8_000 });
    await wroteDownBtn.click();

    await expect(
      page.getByRole('heading', { name: 'Confirm 3 Recovery Words' })
    ).toBeVisible();

    await page.locator('[data-testid="confirm-word-input-0"]').fill('wrongword');
    await page.locator('[data-testid="confirm-word-input-1"]').fill('wrongword');
    await page.locator('[data-testid="confirm-word-input-2"]').fill('wrongword');
    await page.getByRole('button', { name: 'Confirm & Activate Wallet' }).click();

    await expect(page.locator('main [role="alert"]')).toContainText('do not match');
    const storedVault = await page.evaluate(() =>
      window.localStorage.getItem('zekko_web_vault_v1')
    );
    expect(storedVault).toBeNull();

    errors.assertClean();
  });

  test('[FE-E-02c] restore from 24 words on a fresh browser context produces the exact same address', async ({
    page,
    browser,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    const created = await newWallet(page, {
      passphrase: VALID_E2E_PASS,
      captureSeed: true,
    });
    expect(created.mnemonic).toBeTruthy();

    const freshContext = await browser.newContext();
    const freshPage = await freshContext.newPage();
    const freshErrors = attachErrorCollector(freshPage);
    await seedLocalRpcIfNeeded(freshPage);

    await freshPage.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await freshPage.getByRole('button', { name: 'Restore Wallet' }).click();
    await freshPage.fill('#wallet-restore-phrase', created.mnemonic ?? '');

    // Live derived address preview appears before confirming
    const preview = freshPage.locator('[data-testid="wallet-restore-preview"]');
    await expect(preview).toBeVisible({ timeout: 15_000 });
    await expect(preview).toContainText(created.address.slice(0, 14));
    await expect(preview).toContainText('Not your address? Try another account type');

    await freshPage.fill('#wallet-restore-passphrase', 'restored-password-12');
    await freshPage.fill('#wallet-restore-confirm', 'restored-password-12');
    await freshPage.getByRole('button', { name: 'Restore Wallet', exact: true }).last().click();

    const portfolio = freshPage.locator('section[aria-label="Wallet portfolio summary"]');
    await expect(portfolio).toBeVisible({ timeout: 25_000 });
    expect((await portfolio.locator('p').first().textContent())?.trim()).toBe(created.address);

    await freshContext.close();
    freshErrors.assertClean();
    errors.assertClean();
  });

  test('[FE-E-02d] Show recovery words in Wallet Drawer requires re-entering Wallet Password and clears on close', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    const created = await newWallet(page, {
      passphrase: VALID_E2E_PASS,
      captureSeed: true,
    });
    const expectedWords = (created.mnemonic ?? '').split(' ');
    expect(expectedWords).toHaveLength(24);

    await page.getByRole('button', { name: /zk1/ }).first().click();
    const drawer = page.locator('aside[role="dialog"]');
    await expect(drawer).toBeVisible();

    await drawer.getByRole('button', { name: 'Show recovery words' }).click();
    await drawer.locator('#drawer-reveal-password').fill('wrong-password-12');
    await drawer.getByRole('button', { name: 'Show words' }).click();
    await expect(drawer.locator('[role="alert"]')).toBeVisible({ timeout: 15_000 });

    await drawer.locator('#drawer-reveal-password').fill(VALID_E2E_PASS);
    await drawer.getByRole('button', { name: 'Show words' }).click();

    const revealedWordEls = drawer.locator('[data-testid="drawer-revealed-words-grid"] [data-word-value]');
    await expect(revealedWordEls).toHaveCount(24, { timeout: 15_000 });
    const revealedWords: string[] = [];
    for (let i = 0; i < 24; i++) {
      revealedWords.push((await revealedWordEls.nth(i).getAttribute('data-word-value')) ?? '');
    }
    expect(revealedWords).toEqual(expectedWords);

    // Closing drawer clears revealed words
    await drawer.getByRole('button', { name: 'Close wallet drawer' }).click();
    await expect(drawer).toBeHidden();
    await page.getByRole('button', { name: /zk1/ }).first().click();
    await expect(drawer.locator('[data-testid="drawer-revealed-words-grid"]')).toHaveCount(0);

    errors.assertClean();
  });

  test('[FE-E-03] legacy 64-hex seed import, lock/unlock, wrong password, reload persistence, and remove wallet', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Restore Wallet' }).click();
    await page.getByRole('tab', { name: 'Legacy 64-hex seed' }).click();

    // Invalid seed hex rejected
    await page.fill('#wallet-import-seed', 'deadbeef');
    await page.fill('#wallet-import-passphrase', VALID_E2E_PASS);
    await page.fill('#wallet-import-confirm', VALID_E2E_PASS);
    await page.getByRole('button', { name: 'Restore from Legacy Seed' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('64-character hex recovery seed');

    // Valid 64-hex seed rejects 11-char password
    await page.fill('#wallet-import-seed', DETERMINISTIC_SEED_HEX);
    await page.fill('#wallet-import-passphrase', 'a'.repeat(11));
    await page.fill('#wallet-import-confirm', 'a'.repeat(11));
    await page.getByRole('button', { name: 'Restore from Legacy Seed' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText('at least 12 characters');

    // Valid 64-hex seed imports deterministically with 12+ char password
    await page.fill('#wallet-import-passphrase', VALID_E2E_PASS);
    await page.fill('#wallet-import-confirm', VALID_E2E_PASS);
    await page.getByRole('button', { name: 'Restore from Legacy Seed' }).click();

    const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
    await expect(portfolio).toBeVisible({ timeout: 25_000 });
    const importedAddress = (await portfolio.locator('p').first().textContent())?.trim() ?? '';
    expect(importedAddress).toMatch(ZK_ADDRESS_RE);

    // Lock wallet
    await portfolio.getByRole('button', { name: 'Lock' }).click();
    await expect(page.getByText('Wallet Locked')).toBeVisible();

    // Wrong password leaves stored vault intact
    const storedBefore = await page.evaluate(() => window.localStorage.getItem('zekko_web_vault_v1'));
    await page.fill('#wallet-unlock-passphrase', 'wrong-password-12');
    await page.getByRole('button', { name: 'Unlock Wallet' }).click();
    await expect(page.locator('main [role="alert"]')).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => window.localStorage.getItem('zekko_web_vault_v1'))).toBe(
      storedBefore
    );

    // Correct password unlocks same address
    await page.fill('#wallet-unlock-passphrase', VALID_E2E_PASS);
    await page.getByRole('button', { name: 'Unlock Wallet' }).click();
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    expect((await portfolio.locator('p').first().textContent())?.trim()).toBe(importedAddress);

    // Reload persists wallet (locked state until unlocked again)
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Wallet Locked')).toBeVisible({ timeout: 15_000 });

    // Unlock again and disconnect
    await page.fill('#wallet-unlock-passphrase', VALID_E2E_PASS);
    await page.getByRole('button', { name: 'Unlock Wallet' }).click();
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    await portfolio.getByRole('button', { name: 'Disconnect' }).click();
    await expect(portfolio).toBeHidden();

    // Seed 5/5 progress while wallet exists (locked), confirm reload preserves it, then remove wallet -> resets to 0/5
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

    await page.getByRole('button', { name: 'Remove wallet from this browser' }).click();
    await page.getByRole('button', { name: 'Remove Wallet' }).click();
    await expect(tour).toContainText('0/5');
    expect(
      await page.evaluate(() => {
        const raw = window.localStorage.getItem('zekko_onboarding_v1');
        return raw ? (JSON.parse(raw) as { completed?: string[] }).completed : null;
      })
    ).toEqual([]);

    errors.assertClean();
  });

  test('[FE-E-03b] spaced pasted password preserved verbatim and legacy short backup still imports', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    const spacedWallet = await newWallet(page, {
      scheme: 'hybrid-ed25519-mldsa65',
      passphrase: SPACED_E2E_PASS,
    });
    const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
    await portfolio.getByRole('button', { name: 'Lock' }).click();
    await expect(page.getByText('Wallet Locked')).toBeVisible();

    await page.fill('#wallet-unlock-passphrase', SPACED_E2E_PASS.trim());
    await page.getByRole('button', { name: 'Unlock Wallet' }).click();
    await expect(page.locator('main [role="alert"]')).toBeVisible({ timeout: 15_000 });

    await page.fill('#wallet-unlock-passphrase', SPACED_E2E_PASS);
    await page.getByRole('button', { name: 'Unlock Wallet' }).click();
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    expect((await portfolio.locator('p').first().textContent())?.trim()).toBe(spacedWallet.address);

    const savedVaultJson = await page.evaluate(
      () => window.localStorage.getItem('zekko_web_vault_v1') ?? ''
    );
    expect(savedVaultJson).toContain('"schema":1');

    await portfolio.getByRole('button', { name: 'Lock' }).click();
    await expect(page.getByText('Wallet Locked')).toBeVisible();

    await page.fill('#wallet-unlock-passphrase', 'old-pw');
    await page.getByRole('button', { name: 'Unlock Wallet' }).click();
    const unlockAlert = page.locator('main [role="alert"]');
    await expect(unlockAlert).toBeVisible({ timeout: 15_000 });
    await expect(unlockAlert).not.toContainText('at least 12 characters');
    expect(await page.evaluate(() => window.localStorage.getItem('zekko_web_vault_v1'))).toBe(
      savedVaultJson
    );

    await page.getByRole('button', { name: 'Restore from encrypted backup' }).click();
    await page.fill('#wallet-backup-json', savedVaultJson);
    await page.fill('#wallet-backup-passphrase', 'old-pw');
    await page.getByRole('button', { name: 'Restore from Backup' }).click();
    const backupAlert = page.locator('main [role="alert"]');
    await expect(backupAlert).toBeVisible({ timeout: 15_000 });
    await expect(backupAlert).not.toContainText('at least 12 characters');
    expect(await page.evaluate(() => window.localStorage.getItem('zekko_web_vault_v1'))).toBe(
      savedVaultJson
    );

    errors.assertClean();
  });
});
