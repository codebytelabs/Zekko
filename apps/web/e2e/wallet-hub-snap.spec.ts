// SPDX-License-Identifier: MIT OR Apache-2.0
import { expect, test } from '@playwright/test';
import {
  assertNoHorizontalOverflow,
  attachErrorCollector,
  newWallet,
  requireDesktop,
  seedLocalRpcIfNeeded,
} from './fixtures';

const SNAP_ADDRESS =
  'zk1hm3azqdla4q5up64a5ejgmml0jp0zxk9mytlgc6aj3kx5dd7dsjsdujlr3';
const SNAP_KEY_ID_HEX =
  'bee3d101bfed414e0755ed33246f7f7c82f11ac5d917f4635d946c6a35be6c25';
const RECIPIENT_ADDRESS =
  'zk1thkxgg3zrjxdxuxdjj8hs0fr46v5z2vzu638upxuuq5f2u2x6wfqt9gw08';
const EXT_ADDRESS =
  'zk1thkxgg3zrjxdxuxdjj8hs0fr46v5z2vzu638upxuuq5f2u2x6wfqt9gw08';
const EXT_KEY_ID_HEX =
  '5dec6422221c8cd370cd948f783d23ae99412982e6a27e04dce028957146d392';
const MOCK_TX_ID = 'a'.repeat(64);

test.describe('Unified 3-Wallet Hub, MetaMask Snap & Add Zekko Testnet', () => {
  test('[U1-01] /wallet before signup shows all 3 wallet options and Add Zekko Testnet widget', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });

    const bar = page.locator('[data-testid="wallet-page-section"]');
    await expect(bar).toBeVisible({ timeout: 20_000 });
    // Wait for client hydration before interacting with SSR-rendered tabs
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled({
      timeout: 20_000,
    });
    await expect(bar).toContainText('Add Zekko Testnet to Wallet');
    await expect(bar.locator('[data-testid="wallet-page-pill-metamask-snap"]')).toBeVisible();
    await expect(bar.locator('[data-testid="wallet-page-pill-extension"]')).toBeVisible();
    await expect(bar.locator('[data-testid="wallet-page-pill-web-vault"]')).toBeVisible();
    await expect(bar.locator('[data-testid="wallet-page-pill-cli"]')).toBeVisible();

    const onboardingTabs = page.locator('[aria-label="Choose wallet method"]');
    await expect(onboardingTabs.getByRole('tab', { name: /Zekko Wallet \(this browser\)/ })).toBeVisible();
    await expect(onboardingTabs.getByRole('tab', { name: /MetaMask Snap \(PQ\)/ })).toBeVisible();
    await expect(onboardingTabs.getByRole('tab', { name: /Native Zekko Wallets/ })).toBeVisible();

    // Check jargon ban across /wallet
    const mainText = (await page.locator('main').textContent()) ?? '';
    expect(mainText).not.toMatch(/EVM-Compatible|EVM Key Binding|Cat 3|Cat 5/i);

    // Switch to MetaMask Snap tab and verify status badge & Snap ID selector
    await onboardingTabs.getByRole('tab', { name: /MetaMask Snap \(PQ\)/ }).click();
    await expect(page.locator('[data-testid="onboarding-snap-panel"]')).toBeVisible();
    await expect(page.locator('[data-testid="onboarding-snap-status-badge"]')).toContainText(
      'MetaMask Not Detected'
    );
    await page.locator('[data-testid="onboarding-snap-snap-id-toggle"]').click();
    await expect(page.locator('#onboarding-snap-snap-id-input')).toBeVisible();

    // Switch to Native Zekko Wallets tab and verify Chrome Extension + CLI paths
    await onboardingTabs.getByRole('tab', { name: /Native Zekko Wallets/ }).click();
    await expect(page.locator('[data-testid="onboarding-native-panel"]')).toBeVisible();
    await expect(page.locator('[data-testid="onboarding-native-extension-badge"]')).toContainText(
      'Not Installed'
    );
    await expect(page.locator('[data-testid="onboarding-native-panel"]')).toContainText(
      'zekko-wallet new'
    );
    await expect(page.locator('[data-testid="onboarding-native-panel"]')).toContainText(
      'zekko-wallet balance --rpc https://testnet-rpc.zekko.network'
    );
    await expect(page.locator('[data-testid="onboarding-native-panel"]')).toContainText(
      'zekko-wallet sign --offline'
    );

    // AddTestnetCard at bottom shows real MetaMask Snap & honest raw MetaMask note
    const card = page.locator('[data-testid="add-network-section"]');
    await expect(card).toContainText('MetaMask Snap (PQ)');
    await expect(card).toContainText('wallet_addEthereumChain');
    await expect(card).not.toContainText('planned post-audit');

    await assertNoHorizontalOverflow(page, '/wallet (3-wallet hub)');
    errors.assertClean();
  });

  test('[U1-02] MetaMask Flask detection, Add Zekko Testnet popup flow, and transfer signing via zekko_signEnvelope', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    // Mock RPC reads for SNAP_ADDRESS and /v1/tx/submit so the Snap signing path is deterministic
    await page.route(`**/v1/address/${SNAP_ADDRESS}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          address: SNAP_ADDRESS,
          nonce: 0,
          balances: {
            ZKO: '100000000000000000000', // 100 ZKO
            USDC: '5000000000',
            WBTC: '0',
          },
          tx_count: 0,
          txs: [],
          pending_txs: [],
          pending_count: 0,
        }),
      });
    });

    await page.route('**/v1/tx/submit', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          tx_id: MOCK_TX_ID,
          status: 'pending',
        }),
      });
    });

    await page.route(`**/v1/tx/${MOCK_TX_ID}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          tx_id: MOCK_TX_ID,
          tx_type: 'transfer',
          status: 'confirmed',
          block_height: 42,
          timestamp_unix: 1_760_000_000,
          from: SNAP_ADDRESS,
          to: RECIPIENT_ADDRESS,
          asset: 'ZKO',
          amount: '1000000000000000000',
          fee_zek: '1000000000000000',
          nonce: 0,
          scheme: 'hybrid-ed25519-mldsa65',
          pq_verified: true,
          classical_pk_bytes: 32,
          pq_pk_bytes: 1952,
          classical_sig_bytes: 64,
          pq_sig_bytes: 3309,
          envelope: {
            scheme: 'hybrid-ed25519-mldsa65',
            domain: 'zekko-testnet-2:tx:v1',
            payload: '',
            classical_pk: '',
            pq_pk: '',
            classical_sig: '',
            pq_sig: '',
          },
          swap_details: null,
        }),
      });
    });

    await page.addInitScript(
      ({ address, keyIdHex }: { address: string; keyIdHex: string }) => {
        const calls: Array<{ method: string; params?: unknown }> = [];
        (window as unknown as { __snapCalls: typeof calls }).__snapCalls = calls;

        const provider = {
          isMetaMask: true,
          request: async (args: {
            method: string;
            params?: Record<string, unknown> | unknown[];
          }) => {
            calls.push({ method: args.method, params: args.params });
            if (args.method === 'web3_clientVersion') {
              return 'MetaMask/v12.0.0-flask.0';
            }
            if (args.method === 'wallet_getSnaps') {
              return {};
            }
            if (args.method === 'wallet_requestSnaps') {
              return { 'local:http://localhost:8080': { id: 'local:http://localhost:8080', enabled: true } };
            }
            if (args.method === 'wallet_invokeSnap') {
              const p = args.params as {
                snapId?: string;
                request?: { method: string; params?: Record<string, unknown> };
              };
              const subMethod = p?.request?.method;
              if (subMethod === 'zekko_addNetwork') {
                return { added: true, network: p?.request?.params ?? {} };
              }
              if (subMethod === 'zekko_getAccount') {
                return {
                  address,
                  scheme: 'hybrid-ed25519-mldsa65',
                  keyIdHex,
                  classicalPkHex: 'aa'.repeat(32),
                  pqPkHex: 'bb'.repeat(32),
                };
              }
              if (subMethod === 'zekko_signEnvelope') {
                return {
                  address,
                  scheme: 'hybrid-ed25519-mldsa65',
                  envelope: {
                    scheme: 'hybrid-ed25519-mldsa65',
                    domain: (p?.request?.params?.['domain'] as string) ?? '',
                    payload: (p?.request?.params?.['payload'] as string) ?? '',
                    classical_pk: 'aa'.repeat(32),
                    pq_pk: 'bb'.repeat(32),
                    classical_sig: 'cc'.repeat(64),
                    pq_sig: 'dd'.repeat(64),
                  },
                };
              }
              throw new Error(`Unexpected Snap method: ${String(subMethod)}`);
            }
            throw new Error(`Unexpected MetaMask method: ${args.method}`);
          },
        };

        Object.defineProperty(window, 'ethereum', {
          value: provider,
          configurable: true,
        });
      },
      { address: SNAP_ADDRESS, keyIdHex: SNAP_KEY_ID_HEX }
    );

    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });

    // Auto-detects MetaMask Flask and labels primary button dynamically
    const primaryBtn = page.locator('[data-testid="wallet-page-primary-btn"]');
    await expect(primaryBtn).toContainText('Add Zekko Testnet to MetaMask Snap', {
      timeout: 15_000,
    });

    // Onboarding MetaMask Snap panel also shows MetaMask Flask Ready badge
    await page.locator('[data-testid="onboarding-tab-metamask-snap"]').click();
    await expect(page.locator('[data-testid="onboarding-snap-status-badge"]')).toContainText(
      'MetaMask Flask Ready'
    );

    // Click primary Add Zekko Testnet to MetaMask Snap CTA
    await primaryBtn.click();

    const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    await expect(portfolio).toContainText('MetaMask Snap (PQ)');
    await expect(portfolio).toContainText('Signed inside MetaMask Snap');
    expect((await portfolio.locator('p').first().textContent())?.trim()).toBe(SNAP_ADDRESS);

    // Verify exact Snap RPC sequence: wallet_requestSnaps -> zekko_addNetwork -> zekko_getAccount
    const connectCalls = await page.evaluate(() => {
      const list = (
        window as unknown as {
          __snapCalls: Array<{
            method: string;
            params?: { request?: { method?: string } };
          }>;
        }
      ).__snapCalls;
      return list.map((c) =>
        c.method === 'wallet_invokeSnap'
          ? `wallet_invokeSnap:${c.params?.request?.method ?? ''}`
          : c.method
      );
    });
    const reqIdx = connectCalls.indexOf('wallet_requestSnaps');
    const addIdx = connectCalls.indexOf('wallet_invokeSnap:zekko_addNetwork');
    const acctIdx = connectCalls.indexOf('wallet_invokeSnap:zekko_getAccount');
    expect(reqIdx).toBeGreaterThanOrEqual(0);
    expect(addIdx).toBeGreaterThan(reqIdx);
    expect(acctIdx).toBeGreaterThan(addIdx);

    // Lock / Export Backup are hidden in metamask-snap mode; Disconnect is visible
    await expect(portfolio.getByRole('button', { name: 'Lock' })).toHaveCount(0);
    await expect(portfolio.getByRole('button', { name: 'Export Backup' })).toHaveCount(0);
    await expect(portfolio.getByRole('button', { name: 'Disconnect' })).toBeVisible();

    // Wait for mocked balance to load
    await expect(page.locator('[data-testid="wallet-balance-zko"]')).toContainText('100', {
      timeout: 15_000,
    });

    // Send transfer in metamask-snap mode -> invokes zekko_signEnvelope with zekko-testnet-2:tx:v1
    const sendSection = page.locator('section[aria-labelledby="wallet-send-heading"]');
    await expect(sendSection).toContainText('MetaMask Snap ML-DSA-65');
    await page.fill('#wallet-send-recipient', RECIPIENT_ADDRESS);
    await page.fill('#wallet-send-amount', '1');
    await sendSection.locator('button[type="submit"]').click();

    await expect(sendSection.locator('[role="status"]')).toBeVisible({ timeout: 15_000 });

    const signCall = await page.evaluate(() => {
      const list = (
        window as unknown as {
          __snapCalls: Array<{
            method: string;
            params?: { request?: { method?: string; params?: { domain?: string; payload?: string } } };
          }>;
        }
      ).__snapCalls;
      return list.find(
        (c) =>
          c.method === 'wallet_invokeSnap' &&
          c.params?.request?.method === 'zekko_signEnvelope'
      );
    });
    expect(signCall).toBeTruthy();
    expect(signCall?.params?.request?.params?.domain).toBe('zekko-testnet-2:tx:v1');

    await assertNoHorizontalOverflow(page, '/wallet (metamask-snap connected)');
    errors.assertClean();
  });

  test('[U1-03] Native Zekko Extension auto-detection and Add Zekko Testnet popup flow', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.route(`**/v1/address/${EXT_ADDRESS}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          address: EXT_ADDRESS,
          nonce: 0,
          balances: { ZKO: '0', USDC: '0', WBTC: '0' },
          tx_count: 0,
          txs: [],
          pending_txs: [],
          pending_count: 0,
        }),
      });
    });

    await page.addInitScript(
      ({ address, keyIdHex }: { address: string; keyIdHex: string }) => {
        const calls: Array<{ method: string; params?: unknown }> = [];
        (window as unknown as { __extCalls: typeof calls }).__extCalls = calls;

        const provider = {
          isZekko: true as const,
          version: '1.0.0' as const,
          request: async (args: { method: string; params?: unknown }) => {
            calls.push({ method: args.method, params: args.params });
            if (args.method === 'zekko_accounts') {
              return [];
            }
            if (args.method === 'zekko_switchRpc') {
              return { ok: true };
            }
            if (args.method === 'zekko_requestAccounts') {
              return [
                {
                  address,
                  scheme: 'hybrid-ed25519-mldsa65',
                  keyIdHex,
                },
              ];
            }
            if (args.method === 'zekko_chainId') {
              return 'zekko-testnet-2';
            }
            throw new Error(`Unexpected window.zekko method: ${args.method}`);
          },
          on: () => {},
          removeListener: () => {},
        };

        Object.defineProperty(window, 'zekko', {
          value: provider,
          configurable: true,
        });
      },
      { address: EXT_ADDRESS, keyIdHex: EXT_KEY_ID_HEX }
    );

    await page.goto('/wallet', { waitUntil: 'domcontentloaded' });

    const primaryBtn = page.locator('[data-testid="wallet-page-primary-btn"]');
    await expect(primaryBtn).toContainText('Add Zekko Testnet to Zekko Extension', {
      timeout: 15_000,
    });

    await page.locator('[data-testid="onboarding-tab-native"]').click();
    await expect(page.locator('[data-testid="onboarding-native-extension-badge"]')).toContainText(
      'Installed'
    );

    await primaryBtn.click();

    const portfolio = page.locator('section[aria-label="Wallet portfolio summary"]');
    await expect(portfolio).toBeVisible({ timeout: 20_000 });
    await expect(portfolio).toContainText('Zekko Chrome Extension');
    expect((await portfolio.locator('p').first().textContent())?.trim()).toBe(EXT_ADDRESS);

    const extCalls = await page.evaluate(() =>
      (window as unknown as { __extCalls: Array<{ method: string }> }).__extCalls.map(
        (c) => c.method
      )
    );
    const switchIdx = extCalls.indexOf('zekko_switchRpc');
    const reqIdx = extCalls.indexOf('zekko_requestAccounts');
    expect(switchIdx).toBeGreaterThanOrEqual(0);
    expect(reqIdx).toBeGreaterThan(switchIdx);

    errors.assertClean();
  });

  test('[U1-04] post-signup /wallet keeps Add Zekko Testnet and all 3 wallet options visible and usable', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await newWallet(page, {
      passphrase: 'zekko-e2e-passphrase',
      captureSeed: false,
    });

    // Add Zekko Testnet to Wallet bar stays visible post-signup
    const bar = page.locator('[data-testid="wallet-page-section"]');
    await expect(bar).toBeVisible();
    await expect(bar).toContainText('Add Zekko Testnet to Wallet');

    // Post-login 3-wallet switcher stays visible and interactive
    const hub = page.locator('[data-testid="post-login-wallet-hub"]');
    await expect(hub).toBeVisible();
    await expect(hub.locator('[data-testid="switcher-tab-metamask-snap"]')).toBeVisible();
    await expect(hub.locator('[data-testid="switcher-tab-native"]')).toBeVisible();
    await expect(hub.locator('[data-testid="switcher-tab-web-vault"]')).toBeVisible();

    await hub.locator('[data-testid="switcher-tab-metamask-snap"]').click();
    await expect(hub.locator('[data-testid="post-login-snap-panel"]')).toBeVisible();

    await hub.locator('[data-testid="switcher-tab-native"]').click();
    await expect(hub.locator('[data-testid="post-login-native-panel"]')).toBeVisible();

    await hub.locator('[data-testid="switcher-tab-web-vault"]').click();
    await expect(hub).toContainText('Active Session');

    await assertNoHorizontalOverflow(page, '/wallet (post-signup hub)');
    errors.assertClean();
  });

  test('[U1-05] WalletDrawer shows all 3 tabs (Browser Wallet, MetaMask Snap, Native Zekko) cleanly', async ({
    page,
  }, testInfo) => {
    requireDesktop(testInfo);
    const errors = attachErrorCollector(page);
    await seedLocalRpcIfNeeded(page);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Connect Wallet/i }).first().click();

    const drawer = page.locator('aside[role="dialog"][aria-label="Zekko Wallet"]');
    await expect(drawer).toBeVisible({ timeout: 15_000 });

    await expect(drawer.locator('[data-testid="drawer-tab-web-vault"]')).toBeVisible();
    await expect(drawer.locator('[data-testid="drawer-tab-metamask-snap"]')).toBeVisible();
    await expect(drawer.locator('[data-testid="drawer-tab-native"]')).toBeVisible();
    await expect(
      drawer.locator('[data-testid="drawer-onboarding-testnet-section"]')
    ).toBeVisible();

    await drawer.locator('[data-testid="drawer-tab-metamask-snap"]').click();
    await expect(drawer.locator('[data-testid="drawer-snap-panel"]')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'WalletDrawer (MetaMask Snap)');

    await drawer.locator('[data-testid="drawer-tab-native"]').click();
    await expect(drawer.locator('[data-testid="drawer-native-panel"]')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'WalletDrawer (Native Zekko)');

    await drawer.locator('[data-testid="drawer-tab-web-vault"]').click();
    await expect(drawer.locator('#drawer-create-passphrase')).toBeVisible();

    await drawer.getByRole('button', { name: 'Close wallet drawer' }).first().click();
    await expect(drawer).toBeHidden();

    errors.assertClean();
  });
});
