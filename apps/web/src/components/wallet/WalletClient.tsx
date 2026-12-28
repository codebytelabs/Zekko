// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Droplets,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { formatAssetAmount, shortenZkAddress, useZekko } from '@zekko/provider';
import { useAppShell } from '@/components/layout/AppProviders';
import { AddTestnetCard } from '@/components/docs/AddTestnetCard';
import { AddressQrMatrix } from '@/components/explorer/AddressQrMatrix';
import {
  TESTNET_ASSET_OPTIONS,
  downloadJsonFile,
  formatGroupedDecimal,
} from './walletHelpers';
import {
  WalletOnboardingPanel,
  type OnboardingConnectorTab,
} from './WalletOnboardingPanel';
import { WalletSendForm } from './WalletSendForm';
import {
  WalletActivityTable,
  WalletRpcPanel,
} from './WalletRpcAndActivity';
import { TechnicalDetailsDisclosure } from './TechnicalDetailsDisclosure';
import { AddTestnetToWalletBar } from './AddTestnetToWalletBar';
import { MetaMaskSnapPanel } from './MetaMaskSnapPanel';
import { NativeZekkoWalletsPanel } from './NativeZekkoWalletsPanel';
import { WalletSetupFlow } from './WalletSetupFlow';

type SwitcherTab = 'metamask-snap' | 'native' | 'web-vault';

export function WalletClient(): React.ReactElement {
  const {
    account,
    mode,
    hasWebVault,
    isLocked,
    balances,
    nonce,
    pendingTxs,
    lastConfirmed,
    isLoading,
    rpcReady,
    unlockWebWallet,
    lockWallet,
    disconnect,
    refreshBalances,
    webVault,
  } = useZekko();
  const { markOnboardingStep } = useAppShell();

  const [holdingReadyStep, setHoldingReadyStep] = useState<boolean>(false);
  const [onboardingTab, setOnboardingTab] =
    useState<OnboardingConnectorTab>('web-vault');
  const [switcherOpen, setSwitcherOpen] = useState<boolean>(true);
  const [switcherTab, setSwitcherTab] = useState<SwitcherTab>('metamask-snap');
  const [switcherUnlockPw, setSwitcherUnlockPw] = useState<string>('');
  const [switcherUnlockError, setSwitcherUnlockError] = useState<string | null>(
    null
  );
  const [copiedZkAddr, setCopiedZkAddr] = useState<boolean>(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [activityTick, setActivityTick] = useState<number>(0);

  const accountAddress = account?.address ?? null;
  useEffect(() => {
    if (!rpcReady || !accountAddress) return;
    void refreshBalances();
  }, [rpcReady, accountAddress, refreshBalances]);

  const lastConfirmedTxId = lastConfirmed?.txId ?? null;
  useEffect(() => {
    if (!lastConfirmedTxId) return;
    setActivityTick((prev) => prev + 1);
  }, [lastConfirmedTxId]);

  const handleCopyZkAddress = useCallback(async (): Promise<void> => {
    if (!account) return;
    try {
      await navigator.clipboard.writeText(account.address);
      setCopiedZkAddr(true);
      window.setTimeout(() => setCopiedZkAddr(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }, [account]);

  const handleExportEncryptedBackup = useCallback((): void => {
    if (!account) return;
    try {
      const json = webVault.exportEncryptedBackup();
      downloadJsonFile(`zekko-wallet-${account.address.slice(0, 12)}.json`, json);
      setBackupNotice(
        'Encrypted backup (.json) downloaded. Keep it alongside your wallet password and 24 recovery words.'
      );
      window.setTimeout(() => setBackupNotice(null), 5000);
    } catch (err) {
      setBackupNotice(
        err instanceof Error ? err.message : 'Unable to export encrypted backup.'
      );
    }
  }, [account, webVault]);

  const handleTransferSubmitted = useCallback((): void => {
    setActivityTick((prev) => prev + 1);
  }, []);

  const handleRefreshAll = useCallback((): void => {
    void refreshBalances();
    setActivityTick((prev) => prev + 1);
  }, [refreshBalances]);

  const handleExternalWalletConnected = useCallback((): void => {
    markOnboardingStep('wallet');
  }, [markOnboardingStep]);

  const handleBrowserWalletFocus = useCallback((): void => {
    if (!account || holdingReadyStep) {
      setOnboardingTab('web-vault');
    } else {
      setSwitcherOpen(true);
      setSwitcherTab('web-vault');
    }
  }, [account, holdingReadyStep]);

  const handleSwitcherUnlock = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setSwitcherUnlockError(null);
      if (!switcherUnlockPw) {
        setSwitcherUnlockError('Enter your wallet password to unlock.');
        return;
      }
      try {
        await unlockWebWallet(switcherUnlockPw);
        setSwitcherUnlockPw('');
        markOnboardingStep('wallet');
      } catch (err) {
        setSwitcherUnlockError(
          err instanceof Error ? err.message : 'Unable to unlock browser wallet.'
        );
      }
    },
    [switcherUnlockPw, unlockWebWallet, markOnboardingStep]
  );

  const modeBadgeLabel =
    mode === 'metamask-snap'
      ? 'MetaMask Snap (PQ)'
      : mode === 'extension'
        ? 'Zekko Chrome Extension'
        : 'Zekko Wallet (this browser)';

  const storedBrowserAccount =
    mode !== 'web-vault' && hasWebVault ? webVault.getStoredAccount() : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-14">
      <div className="mb-6 flex flex-col gap-4 border-b border-hairline pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-3 inline-flex items-center gap-2 rounded-xs border border-brand-primary/40 bg-brand-primary-subtle px-2.5 py-1 font-mono text-xs font-medium text-brand-primary">
            <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Post-Quantum Web Wallet</span>
          </div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
            Wallet
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-secondary sm:text-base">
            Connect with your Browser Wallet, MetaMask Snap (PQ), Zekko Chrome
            Extension, or offline Rust CLI — all signing real FIPS 204 ML-DSA-65
            transactions on Zekko Testnet.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/faucet"
            prefetch={false}
            className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3.5 py-2 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
          >
            <Droplets className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
            <span>Faucet</span>
          </Link>
          <Link
            href="/swap"
            prefetch={false}
            className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3.5 py-2 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
          >
            <ArrowLeftRight
              className="h-3.5 w-3.5 text-brand-primary"
              aria-hidden="true"
            />
            <span>Swap</span>
          </Link>
        </div>
      </div>

      {/* Dynamic "Add Zekko Testnet to Wallet" bar — visible BEFORE signup AND AFTER login */}
      <div className="mb-6">
        <AddTestnetToWalletBar
          idPrefix="wallet-page"
          onConnected={handleExternalWalletConnected}
          onBrowserWalletFocus={handleBrowserWalletFocus}
        />
      </div>

      {!account || holdingReadyStep ? (
        <WalletOnboardingPanel
          onSetupReadyChange={setHoldingReadyStep}
          activeTab={onboardingTab}
          onTabChange={setOnboardingTab}
        />
      ) : (
        <div className="space-y-6">
          <section
            aria-label="Wallet portfolio summary"
            className="rounded-md border border-hairline bg-surface p-5 shadow-panel sm:p-6"
          >
            <div className="flex flex-col gap-4 border-b border-hairline pb-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2 py-0.5 font-mono text-xs text-semantic-ok">
                    {modeBadgeLabel}
                  </span>
                  {mode === 'metamask-snap' && (
                    <span className="inline-flex items-center gap-1 rounded-xs border border-brand-primary/40 bg-brand-primary-subtle px-2 py-0.5 font-mono text-xs text-brand-primary">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      <span>Signed inside MetaMask Snap</span>
                    </span>
                  )}
                  {account.label && (
                    <span className="rounded-xs border border-hairline bg-raised px-2 py-0.5 text-xs font-medium text-ink-primary">
                      {account.label}
                    </span>
                  )}
                  <span className="rounded-xs border border-hairline bg-void px-2 py-0.5 font-mono text-xs tabular-nums text-ink-secondary">
                    Nonce: {nonce}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <p className="break-all font-mono text-sm font-semibold tabular-nums text-ink-primary sm:text-base">
                    {account.address}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyZkAddress()}
                    aria-label="Copy zk1 address"
                    className="inline-flex shrink-0 items-center gap-1 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                  >
                    {copiedZkAddr ? (
                      <Check
                        className="h-3.5 w-3.5 text-semantic-ok"
                        aria-hidden="true"
                      />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedZkAddr ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div className="max-w-md">
                  <TechnicalDetailsDisclosure account={account} />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={handleRefreshAll}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-xs text-ink-primary hover:border-brand-primary/60 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin motion-reduce:animate-none' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
                {mode === 'web-vault' && hasWebVault && (
                  <button
                    type="button"
                    onClick={handleExportEncryptedBackup}
                    className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-xs text-ink-primary hover:border-brand-primary/60"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Export Backup</span>
                  </button>
                )}
                {mode === 'web-vault' && (
                  <button
                    type="button"
                    onClick={lockWallet}
                    className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-xs text-ink-primary hover:border-border-strong"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Lock</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={disconnect}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle px-3 py-2 font-mono text-xs text-semantic-danger hover:border-semantic-danger"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Disconnect</span>
                </button>
              </div>
            </div>

            {pendingTxs.length > 0 && (
              <div
                role="status"
                aria-live="polite"
                className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-sm border border-brand-signal/50 bg-brand-signal-subtle px-3.5 py-2.5 text-xs text-brand-signal"
              >
                <div className="flex items-center gap-2">
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>
                    Confirming {pendingTxs.length} pending transaction
                    {pendingTxs.length === 1 ? '' : 's'}… Balances update automatically once sealed.
                  </span>
                </div>
                {pendingTxs[0] && (
                  <Link
                    href={`/explorer/tx/${encodeURIComponent(pendingTxs[0].txId)}`}
                    prefetch={false}
                    className="inline-flex items-center gap-1 font-mono font-medium underline hover:text-ink-primary"
                  >
                    <span>View tx</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                )}
              </div>
            )}

            {pendingTxs.length === 0 && lastConfirmed && (
              <div
                role="status"
                aria-live="polite"
                className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-sm border border-semantic-ok/40 bg-semantic-ok-subtle px-3.5 py-2 text-xs text-semantic-ok"
              >
                <span>
                  Transaction confirmed
                  {lastConfirmed.blockHeight !== null
                    ? ` in block #${lastConfirmed.blockHeight.toLocaleString()}`
                    : ''}
                  . Portfolio balances refreshed.
                </span>
                <Link
                  href={`/explorer/tx/${encodeURIComponent(lastConfirmed.txId)}`}
                  prefetch={false}
                  className="inline-flex items-center gap-1 font-mono font-medium underline hover:text-ink-primary"
                >
                  <span>View proof</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </Link>
              </div>
            )}

            {backupNotice && (
              <p
                role="status"
                className="mt-4 rounded-sm border border-semantic-ok/40 bg-semantic-ok-subtle px-3.5 py-2 text-xs text-semantic-ok"
              >
                {backupNotice}
              </p>
            )}

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {TESTNET_ASSET_OPTIONS.map((assetMeta) => {
                const raw = balances[assetMeta.symbol];
                const formatted = formatGroupedDecimal(
                  formatAssetAmount(
                    raw,
                    assetMeta.symbol,
                    assetMeta.maxDisplayDecimals
                  )
                );
                return (
                  <div
                    key={assetMeta.symbol}
                    className="rounded-sm border border-hairline bg-void p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-ink-primary">
                        {assetMeta.symbol}
                      </span>
                      <span className="text-xs text-ink-secondary">
                        {assetMeta.name}
                      </span>
                    </div>
                    <p
                      data-testid={
                        assetMeta.symbol === 'ZKO'
                          ? 'wallet-balance-zko'
                          : undefined
                      }
                      className="mt-2 font-mono text-2xl font-semibold tabular-nums text-ink-primary"
                    >
                      {formatted}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <Link
                href="/faucet"
                prefetch={false}
                className="inline-flex items-center gap-1.5 rounded-sm bg-brand-primary px-4 py-2 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
              >
                <Droplets className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Claim Faucet</span>
              </Link>
              <Link
                href="/swap"
                prefetch={false}
                className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-void px-4 py-2 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Swap on AMM</span>
              </Link>
              <Link
                href={`/explorer/address/${encodeURIComponent(account.address)}`}
                prefetch={false}
                className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-void px-4 py-2 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
              >
                <span>View on Explorer</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <WalletSendForm onTransferSubmitted={handleTransferSubmitted} />
            </div>
            <div className="space-y-6 lg:col-span-5">
              <section
                aria-label="Receive address QR"
                className="flex flex-col items-center gap-3 rounded-md border border-hairline bg-surface p-5 text-center shadow-panel sm:flex-row sm:text-left"
              >
                <AddressQrMatrix
                  address={account.address}
                  size={128}
                  label="Receive QR"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h2 className="font-display text-sm font-semibold text-ink-primary">
                    Receive ZKO / USDC
                  </h2>
                  <p className="text-xs leading-relaxed text-ink-secondary">
                    Scan this ISO/IEC 18004 QR code with any phone camera or scanner to copy your
                    Bech32m <code className="font-mono text-ink-primary">zk1…</code> address.
                  </p>
                  <p className="break-all font-mono text-[11px] text-ink-muted">
                    {account.address}
                  </p>
                </div>
              </section>
              <WalletRpcPanel />
            </div>
          </div>

          <WalletActivityTable
            address={account.address}
            refreshTick={activityTick}
          />

          {/* Post-signup 3-wallet switcher & network hub */}
          <section
            aria-label="Wallet Options & Add Zekko Testnet"
            data-testid="post-login-wallet-hub"
            className="rounded-md border border-hairline bg-surface shadow-panel"
          >
            <button
              type="button"
              onClick={() => setSwitcherOpen((prev) => !prev)}
              aria-expanded={switcherOpen}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left sm:px-6"
            >
              <div>
                <h2 className="font-display text-base font-semibold text-ink-primary">
                  Wallet Options &amp; Add Zekko Testnet
                </h2>
                <p className="text-xs text-ink-secondary">
                  Switch wallets or add Zekko Testnet to MetaMask Snap, Native Zekko Wallets, or Browser Wallet anytime.
                </p>
              </div>
              {switcherOpen ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-ink-secondary" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-ink-secondary" aria-hidden="true" />
              )}
            </button>

            {switcherOpen && (
              <div className="space-y-5 border-t border-hairline p-5 sm:p-6">
                <div
                  role="tablist"
                  aria-label="Switch wallet option"
                  className="grid grid-cols-1 gap-1.5 rounded-sm border border-hairline bg-void p-1 sm:grid-cols-3"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={switcherTab === 'metamask-snap'}
                    data-testid="switcher-tab-metamask-snap"
                    onClick={() => setSwitcherTab('metamask-snap')}
                    className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
                      switcherTab === 'metamask-snap'
                        ? 'bg-raised text-ink-primary'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    MetaMask Snap (PQ)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={switcherTab === 'native'}
                    data-testid="switcher-tab-native"
                    onClick={() => setSwitcherTab('native')}
                    className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
                      switcherTab === 'native'
                        ? 'bg-raised text-ink-primary'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    Native Zekko Wallets
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={switcherTab === 'web-vault'}
                    data-testid="switcher-tab-web-vault"
                    onClick={() => setSwitcherTab('web-vault')}
                    className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
                      switcherTab === 'web-vault'
                        ? 'bg-raised text-ink-primary'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    Browser Wallet
                  </button>
                </div>

                {switcherTab === 'metamask-snap' && (
                  <MetaMaskSnapPanel
                    idPrefix="post-login-snap"
                    onConnected={handleExternalWalletConnected}
                  />
                )}

                {switcherTab === 'native' && (
                  <NativeZekkoWalletsPanel
                    idPrefix="post-login-native"
                    onConnected={handleExternalWalletConnected}
                  />
                )}

                {switcherTab === 'web-vault' && (
                  mode === 'web-vault' ? (
                    <div className="space-y-3 rounded-md border border-hairline bg-void p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-sm font-semibold text-ink-primary">
                          Zekko Wallet (this browser)
                        </span>
                        <span className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2 py-0.5 font-mono text-[11px] text-semantic-ok">
                          Active Session
                        </span>
                      </div>
                      <p className="text-xs text-ink-secondary">
                        Currently unlocked for{' '}
                        <code className="font-mono text-ink-primary">
                          {shortenZkAddress(account.address, 12, 8)}
                        </code>
                        . Use <strong className="text-ink-primary">Export Backup</strong>{' '}
                        or <strong className="text-ink-primary">Lock</strong> above anytime.
                      </p>
                    </div>
                  ) : hasWebVault && isLocked && storedBrowserAccount ? (
                    <div className="space-y-4 rounded-md border border-hairline bg-void p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-sm font-semibold text-ink-primary">
                          Zekko Wallet (this browser)
                        </span>
                        <span className="rounded-xs border border-hairline bg-raised px-2 py-0.5 font-mono text-[11px] text-ink-secondary">
                          Locked
                        </span>
                      </div>
                      <p className="font-mono text-xs text-ink-secondary">
                        {shortenZkAddress(storedBrowserAccount.address, 12, 8)}
                      </p>
                      <form
                        onSubmit={(ev) => void handleSwitcherUnlock(ev)}
                        className="flex flex-col gap-2 sm:flex-row"
                      >
                        <label
                          htmlFor="post-login-unlock-passphrase"
                          className="sr-only"
                        >
                          Browser Wallet Password
                        </label>
                        <input
                          id="post-login-unlock-passphrase"
                          type="password"
                          value={switcherUnlockPw}
                          onChange={(ev) => setSwitcherUnlockPw(ev.target.value)}
                          placeholder="Enter browser wallet password"
                          autoComplete="current-password"
                          className="min-w-0 flex-1 rounded-sm border border-hairline bg-surface px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                        />
                        <button
                          type="submit"
                          disabled={isLoading}
                          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-sm bg-brand-primary px-4 py-2 font-mono text-xs font-semibold text-ink-on-brand hover:bg-brand-primary-strong disabled:opacity-50"
                        >
                          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Switch to Browser Wallet</span>
                        </button>
                      </form>
                      {switcherUnlockError && (
                        <p role="alert" className="text-xs text-semantic-danger">
                          {switcherUnlockError}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-md border border-hairline bg-void p-4">
                      <WalletSetupFlow
                        idPrefix="post-login-wallet"
                        compact
                        onComplete={handleExternalWalletConnected}
                      />
                    </div>
                  )
                )}
              </div>
            )}
          </section>
        </div>
      )}

      <div className="mt-10">
        <AddTestnetCard />
      </div>
    </div>
  );
}
