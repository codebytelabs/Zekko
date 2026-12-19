// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  COOLDOWN_MODE,
  QA_MODE,
  assertNoHorizontalOverflow,
  attachErrorCollector,
  claimFaucet,
  newWallet,
  requireDesktop,
  seedLocalRpcIfNeeded,
} from './fixtures';

test.describe('Faucet Validation & Rate-Limit Scope UX', () => {
  test('[FE-E-07] invalid, empty, wrong-HRP, and mixed-case addresses show inline errors with zero network calls', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    let faucetPostCount = 0;
    page.on('request', (req) => {
      if (req.url().includes('/v1/faucet') && req.method() === 'POST') {
        faucetPostCount += 1;
      }
    });

    await page.goto('/faucet', { waitUntil: 'domcontentloaded' });
    const input = page.locator('#faucet-recipient-address');
    const submitBtn = page.locator('section[aria-labelledby="faucet-request-heading"] button[type="submit"]');
    const status = page.locator('#faucet-address-status');

    // Empty input keeps submit disabled
    await expect(submitBtn).toBeDisabled();

    const invalidCases = [
      { label: 'garbage', value: 'not-an-address' },
      { label: 'wrong HRP', value: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' },
      { label: 'uppercase/mixed case', value: 'ZK1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq' },
      { label: 'truncated zk1', value: 'zk1abc' },
    ];

    for (const tc of invalidCases) {
      await input.fill(tc.value);
      await expect(status, `Expected inline error for ${tc.label}`).toContainText(/Invalid address/i);
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await expect(submitBtn, `Submit must stay disabled for ${tc.label}`).toBeDisabled();
    }

    expect(faucetPostCount, 'Invalid faucet addresses must not trigger POST /v1/faucet').toBe(0);
    await assertNoHorizontalOverflow(page, '/faucet');
    errors.assertClean();
  });

  test('[FE-E-06] 429 rate-limit names scope (address vs IP), shows countdown, persists on reload, and clears for another address', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);

    const errors = attachErrorCollector(page, {
      allow429Urls: [/\/v1\/faucet/],
    });
    await seedLocalRpcIfNeeded(page);

    if (QA_MODE === 'local' && COOLDOWN_MODE === '600') {
      // Real backend cooldown=600 integration run
      const walletA = await newWallet(page);
      const first = await claimFaucet(page, { address: walletA.address });
      expect(first.status).toBe(200);
      expect(first.txId).toBeTruthy();

      // 2nd claim on same address must return 429 scope="address"
      const second = await claimFaucet(page, { address: walletA.address });
      expect(second.status).toBe(429);
      expect(second.scope).toBe('address');
      expect(second.retryAfterSecs ?? 0).toBeGreaterThan(0);

      const cooldownBanner = page.locator('[data-testid="faucet-cooldown"]');
      await expect(cooldownBanner).toBeVisible();
      await expect(cooldownBanner).toContainText(/address/i);
      await expect(cooldownBanner).toContainText(/\d{1,2}:\d{2}|\d+s/);

      // Persists across reload for same address
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.fill('#faucet-recipient-address', walletA.address);
      await expect(cooldownBanner).toBeVisible({ timeout: 10_000 });

      // Switching recipient to a fresh 2nd address clears lock and allows claim
      await page.evaluate(() => window.localStorage.removeItem('zekko_web_vault_v1'));
      const walletB = await newWallet(page);
      await page.goto('/faucet', { waitUntil: 'domcontentloaded' });
      await page.fill('#faucet-recipient-address', walletB.address);
      await expect(cooldownBanner).toBeHidden();
      const submitBtn = page.locator('section[aria-labelledby="faucet-request-heading"] button[type="submit"]');
      await expect(submitBtn).toBeEnabled();
      const third = await claimFaucet(page, { address: walletB.address });
      expect(third.status).toBe(200);
    } else {
      // Deterministic mocked 429 contract test (works in cooldown=0 and live without burning IP quota)
      const walletA = await newWallet(page);
      await page.evaluate(() => window.localStorage.removeItem('zekko_web_vault_v1'));
      const walletB = await newWallet(page);

      let nextScope: 'address' | 'ip' = 'address';
      await page.route('**/v1/faucet', async (route) => {
        if (route.request().method() !== 'POST') {
          await route.continue();
          return;
        }
        await route.fulfill({
          status: 429,
          contentType: 'application/json',
          headers: { 'retry-after': '420' },
          body: JSON.stringify({
            error: nextScope === 'address' ? 'address cooldown active' : 'ip hourly quota exceeded',
            retry_after_secs: 420,
            scope: nextScope,
          }),
        });
      });

      await page.goto('/faucet', { waitUntil: 'domcontentloaded' });
      await page.fill('#faucet-recipient-address', walletA.address);
      await page.getByRole('button', { name: 'Request 100 tZKO + 500 tUSDC' }).click();

      const cooldownBanner = page.locator('[data-testid="faucet-cooldown"]');
      await expect(cooldownBanner).toBeVisible({ timeout: 10_000 });
      await expect(cooldownBanner).toContainText(/address/i);
      await expect(cooldownBanner).toContainText(/6:5\d|7:00/);
      await expect(page.getByText(/unable to reach/i)).toHaveCount(0);

      // Reload persists cooldown for walletA
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.fill('#faucet-recipient-address', walletA.address);
      await expect(cooldownBanner).toBeVisible({ timeout: 10_000 });

      // Different address clears address-scoped lock
      await page.fill('#faucet-recipient-address', walletB.address);
      await expect(cooldownBanner).toBeHidden();

      // IP-scoped 429 names IP/network clearly
      nextScope = 'ip';
      await page.getByRole('button', { name: 'Request 100 tZKO + 500 tUSDC' }).click();
      await expect(cooldownBanner).toBeVisible({ timeout: 10_000 });
      await expect(cooldownBanner).toContainText(/network|ip/i);
      await expect(page.getByText(/unable to reach/i)).toHaveCount(0);
    }

    errors.assertClean();
  });
});
