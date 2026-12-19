// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const RPC_URL = (
  process.env['ZEKKO_E2E_RPC_URL'] ??
  process.env['NEXT_PUBLIC_ZEKKO_RPC_URL'] ??
  'http://127.0.0.1:26657'
).replace(/\/+$/, '');

const BASE_URL = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://127.0.0.1:3000';
const SHOULD_SEED_RPC =
  Boolean(process.env['ZEKKO_E2E_RPC_URL']) ||
  BASE_URL.startsWith('http://127.0.0.1') ||
  BASE_URL.startsWith('http://localhost');

const STATIC_CHECK_ROUTES = [
  '/',
  '/wallet',
  '/faucet',
  '/swap',
  '/explorer',
  '/playground',
  '/docs',
  '/docs/testnet-rpc',
  '/contribute',
  '/status',
] as const;

interface ErrorCollector {
  consoleErrors: string[];
  pageErrors: string[];
  assertClean: () => void;
}

function attachErrorCollector(page: Page): ErrorCollector {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  return {
    consoleErrors,
    pageErrors,
    assertClean: () => {
      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(pageErrors, `Unexpected page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    },
  };
}

async function seedLocalRpcIfNeeded(page: Page): Promise<void> {
  if (!SHOULD_SEED_RPC) return;
  await page.addInitScript((rpcUrl: string) => {
    try {
      window.localStorage.setItem('zekko_active_rpc_url_v1', rpcUrl);
    } catch {
      // Restricted browser context
    }
  }, RPC_URL);
}

async function assertNoHorizontalOverflow(page: Page, routeLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${routeLabel}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

interface RpcTxPayload {
  tx_id: string;
  status: string;
  from: string;
  to: string;
  block_height: number | null;
}

async function waitForTxConfirmed(
  request: APIRequestContext,
  txId: string
): Promise<RpcTxPayload> {
  let latest: RpcTxPayload | null = null;
  await expect
    .poll(
      async () => {
        const res = await request.get(`${RPC_URL}/v1/tx/${encodeURIComponent(txId)}`);
        if (!res.ok()) {
          return 'missing';
        }
        const body = (await res.json()) as RpcTxPayload;
        latest = body;
        return body.status;
      },
      {
        message: `Transaction ${txId} did not confirm on ${RPC_URL}`,
        timeout: 25_000,
        intervals: [500, 1_000, 1_500],
      }
    )
    .toBe('confirmed');

  if (!latest) {
    throw new Error(`Confirmed transaction payload missing for ${txId}`);
  }
  return latest;
}

function extractTxIdFromHref(href: string | null): string {
  if (!href) {
    throw new Error('Expected explorer tx link href, received null.');
  }
  const match = /\/explorer\/tx\/([^/?#]+)/.exec(href);
  const raw = match?.[1];
  if (!raw) {
    throw new Error(`Could not extract txid from href "${href}".`);
  }
  return decodeURIComponent(raw);
}

test.describe('Zekko PQ Public Testnet E2E Journey', () => {
  test('full desktop user journey: wallet -> faucet -> transfer -> swap -> WASM verify -> attack lab', async ({
    page,
    request,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Stateful mutation journey runs once on desktop.');
    test.setTimeout(120_000);

    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    // 1. Landing page loads HTTP 200 with live testnet telemetry ticker
    const homeResponse = await page.goto('/', { waitUntil: 'domcontentloaded' });
    expect(homeResponse?.status()).toBe(200);
    const ticker = page.locator('section[aria-label="Live Testnet Telemetry"]');
    await expect(ticker).toBeVisible();
    await expect(ticker).toContainText('Live Telemetry (zekko-testnet-1)');
    await expect(ticker).not.toContainText('Node Offline');
    await assertNoHorizontalOverflow(page, '/');

    // 2. /wallet creates new encrypted HybridEd25519MlDsa65 wallet (zk1...), backs up seed, sees portfolio
    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#wallet-create-scheme')).toHaveValue('hybrid-ed25519-mldsa65');
    await page.fill('#wallet-create-passphrase', 'zekko-e2e-pass');
    await page.fill('#wallet-create-confirm', 'zekko-e2e-pass');
    await page.getByRole('button', { name: 'Create Hybrid Wallet' }).click();

    await expect(page.getByRole('heading', { name: 'Save Your One-Time Recovery Seed' })).toBeVisible();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Continue to Wallet Dashboard' }).click();

    const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
    await expect(portfolio).toBeVisible();
    const walletAddressText = (await portfolio.locator('p').first().textContent())?.trim() ?? '';
    expect(walletAddressText).toMatch(/^zk1[0-9a-z]+$/);
    await assertNoHorizontalOverflow(page, '/wallet');

    // 3. /faucet dispenses 100 tZKO + 500 tUSDC via in-app link (keeps vault unlocked in memory)
    await portfolio.getByRole('link', { name: 'Claim Faucet' }).click();
    await expect(page).toHaveURL(/\/faucet$/);
    await page.getByRole('button', { name: 'Use Connected Wallet' }).click();
    await expect(page.locator('#faucet-recipient-address')).toHaveValue(walletAddressText);
    await page.getByRole('button', { name: 'Request 100 tZKO + 500 tUSDC' }).click();

    const faucetConfirmation = page.locator('section[aria-label="Faucet confirmation"]');
    await expect(faucetConfirmation).toBeVisible({ timeout: 25_000 });
    await expect(faucetConfirmation).toContainText('Testnet Funds Dispensed');
    await expect(faucetConfirmation).toContainText('100 tZKO');
    await expect(faucetConfirmation).toContainText('500 tUSDC');

    const faucetExplorerLink = faucetConfirmation.getByRole('link', {
      name: 'View Proof in Explorer',
    });
    const faucetTxId = extractTxIdFromHref(await faucetExplorerLink.getAttribute('href'));
    const confirmedFaucetTx = await waitForTxConfirmed(request, faucetTxId);
    expect(confirmedFaucetTx.from).toMatch(/^zk1[0-9a-z]+$/);
    await assertNoHorizontalOverflow(page, '/faucet');

    // 4. /wallet sends 10 tZKO locally signed in WASM, confirms inclusion
    await page.getByRole('link', { name: 'Open Web Wallet' }).click();
    await expect(page).toHaveURL(/\/wallet$/);
    await expect(portfolio).toBeVisible();
    await expect(portfolio).toContainText(/100(?:\.0+)?\s*tZKO/, { timeout: 20_000 });

    await page.fill('#wallet-send-recipient', confirmedFaucetTx.from);
    await page.fill('#wallet-send-amount', '10');
    const sendButton = page.getByRole('button', { name: 'Sign & Send tZKO' });
    await expect(sendButton).toBeEnabled();
    await sendButton.click();

    const sendSection = page.locator('section[aria-labelledby="wallet-send-heading"]');
    const transferReceipt = sendSection.locator('[role="status"]');
    const transferError = sendSection.locator('[role="alert"]');
    await expect(transferReceipt.or(transferError).first()).toBeVisible({ timeout: 25_000 });
    if (await transferError.isVisible()) {
      throw new Error(`Wallet transfer failed with alert: ${await transferError.textContent()}`);
    }
    await expect(transferReceipt).toContainText('Transfer Submitted');

    const transferExplorerLink = transferReceipt.getByRole('link', {
      name: 'Verify Proof in Explorer',
    });
    const transferTxId = extractTxIdFromHref(await transferExplorerLink.getAttribute('href'));
    await waitForTxConfirmed(request, transferTxId);

    // 5. /swap executes 20 tZKO -> tUSDC swap locally signed in WASM
    await portfolio.getByRole('link', { name: 'Swap on AMM' }).click();
    await expect(page).toHaveURL(/\/swap$/);
    await page.getByRole('button', { name: 'Sell tZKO' }).click();
    await page.fill('#swap-amount-in', '20');

    const swapButton = page.getByRole('button', { name: 'Sign & Swap (FIPS 204)' });
    await expect(swapButton).toBeEnabled({ timeout: 20_000 });
    await swapButton.click();

    const swapReceipt = page.locator('section[aria-labelledby="swap-card-heading"] [role="status"]', {
      hasText: 'Swap Submitted & Signed Locally',
    });
    await expect(swapReceipt).toBeVisible({ timeout: 25_000 });

    const swapExplorerLink = swapReceipt.getByRole('link', {
      name: 'Inspect Proof in Explorer',
    });
    const swapTxId = extractTxIdFromHref(await swapExplorerLink.getAttribute('href'));
    await waitForTxConfirmed(request, swapTxId);
    await assertNoHorizontalOverflow(page, '/swap');

    // 6. /explorer/tx/[txid] re-verifies signature locally in browser WASM
    const explorerRes = await page.goto(`/explorer/tx/${encodeURIComponent(faucetTxId)}`, {
      waitUntil: 'domcontentloaded',
    });
    expect(explorerRes?.status()).toBe(200);
    const reverifyButton = page.getByRole('button', {
      name: 'Re-Verify Signature Locally in Browser WASM',
    });
    await expect(reverifyButton).toBeVisible();
    await reverifyButton.click();
    const verifyStatus = page.locator('section[aria-labelledby="proof-inspector-heading"] [role="status"]');
    await expect(verifyStatus).toContainText('VERIFY PASSED', { timeout: 20_000 });
    await assertNoHorizontalOverflow(page, `/explorer/tx/${faucetTxId}`);

    // 7. /playground triggers "Test Attack: Swap PQ Key" and asserts rejection
    const playgroundRes = await page.goto('/playground', { waitUntil: 'domcontentloaded' });
    expect(playgroundRes?.status()).toBe(200);
    await expect(page.getByText('WASM Engine Ready')).toBeVisible({ timeout: 25_000 });
    await page.getByRole('button', { name: 'Generate Random Keypair' }).click();
    await page.getByRole('button', { name: 'Sign HybridEnvelope' }).click();

    const signerPanel = page.locator('#panel-signer');
    await expect(signerPanel.locator('[role="status"]').first()).toContainText('VERIFY PASSED', {
      timeout: 20_000,
    });
    await page.getByRole('button', { name: 'Test Attack: Swap PQ Key' }).click();
    await expect(signerPanel.locator('[role="status"]').first()).toContainText('VERIFY FAILED', {
      timeout: 20_000,
    });
    await assertNoHorizontalOverflow(page, '/playground');

    errors.assertClean();
  });

  test('docs, contribute, and status routes render cleanly with zero overflow', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile';
    const routesToCheck = isMobile
      ? STATIC_CHECK_ROUTES
      : (['/docs', '/docs/testnet-rpc', '/contribute', '/status'] as const);

    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    for (const route of routesToCheck) {
      const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
      expect(response?.status(), `Expected HTTP 200 for ${route}`).toBe(200);
      await expect(page.locator('h1').first(), `Expected visible <h1> on ${route}`).toBeVisible();
      await assertNoHorizontalOverflow(page, `${route} (${testInfo.project.name})`);
    }

    errors.assertClean();
  });
});
