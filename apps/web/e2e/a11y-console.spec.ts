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
    await expect(ticker).toContainText('Live Telemetry (zekko-testnet-2)', { timeout: 20_000 });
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

    // Keyboard-only wallet create + focus traversal
    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await page.locator('#wallet-create-passphrase').focus();
    await page.keyboard.type('zekko-kbd-passphrase');
    await page.keyboard.press('Tab');
    await page.keyboard.type('zekko-kbd-passphrase');
    await page.keyboard.press('Tab'); // Advanced account options toggle
    await page.keyboard.press('Tab'); // Continue button
    await page.keyboard.press('Enter');

    await expect(
      page.getByRole('heading', { name: 'Save Your 24 Recovery Words' })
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

  test('[FE-E-15b] light and dark theme logos match background and respect 140px lockup minimum with no overflow', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    const viewports = [
      { width: 375, height: 812 },
      { width: 1280, height: 800 },
    ] as const;

    for (const theme of ['dark', 'light'] as const) {
      const expectedLockup =
        theme === 'light' ? '/zekko-lockup-light.svg' : '/zekko-lockup-dark.svg';
      const forbiddenLockup =
        theme === 'light' ? '/zekko-lockup-dark.svg' : '/zekko-lockup-light.svg';

      for (const vp of viewports) {
        await page.setViewportSize(vp);
        await page.addInitScript((savedTheme: string) => {
          try {
            window.localStorage.setItem('zekko_theme_v1', savedTheme);
          } catch {
            // ignore
          }
        }, theme);

        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await page.reload({ waitUntil: 'domcontentloaded' });

        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.getByRole('button', { name: 'Toggle color theme' })).toBeVisible();
        await assertNoHorizontalOverflow(page, `/ (${theme} ${vp.width}px)`);

        const logos = await page.evaluate(() => {
          const selectors = ['header a[href="/"] img', 'footer a[href="/"] img'] as const;
          return selectors.map((sel) => {
            const imgs = Array.from(document.querySelectorAll<HTMLImageElement>(sel));
            const visible = imgs.filter((el) => {
              const style = window.getComputedStyle(el);
              const rect = el.getBoundingClientRect();
              return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0;
            });
            return {
              sel,
              visible: visible.map((el) => ({
                src: el.getAttribute('src') ?? '',
                width: el.getBoundingClientRect().width,
              })),
            };
          });
        });

        for (const group of logos) {
          expect(
            group.visible.length,
            `Expected 1 visible logo for ${group.sel} in ${theme} at ${vp.width}px`
          ).toBeGreaterThanOrEqual(1);
          for (const img of group.visible) {
            expect(
              img.src,
              `Wrong theme lockup for ${group.sel} in ${theme} at ${vp.width}px`
            ).not.toContain(forbiddenLockup);
            if (img.src.includes('zekko-lockup')) {
              expect(img.src).toContain(expectedLockup);
              expect(
                img.width,
                `Lockup below 140 CSS px for ${group.sel} in ${theme} at ${vp.width}px`
              ).toBeGreaterThanOrEqual(140);
            } else {
              expect(img.src).toContain('/zekko-mark.svg');
            }
          }
        }
      }
    }

    const themeBtn = page.getByRole('button', { name: 'Toggle color theme' });
    await themeBtn.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(themeBtn).toBeVisible();
    await themeBtn.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(themeBtn).toBeVisible();

    errors.assertClean();
  });
});
