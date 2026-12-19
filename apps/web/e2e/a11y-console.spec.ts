// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  ALL_STATIC_ROUTES,
  assertNoHorizontalOverflow,
  attachErrorCollector,
  requireDesktop,
  runBuiltInA11yAudit,
  seedLocalRpcIfNeeded,
} from './fixtures';

test.describe('Landing, Accessibility & Zero-Error Route Sweep', () => {
  test('[FE-E-01] landing page loads live telemetry ticker with zero errors and no overflow', async ({
    page,
  }, testInfo) => {
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    const res = await page.goto('/', { waitUntil: 'domcontentloaded' });
    expect(res?.status()).toBe(200);

    const ticker = page.locator('section[aria-label="Live Testnet Telemetry"]');
    await expect(ticker).toBeVisible();
    await expect(ticker).toContainText('Live Telemetry (zekko-testnet-1)', { timeout: 20_000 });
    await expect(ticker).not.toContainText('Node Offline');
    await assertNoHorizontalOverflow(page, `/ (${testInfo.project.name})`);

    errors.assertClean();
  });

  test('[FE-E-15] keyboard-only navigation, reduced motion, and built-in WCAG AA structural audit', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.emulateMedia({ reducedMotion: 'reduce' });

    const auditRoutes = ['/', '/wallet', '/faucet', '/swap', '/explorer', '/status'] as const;
    for (const route of auditRoutes) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      const issues = await runBuiltInA11yAudit(page, route);
      expect(
        issues,
        `Accessibility issues on ${route}: ${issues.map((i) => `[${i.severity}] ${i.rule}: ${i.detail}`).join(' | ')}`
      ).toEqual([]);
    }

    // Keyboard-only wallet create + focus traversal into faucet
    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await page.locator('#wallet-create-passphrase').focus();
    await page.keyboard.type('zekko-kbd-pass');
    await page.keyboard.press('Tab');
    await page.keyboard.type('zekko-kbd-pass');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');

    await expect(
      page.getByRole('heading', { name: 'Save Your One-Time Recovery Seed' })
    ).toBeVisible({ timeout: 25_000 });

    // Confirm reduced-motion media query matches
    const prefersReduced = await page.evaluate(
      () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
    expect(prefersReduced).toBe(true);

    errors.assertClean();
  });

  test('[FE-E-16] zero console errors, page errors, failed requests, and horizontal overflow across all routes', async ({
    page,
  }, testInfo) => {
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    for (const route of ALL_STATIC_ROUTES) {
      const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
      expect(response?.status(), `Expected HTTP 200 for ${route}`).toBe(200);
      await expect(page.locator('h1').first(), `Expected visible <h1> on ${route}`).toBeVisible();
      await assertNoHorizontalOverflow(page, `${route} (${testInfo.project.name})`);
    }

    errors.assertClean();
  });
});
