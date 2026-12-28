// SPDX-License-Identifier: MIT OR Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import { expect, type APIRequestContext, type Locator, type Page, type TestInfo } from '@playwright/test';

export type QaMode = 'local' | 'live';
export type HybridSchemeOption =
  | 'hybrid-ed25519-mldsa65'
  | 'hybrid-secp256k1-mldsa65'
  | 'hybrid-ed25519-mldsa87'
  | 'hybrid-secp256k1-mldsa87';

export const DEFAULT_LOCAL_BASE_URL = 'http://127.0.0.1:3000';
export const DEFAULT_LOCAL_RPC_URL = 'http://127.0.0.1:26657';
export const DEFAULT_LIVE_BASE_URL = 'https://zekko.network';
export const DEFAULT_LIVE_RPC_URL = 'https://zekko-testnet-node-production.up.railway.app';

export const QA_MODE: QaMode = process.env['QA_MODE'] === 'live' ? 'live' : 'local';

export const BASE_URL = (
  process.env['PLAYWRIGHT_BASE_URL'] ??
  (QA_MODE === 'live' ? DEFAULT_LIVE_BASE_URL : DEFAULT_LOCAL_BASE_URL)
).replace(/\/+$/, '');

export const RPC_URL = (
  process.env['ZEKKO_E2E_RPC_URL'] ??
  process.env['NEXT_PUBLIC_ZEKKO_RPC_URL'] ??
  (QA_MODE === 'live' ? DEFAULT_LIVE_RPC_URL : DEFAULT_LOCAL_RPC_URL)
).replace(/\/+$/, '');

export const COOLDOWN_MODE = process.env['QA_COOLDOWN_MODE'] ?? '0';
export const LIVE_FAUCET_PASSES = Number.parseInt(process.env['LIVE_FAUCET_PASSES'] ?? '1', 10);
export const LIVE_REPORT_PATH =
  process.env['QA_LIVE_REPORT_PATH'] ?? '/tmp/zekko-qa-live-report.json';

export const SHOULD_SEED_RPC =
  QA_MODE === 'local' ||
  Boolean(process.env['ZEKKO_E2E_RPC_URL']) ||
  BASE_URL.startsWith('http://127.0.0.1') ||
  BASE_URL.startsWith('http://localhost');

export const ALL_STATIC_ROUTES = [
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

export const LIVE_BALANCE_TIMEOUT_MS = process.env['CI'] ? 15_000 : 8_000;

/** Known valid Bech32m address shape check for assertions. */
export const ZK_ADDRESS_RE = /^zk1[0-9ac-hj-np-z]{20,}$/;

export function allowSkip(testInfo: TestInfo, reason: string): never {
  testInfo.annotations.push({ type: 'allow-skip', description: reason });
  testInfo.skip(true, reason);
  throw new Error(`Unreachable after skip: ${reason}`);
}

export function requireDesktop(testInfo: TestInfo, reason = 'Stateful mutation runs once on desktop project.'): void {
  if (testInfo.project.name !== 'desktop') {
    allowSkip(testInfo, reason);
  }
}

export interface ErrorCollectorOptions {
  allow429Urls?: RegExp[];
  allow404Urls?: RegExp[];
  allowOfflineNetwork?: boolean;
}

export interface FailedRequestRecord {
  url: string;
  reason: string;
}

export interface BadResponseRecord {
  url: string;
  status: number;
}

export interface ErrorCollector {
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: FailedRequestRecord[];
  badResponses: BadResponseRecord[];
  assertClean: () => void;
}

function matchesAny(url: string, patterns: readonly RegExp[] | undefined): boolean {
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((pattern) => pattern.test(url));
}

function isExpectedBrowserStatusConsoleError(text: string, allow429: boolean, allow404: boolean): boolean {
  if (!text.includes('Failed to load resource')) return false;
  if (allow429 && /\b429\b/.test(text)) return true;
  if (allow404 && /\b404\b/.test(text)) return true;
  return false;
}

export function attachErrorCollector(
  page: Page,
  options: ErrorCollectorOptions = {}
): ErrorCollector {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: FailedRequestRecord[] = [];
  const badResponses: BadResponseRecord[] = [];

  const allow429 = Boolean(options.allow429Urls && options.allow429Urls.length > 0);
  const allow404 = Boolean(options.allow404Urls && options.allow404Urls.length > 0);

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (options.allowOfflineNetwork && /ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED|Failed to fetch|net::ERR_/i.test(text)) {
      return;
    }
    if (isExpectedBrowserStatusConsoleError(text, allow429, allow404)) {
      return;
    }
    consoleErrors.push(text);
  });

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  page.on('requestfailed', (req) => {
    const url = req.url();
    const reason = req.failure()?.errorText ?? 'unknown';
    if (options.allowOfflineNetwork) return;
    // Ignore benign Next.js prefetch cancellations on navigation
    if (reason === 'net::ERR_ABORTED') return;
    if (matchesAny(url, options.allow429Urls) || matchesAny(url, options.allow404Urls)) {
      return;
    }
    failedRequests.push({ url, reason });
  });

  page.on('response', (res) => {
    const status = res.status();
    if (status < 400) return;
    const url = res.url();
    if (status === 429 && matchesAny(url, options.allow429Urls)) return;
    if (status === 404 && matchesAny(url, options.allow404Urls)) return;
    if (options.allowOfflineNetwork) return;
    badResponses.push({ url, status });
  });

  return {
    consoleErrors,
    pageErrors,
    failedRequests,
    badResponses,
    assertClean: () => {
      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(pageErrors, `Unexpected page errors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(
        failedRequests,
        `Unexpected failed requests: ${failedRequests.map((r) => `${r.url} (${r.reason})`).join(' | ')}`
      ).toEqual([]);
      expect(
        badResponses,
        `Unexpected HTTP >=400 responses: ${badResponses.map((r) => `${r.status} ${r.url}`).join(' | ')}`
      ).toEqual([]);
    },
  };
}

export async function seedLocalRpcIfNeeded(page: Page, rpcUrl: string = RPC_URL): Promise<void> {
  if (!SHOULD_SEED_RPC && rpcUrl === DEFAULT_LIVE_RPC_URL) return;
  await page.addInitScript((targetRpc: string) => {
    try {
      if (!window.localStorage.getItem('zekko_active_rpc_url_v1')) {
        window.localStorage.setItem('zekko_active_rpc_url_v1', targetRpc);
      }
    } catch {
      // Restricted browser context
    }
  }, rpcUrl);
}

export async function assertNoHorizontalOverflow(page: Page, routeLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${routeLabel}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

export interface CreatedWallet {
  address: string;
  scheme: HybridSchemeOption;
  seedHex: string | null;
  mnemonic: string | null;
  ethAddress: string | null;
}

export async function newWallet(
  page: Page,
  options: {
    passphrase?: string;
    scheme?: HybridSchemeOption;
    label?: string;
    captureSeed?: boolean;
  } = {}
): Promise<CreatedWallet> {
  const passphrase = options.passphrase ?? 'zekko-e2e-passphrase';
  const scheme = options.scheme ?? 'hybrid-ed25519-mldsa65';

  await page.goto('/wallet', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#wallet-create-passphrase')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled({
    timeout: 20_000,
  });

  if (options.label) {
    await page.fill('#wallet-create-label', options.label);
  }

  if (scheme !== 'hybrid-ed25519-mldsa65') {
    await page.locator('[data-testid="wallet-advanced-toggle"]').click();
    await page.locator(`input[name="wallet-scheme"][value="${scheme}"]`).check();
  }

  await page.fill('#wallet-create-passphrase', passphrase);
  await page.fill('#wallet-create-confirm', passphrase);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: 'Save Your 24 Recovery Words' })
  ).toBeVisible({ timeout: 25_000 });

  const wordEls = page.locator('[data-testid="wallet-backup-words-grid"] [data-word-value]');
  await expect(wordEls).toHaveCount(24, { timeout: 10_000 });
  const words: string[] = [];
  for (let i = 0; i < 24; i++) {
    const val = (await wordEls.nth(i).getAttribute('data-word-value'))?.trim() ?? '';
    words.push(val);
  }
  const mnemonic = words.join(' ');

  const wroteDownBtn = page.getByRole('button', { name: /I wrote them down/ });
  await expect(wroteDownBtn).toBeDisabled();
  await expect(wroteDownBtn).toBeEnabled({ timeout: 8_000 });
  await wroteDownBtn.click();

  await expect(
    page.getByRole('heading', { name: 'Confirm 3 Recovery Words' })
  ).toBeVisible({ timeout: 10_000 });

  for (let idx = 0; idx < 3; idx++) {
    const input = page.locator(`[data-testid="confirm-word-input-${idx}"]`);
    const posAttr = await input.getAttribute('data-word-position');
    const pos = Number.parseInt(posAttr ?? '1', 10) - 1;
    await input.fill(words[pos] ?? '');
  }

  await page.getByRole('button', { name: 'Confirm & Activate Wallet' }).click();

  await expect(
    page.getByRole('heading', { name: 'Your wallet is ready' })
  ).toBeVisible({ timeout: 25_000 });
  const readyAddress =
    (await page.locator('[data-testid="ready-wallet-address"]').textContent())?.trim() ?? '';
  expect(readyAddress).toMatch(ZK_ADDRESS_RE);

  await page.getByRole('button', { name: 'Go to Wallet Dashboard' }).click();

  const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
  await expect(portfolio).toBeVisible({ timeout: 15_000 });

  let ethAddress: string | null = null;
  if (scheme.includes('secp256k1')) {
    await portfolio.getByRole('button', { name: 'Technical Details' }).click();
    const text = (await portfolio.textContent()) ?? '';
    const ethMatch = /0x[0-9a-fA-F]{40}/.exec(text);
    ethAddress = ethMatch?.[0] ?? null;
    await portfolio.getByRole('button', { name: 'Technical Details' }).click();
  }

  return {
    address: readyAddress,
    scheme,
    seedHex: null,
    mnemonic: options.captureSeed === false ? null : mnemonic,
    ethAddress,
  };
}

export interface FaucetClaimResult {
  txId: string | null;
  status: number;
  elapsedMs: number;
  scope: string | null;
  retryAfterSecs: number | null;
}

export async function claimFaucet(
  page: Page,
  options: { address?: string; useConnectedWallet?: boolean } = {}
): Promise<FaucetClaimResult> {
  const preserveSession = options.useConnectedWallet !== false && !options.address;
  const inAppFaucetLink = page
    .locator(
      'section[aria-label="5-Step Testnet Tour"] a[href="/faucet"], nav[aria-label="Primary navigation"] a[href="/faucet"], footer a[href="/faucet"]'
    )
    .first();

  if (preserveSession && (await inAppFaucetLink.isVisible().catch(() => false))) {
    await inAppFaucetLink.click();
    await expect(page).toHaveURL(/\/faucet$/);
  } else {
    await page.goto('/faucet', { waitUntil: 'domcontentloaded' });
  }
  await expect(page.locator('#faucet-recipient-address')).toBeVisible({ timeout: 20_000 });

  if (options.useConnectedWallet !== false && !options.address) {
    const useBtn = page.getByRole('button', { name: 'Use Connected Wallet' });
    await expect(useBtn).toBeVisible({ timeout: 10_000 });
    await useBtn.click();
  } else if (options.address) {
    await page.fill('#faucet-recipient-address', options.address);
  }

  const responsePromise = page.waitForResponse(
    (res) => res.url().includes('/v1/faucet') && res.request().method() === 'POST',
    { timeout: 25_000 }
  );

  const startMs = Date.now();
  await page.getByRole('button', { name: 'Request 1,000,000 ZKO + 5,000 USDC' }).click();
  const res = await responsePromise;
  const elapsedMs = Date.now() - startMs;
  const status = res.status();

  if (status === 429) {
    let scope: string | null = null;
    let retryAfterSecs: number | null = null;
    try {
      const body = (await res.json()) as { scope?: string; retry_after_secs?: number };
      scope = typeof body.scope === 'string' ? body.scope : null;
      retryAfterSecs = typeof body.retry_after_secs === 'number' ? body.retry_after_secs : null;
    } catch {
      // ignore body parse failure
    }
    return { txId: null, status, elapsedMs, scope, retryAfterSecs };
  }

  let txId: string | null = null;
  if (res.ok()) {
    try {
      const body = (await res.json()) as { tx_id?: string };
      txId = typeof body.tx_id === 'string' ? body.tx_id : null;
    } catch {
      // ignore
    }
  }

  return { txId, status, elapsedMs, scope: null, retryAfterSecs: null };
}

/**
 * Wait for a balance element to display the expected numeric value (e.g. "1,000,000" or "5,000")
 * without reloading or clicking Refresh. Matches both grouped and ungrouped integer formatting.
 */
export async function waitForBalance(
  page: Page,
  target: string | Locator,
  expectedValue: string | RegExp,
  timeoutMs: number = LIVE_BALANCE_TIMEOUT_MS
): Promise<void> {
  const locator = typeof target === 'string' ? page.locator(target) : target;
  let pattern: RegExp;
  if (typeof expectedValue === 'string') {
    const [rawWhole = '', rawFrac] = expectedValue.split('.');
    const digitsOnly = rawWhole.replace(/,/g, '');
    const wholePattern = /^\d+$/.test(digitsOnly)
      ? digitsOnly.replace(/\B(?=(\d{3})+(?!\d))/g, ',?')
      : expectedValue.replace('.', '\\.');
    const fracPattern = rawFrac !== undefined ? `\\.${rawFrac}` : '(?:\\.0+)?';
    pattern = new RegExp(`(?:^|[^\\d.,])${wholePattern}${fracPattern}(?:$|[^\\d])`);
  } else {
    pattern = expectedValue;
  }

  await expect(locator, `Expected balance matching ${String(pattern)} within ${timeoutMs}ms`).toContainText(
    pattern,
    { timeout: timeoutMs }
  );
}

export interface RpcTxPayload {
  tx_id: string;
  status: string;
  from: string;
  to: string;
  block_height: number | null;
}

export async function waitForTxConfirmed(
  request: APIRequestContext,
  txId: string,
  rpcUrl: string = RPC_URL,
  timeoutMs = 25_000
): Promise<RpcTxPayload> {
  let latest: RpcTxPayload | null = null;
  await expect
    .poll(
      async () => {
        const res = await request.get(`${rpcUrl}/v1/tx/${encodeURIComponent(txId)}`);
        if (!res.ok()) {
          return 'missing';
        }
        const body = (await res.json()) as RpcTxPayload;
        latest = body;
        return body.status;
      },
      {
        message: `Transaction ${txId} did not confirm on ${rpcUrl}`,
        timeout: timeoutMs,
        intervals: [400, 800, 1_200],
      }
    )
    .toBe('confirmed');

  if (!latest) {
    throw new Error(`Confirmed transaction payload missing for ${txId}`);
  }
  return latest;
}

export function extractTxIdFromHref(href: string | null): string {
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

export interface LiveReportEntry {
  timestampIso: string;
  mode: QaMode;
  baseUrl: string;
  rpcUrl: string;
  test: string;
  status: 'pass' | 'fail';
  txIds: string[];
  elapsedMs?: number;
  notes?: string;
}

export function recordLiveReport(entry: LiveReportEntry): void {
  try {
    let existing: LiveReportEntry[] = [];
    if (fs.existsSync(LIVE_REPORT_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LIVE_REPORT_PATH, 'utf8')) as unknown;
      if (Array.isArray(parsed)) {
        existing = parsed as LiveReportEntry[];
      }
    }
    existing.push(entry);
    fs.mkdirSync(path.dirname(LIVE_REPORT_PATH), { recursive: true });
    fs.writeFileSync(LIVE_REPORT_PATH, JSON.stringify(existing, null, 2));
  } catch {
    // Non-fatal if reporting dir is unwritable
  }
}

export interface A11yIssue {
  rule: string;
  severity: 'serious' | 'critical';
  detail: string;
}

/**
 * Dependency-free WCAG 2.1 AA structural DOM audit (no external axe package required).
 */
export async function runBuiltInA11yAudit(page: Page, routeLabel: string): Promise<A11yIssue[]> {
  return page.evaluate((label: string) => {
    const issues: Array<{ rule: string; severity: 'serious' | 'critical'; detail: string }> = [];

    if (!document.documentElement.getAttribute('lang')) {
      issues.push({ rule: 'html-has-lang', severity: 'serious', detail: `${label}: <html> missing lang attribute` });
    }
    if (!document.querySelector('main')) {
      issues.push({ rule: 'landmark-one-main', severity: 'serious', detail: `${label}: missing <main> landmark` });
    }

    const images = Array.from(document.querySelectorAll('img'));
    for (const img of images) {
      if (!img.hasAttribute('alt')) {
        issues.push({ rule: 'image-alt', severity: 'critical', detail: `${label}: <img> missing alt (${img.src})` });
      }
    }

    const buttons = Array.from(document.querySelectorAll('button'));
    for (const btn of buttons) {
      const style = window.getComputedStyle(btn);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const ariaLabel = btn.getAttribute('aria-label')?.trim() ?? '';
      const ariaLabelledBy = btn.getAttribute('aria-labelledby')?.trim() ?? '';
      const text = btn.textContent?.trim() ?? '';
      if (!ariaLabel && !ariaLabelledBy && !text) {
        issues.push({ rule: 'button-name', severity: 'critical', detail: `${label}: unlabeled <button>` });
      }
    }

    const inputs = Array.from(document.querySelectorAll('input, select, textarea'));
    for (const el of inputs) {
      if (el instanceof HTMLInputElement && (el.type === 'hidden' || el.classList.contains('sr-only'))) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const id = el.getAttribute('id');
      const hasLabel = id ? Boolean(document.querySelector(`label[for="${CSS.escape(id)}"]`)) : false;
      const wrappedInLabel = Boolean(el.closest('label'));
      const hasAria = Boolean(el.getAttribute('aria-label')?.trim() || el.getAttribute('aria-labelledby')?.trim());
      if (!hasLabel && !wrappedInLabel && !hasAria) {
        issues.push({
          rule: 'label',
          severity: 'critical',
          detail: `${label}: form control <${el.tagName.toLowerCase()}> missing label (id=${id ?? 'none'})`,
        });
      }
    }

    const seenIds = new Set<string>();
    const allWithId = Array.from(document.querySelectorAll('[id]'));
    for (const el of allWithId) {
      const id = el.id;
      if (!id) continue;
      if (seenIds.has(id)) {
        issues.push({ rule: 'duplicate-id', severity: 'serious', detail: `${label}: duplicate id="${id}"` });
      }
      seenIds.add(id);
    }

    return issues;
  }, routeLabel);
}
