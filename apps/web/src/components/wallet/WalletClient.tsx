// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Download,
  Droplets,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import {
  formatAssetAmount,
  shortenZkAddress,
  useZekko,
  type TestnetHybridScheme,
} from '@zekko/provider';
import { DualSealBadge } from '@/components/layout/DualSealBadge';
import { AddTestnetCard } from '@/components/docs/AddTestnetCard';
import { AddressQrMatrix } from '@/components/explorer/AddressQrMatrix';
import {
  TESTNET_ASSET_OPTIONS,
  formatGroupedDecimal,
} from './walletHelpers';
import { WalletOnboardingPanel } from './WalletOnboardingPanel';
import { WalletSendForm } from './WalletSendForm';
import {
  WalletActivityTable,
  WalletRpcPanel,
} from './WalletRpcAndActivity';

interface PendingSeedBackup {
  readonly seedHex: string;
  readonly address: string;
  readonly scheme: TestnetHybridScheme;
}

export function WalletClient(): React.ReactElement {
  const {
    account,
    mode,
    hasWebVault,
    balances,
    nonce,
    pendingTxs,
    lastConfirmed,
    isLoading,
    rpcReady,
    lockWallet,
    disconnect,
    refreshBalances,
    webVault,
  } = useZekko();

  const [pendingSeed, setPendingSeed] = useState<PendingSeedBackup | null>(null);
  const [revealSeed, setRevealSeed] = useState<boolean>(false);
  const [copiedSeed, setCopiedSeed] = useState<boolean>(false);
  const [savedConfirmed, setSavedConfirmed] = useState<boolean>(false);

  const [copiedZkAddr, setCopiedZkAddr] = useState<boolean>(false);
  const [copiedEthAddr, setCopiedEthAddr] = useState<boolean>(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [activityTick, setActivityTick] = useState<number>(0);

  // Scrub any transient seed hex from component state on unmount
  useEffect(() => {
    return () => {
      setPendingSeed(null);
    };
  }, []);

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

  const handleSeedCreated = useCallback(
    (seedHex: string, address: string, scheme: TestnetHybridScheme): void => {
      setPendingSeed({ seedHex, address, scheme });
      setRevealSeed(false);
      setCopiedSeed(false);
      setSavedConfirmed(false);
    },
    []
  );

  const handleCopySeed = useCallback(async (): Promise<void> => {
    if (!pendingSeed) return;
    try {
      await navigator.clipboard.writeText(pendingSeed.seedHex);
      setCopiedSeed(true);
      window.setTimeout(() => setCopiedSeed(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  }, [pendingSeed]);

  const handleFinishBackup = useCallback((): void => {
    if (!savedConfirmed) return;
    setPendingSeed(null);
    setRevealSeed(false);
    setCopiedSeed(false);
    setSavedConfirmed(false);
  }, [savedConfirmed]);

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

  const handleCopyEthAddress = useCallback(async (): Promise<void> => {
    if (!account?.ethAddress) return;
    try {
      await navigator.clipboard.writeText(account.ethAddress);
      setCopiedEthAddr(true);
      window.setTimeout(() => setCopiedEthAddr(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }, [account]);

  const handleExportEncryptedBackup = useCallback((): void => {
    if (!account) return;
    try {
      const json = webVault.exportEncryptedBackup();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `zekko-vault-${account.address.slice(0, 12)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setBackupNotice(
        'Encrypted vault JSON backup downloaded. Keep it alongside your passphrase.'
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

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-14">
      <div className="mb-8 flex flex-col gap-4 border-b border-hairline pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-3 inline-flex items-center gap-2 rounded-xs border border-brand-primary/40 bg-brand-primary-subtle px-2.5 py-1 font-mono text-xs font-medium text-brand-primary">
            <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Post-Quantum Web Wallet</span>
          </div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
            Hybrid Wallet
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-secondary sm:text-base">
            Create or unlock a local AES-256-GCM Web Vault, or connect the Zekko
            Chrome Extension to sign NIST FIPS 204 ML-DSA hybrid transfers
            entirely on your device.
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

      {pendingSeed ? (
        <section
          aria-labelledby="seed-backup-heading"
          className="mx-auto max-w-2xl rounded-md border border-brand-signal/50 bg-surface p-6 shadow-panel sm:p-8"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert
              className="mt-0.5 h-6 w-6 shrink-0 text-brand-signal"
              aria-hidden="true"
            />
            <div>
              <h2
                id="seed-backup-heading"
                className="font-display text-xl font-semibold text-ink-primary"
              >
                Save Your One-Time Recovery Seed
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                This 32-byte (64-character hex) seed deterministically derives
                your hybrid wallet keypair for{' '}
                <code className="text-ink-primary">
                  {shortenZkAddress(pendingSeed.address, 10, 8)}
                </code>
                . It is cleared from screen memory once you continue and is
                never sent over the network.
              </p>
            </div>
          </div>

          <div className="mt-5 rounded-md border border-hairline bg-void p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-ink-secondary">
                64-Hex Recovery Seed ({pendingSeed.scheme})
              </span>
              <button
                type="button"
                onClick={() => setRevealSeed((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
              >
                {revealSeed ? (
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{revealSeed ? 'Hide' : 'Reveal'}</span>
              </button>
            </div>
            <p className="break-all rounded-sm border border-hairline bg-surface px-3 py-3 font-mono text-sm tabular-nums text-ink-primary">
              {revealSeed
                ? pendingSeed.seedHex
                : '••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••'}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleCopySeed()}
                className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-xs font-medium text-ink-primary hover:border-brand-primary/60"
              >
                {copiedSeed ? (
                  <Check
                    className="h-3.5 w-3.5 text-semantic-ok"
                    aria-hidden="true"
                  />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedSeed ? 'Seed Copied' : 'Copy Seed Hex'}</span>
              </button>
              <button
                type="button"
                onClick={handleExportEncryptedBackup}
                className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-xs font-medium text-ink-primary hover:border-brand-primary/60"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download Encrypted JSON</span>
              </button>
            </div>
          </div>

          <label className="mt-5 flex cursor-pointer items-start gap-2.5 rounded-sm border border-hairline bg-void p-3.5 text-xs leading-relaxed text-ink-primary">
            <input
              type="checkbox"
              checked={savedConfirmed}
              onChange={(ev) => setSavedConfirmed(ev.target.checked)}
              className="mt-0.5 h-4 w-4 accent-brand-primary"
            />
            <span>
              I saved my recovery seed securely offline and understand that
              losing both my seed and encrypted vault passphrase permanently
              locks this wallet.
            </span>
          </label>

          <button
            type="button"
            disabled={!savedConfirmed}
            onClick={handleFinishBackup}
            className="mt-5 inline-flex w-full items-center justify-center rounded-sm bg-brand-primary px-5 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
          >
            Continue to Wallet Dashboard
          </button>
        </section>
      ) : !account ? (
        <WalletOnboardingPanel onSeedCreated={handleSeedCreated} />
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
                    {mode === 'extension'
                      ? 'Chrome Extension (window.zekko)'
                      : 'Encrypted Web Vault'}
                  </span>
                  <DualSealBadge scheme={account.scheme} compact />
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

                {account.ethAddress && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                    <span className="font-medium">EVM Binding:</span>
                    <code className="break-all font-mono tabular-nums text-ink-primary">
                      {account.ethAddress}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyEthAddress()}
                      aria-label="Copy EVM 0x address"
                      className="inline-flex shrink-0 items-center gap-1 rounded-xs border border-hairline bg-raised px-2 py-0.5 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                    >
                      {copiedEthAddr ? (
                        <Check
                          className="h-3 w-3 text-semantic-ok"
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{copiedEthAddr ? 'Copied' : 'Copy 0x'}</span>
                    </button>
                  </div>
                )}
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
                        assetMeta.symbol === 'tZKO'
                          ? 'wallet-balance-tzko'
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
                    Receive tZKO / tUSDC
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
        </div>
      )}

      <div className="mt-10">
        <AddTestnetCard />
      </div>
    </div>
  );
}
