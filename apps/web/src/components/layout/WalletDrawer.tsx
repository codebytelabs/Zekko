// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  Copy,
  Download,
  Droplets,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Settings,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  TESTNET_ONLY_WALLET_WARNING,
  formatAssetAmount,
  shortenZkAddress,
  splitMnemonicWords,
  useZekko,
} from '@zekko/provider';
import { useAppShell } from './AppProviders';
import {
  downloadJsonFile,
  formatGroupedDecimal,
} from '@/components/wallet/walletHelpers';
import { TechnicalDetailsDisclosure } from '@/components/wallet/TechnicalDetailsDisclosure';
import { RecoveryWordsGrid } from '@/components/wallet/RecoveryWordsGrid';
import {
  WalletSetupFlow,
  type RestoreMethod,
} from '@/components/wallet/WalletSetupFlow';

type DrawerTab = 'web-vault' | 'extension';

export function WalletDrawer(): React.ReactElement | null {
  const { isWalletDrawerOpen, closeWalletDrawer, resetOnboarding, markOnboardingStep } =
    useAppShell();
  const {
    account,
    mode,
    hasExtension,
    hasWebVault,
    isLocked,
    balances,
    nonce,
    pendingTxs,
    lastConfirmed,
    isLoading,
    error,
    clearError,
    connectExtension,
    unlockWebWallet,
    revealMnemonic,
    lockWallet,
    disconnect,
    refreshBalances,
    webVault,
  } = useZekko();

  const [tab, setTab] = useState<DrawerTab>('web-vault');
  const [passphrase, setPassphrase] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedAddr, setCopiedAddr] = useState<boolean>(false);
  const [confirmRemove, setConfirmRemove] = useState<boolean>(false);
  const [holdingReadyStep, setHoldingReadyStep] = useState<boolean>(false);
  const [showRestoreExisting, setShowRestoreExisting] = useState<boolean>(false);
  const [restoreMethod, setRestoreMethod] = useState<RestoreMethod>('mnemonic');

  // Drawer Settings: Show recovery words (never persisted, cleared on hide/close/lock)
  const [showRevealPrompt, setShowRevealPrompt] = useState<boolean>(false);
  const [revealPassword, setRevealPassword] = useState<string>('');
  const [revealedWords, setRevealedWords] = useState<string[] | null>(null);
  const [revealBusy, setRevealBusy] = useState<boolean>(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);

  const clearSensitiveDrawerState = useCallback((): void => {
    setPassphrase('');
    setRevealPassword('');
    setRevealedWords(null);
    setRevealError(null);
    setShowRevealPrompt(false);
    setConfirmRemove(false);
    setBackupNotice(null);
  }, []);

  // Wipe revealed mnemonic & passwords whenever drawer closes
  useEffect(() => {
    if (!isWalletDrawerOpen) {
      clearSensitiveDrawerState();
      setHoldingReadyStep(false);
      setShowRestoreExisting(false);
    }
  }, [isWalletDrawerOpen, clearSensitiveDrawerState]);

  // Wipe revealed mnemonic & passwords if wallet locks or disconnects
  useEffect(() => {
    if (!account) {
      setRevealPassword('');
      setRevealedWords(null);
      setRevealError(null);
      setShowRevealPrompt(false);
      setConfirmRemove(false);
    }
  }, [account]);

  useEffect(() => {
    if (!isWalletDrawerOpen) return;
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        closeWalletDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isWalletDrawerOpen, closeWalletDrawer]);

  const handleCopyAddress = useCallback(async (): Promise<void> => {
    if (!account) return;
    try {
      await navigator.clipboard.writeText(account.address);
      setCopiedAddr(true);
      window.setTimeout(() => setCopiedAddr(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }, [account]);

  const handleUnlockSubmit = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();
      if (!passphrase) {
        setLocalError('Enter your wallet password to unlock.');
        return;
      }
      try {
        await unlockWebWallet(passphrase);
        setPassphrase('');
        markOnboardingStep('wallet');
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to unlock wallet.'
        );
      }
    },
    [passphrase, unlockWebWallet, clearError, markOnboardingStep]
  );

  const handleConnectExtension = useCallback(async (): Promise<void> => {
    setLocalError(null);
    clearError();
    try {
      await connectExtension();
      markOnboardingStep('wallet');
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Unable to connect Chrome Extension.'
      );
    }
  }, [connectExtension, clearError, markOnboardingStep]);

  const handleExportBackup = useCallback((): void => {
    if (!account) return;
    try {
      const json = webVault.exportEncryptedBackup();
      downloadJsonFile(`zekko-wallet-${account.address.slice(0, 12)}.json`, json);
      setBackupNotice('Encrypted backup downloaded.');
      window.setTimeout(() => setBackupNotice(null), 4000);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to export encrypted backup.'
      );
    }
  }, [account, webVault]);

  const handleRevealSubmit = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setRevealError(null);
      if (!revealPassword) {
        setRevealError('Enter your wallet password to show recovery words.');
        return;
      }
      setRevealBusy(true);
      try {
        const phrase = await revealMnemonic(revealPassword);
        setRevealPassword('');
        setRevealedWords(splitMnemonicWords(phrase));
      } catch (err) {
        setRevealError(
          err instanceof Error ? err.message : 'Incorrect wallet password.'
        );
      } finally {
        setRevealBusy(false);
      }
    },
    [revealPassword, revealMnemonic]
  );

  const handleHideRevealedWords = useCallback((): void => {
    setRevealedWords(null);
    setRevealPassword('');
    setRevealError(null);
    setShowRevealPrompt(false);
  }, []);

  const handleLock = useCallback((): void => {
    clearSensitiveDrawerState();
    lockWallet();
  }, [clearSensitiveDrawerState, lockWallet]);

  const handleRemoveWallet = useCallback((): void => {
    clearSensitiveDrawerState();
    webVault.clearVault();
    disconnect();
    resetOnboarding();
    setLocalError(null);
  }, [clearSensitiveDrawerState, webVault, disconnect, resetOnboarding]);

  const handleSetupComplete = useCallback((): void => {
    setShowRestoreExisting(false);
    setHoldingReadyStep(false);
    setLocalError(null);
    markOnboardingStep('wallet');
  }, [markOnboardingStep]);

  if (!isWalletDrawerOpen) return null;

  const storedAccount = !account && hasWebVault ? webVault.getStoredAccount() : null;
  const activeError = localError ?? error;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close wallet drawer"
        onClick={closeWalletDrawer}
        className="fixed inset-0 bg-void/80"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Zekko Wallet"
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-hairline bg-surface text-ink-primary shadow-panel"
      >
        <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Wallet className="h-5 w-5 text-brand-primary" aria-hidden="true" />
            <h2 className="font-display text-lg font-semibold">
              {account && !holdingReadyStep ? 'Zekko Wallet' : 'Connect Zekko Wallet'}
            </h2>
          </div>
          <button
            type="button"
            onClick={closeWalletDrawer}
            aria-label="Close wallet drawer"
            className="rounded-sm border border-hairline bg-raised p-1.5 text-ink-secondary hover:text-ink-primary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5">
          {activeError && account && !holdingReadyStep && (
            <div
              role="alert"
              className="mb-4 flex items-start justify-between gap-2 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3 text-xs text-semantic-danger"
            >
              <span>{activeError}</span>
              <button
                type="button"
                onClick={() => {
                  setLocalError(null);
                  clearError();
                }}
                aria-label="Dismiss error"
                className="shrink-0 rounded-xs p-0.5 hover:bg-void/20"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {account && !holdingReadyStep ? (
            <div className="space-y-5">
              <div className="rounded-md border border-hairline bg-raised p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-ink-secondary">
                    {mode === 'extension'
                      ? 'Chrome Extension (window.zekko)'
                      : 'Zekko Wallet (this browser)'}
                  </span>
                  <span className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2 py-0.5 font-mono text-xs text-semantic-ok">
                    Active
                  </span>
                </div>

                {account.label && (
                  <p className="mt-2 text-sm font-semibold text-ink-primary">
                    {account.label}
                  </p>
                )}

                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-sm font-medium tabular-nums text-ink-primary">
                    {shortenZkAddress(account.address, 12, 8)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyAddress()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xs border border-hairline bg-surface px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                  >
                    {copiedAddr ? (
                      <Check
                        className="h-3.5 w-3.5 text-semantic-ok"
                        aria-hidden="true"
                      />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedAddr ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <p className="mt-1.5 break-all font-mono text-xs text-ink-secondary">
                  {account.address}
                </p>

                <div className="mt-3">
                  <TechnicalDetailsDisclosure account={account} compact />
                </div>
              </div>

              <div className="rounded-md border border-hairline bg-void p-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-ink-primary">
                    Testnet Balances
                  </h3>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => void refreshBalances()}
                    className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${isLoading ? 'animate-spin motion-reduce:animate-none' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Refresh</span>
                  </button>
                </div>

                {pendingTxs.length > 0 && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="mt-3 flex items-center gap-2 rounded-xs border border-brand-signal/40 bg-brand-signal-subtle px-2.5 py-1.5 font-mono text-xs text-brand-signal"
                  >
                    <Loader2
                      className="h-3 w-3 shrink-0 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <span>
                      Confirming {pendingTxs.length} pending transaction
                      {pendingTxs.length === 1 ? '' : 's'}…
                    </span>
                  </div>
                )}

                {pendingTxs.length === 0 && lastConfirmed && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="mt-3 flex items-center gap-2 rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2.5 py-1.5 font-mono text-xs text-semantic-ok"
                  >
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>
                      Confirmed
                      {lastConfirmed.blockHeight !== null
                        ? ` in block #${lastConfirmed.blockHeight.toLocaleString()}`
                        : ''}
                    </span>
                  </div>
                )}

                <dl className="mt-3 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-hairline pb-2">
                    <dt className="font-mono text-xs text-ink-secondary">ZKO</dt>
                    <dd
                      data-testid="drawer-balance-zko"
                      className="font-mono text-sm font-semibold tabular-nums text-ink-primary"
                    >
                      {formatGroupedDecimal(formatAssetAmount(balances.ZKO, 'ZKO', 4))} ZKO
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-hairline pb-2">
                    <dt className="font-mono text-xs text-ink-secondary">USDC</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-ink-primary">
                      {formatGroupedDecimal(formatAssetAmount(balances.USDC, 'USDC', 2))} USDC
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-hairline pb-2">
                    <dt className="font-mono text-xs text-ink-secondary">WBTC</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-ink-primary">
                      {formatAssetAmount(balances.WBTC, 'WBTC', 6)} WBTC
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="font-mono text-xs text-ink-secondary">
                      Account Nonce
                    </dt>
                    <dd className="font-mono text-xs tabular-nums text-ink-secondary">
                      {nonce}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <Link
                  href="/faucet"
                  prefetch={false}
                  onClick={closeWalletDrawer}
                  className="inline-flex items-center justify-center gap-1.5 rounded-sm bg-brand-primary px-3 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
                >
                  <Droplets className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Claim Faucet</span>
                </Link>
                <Link
                  href="/wallet"
                  prefetch={false}
                  onClick={closeWalletDrawer}
                  className="inline-flex items-center justify-center gap-1.5 rounded-sm border border-hairline bg-raised px-3 py-2.5 font-mono text-xs font-semibold text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Wallet</span>
                </Link>
              </div>

              {mode === 'web-vault' && (
                <section
                  aria-label="Wallet Settings"
                  className="space-y-3 rounded-md border border-hairline bg-raised p-4"
                >
                  <div className="flex items-center gap-2">
                    <Settings className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                    <h3 className="font-display text-sm font-semibold text-ink-primary">
                      Wallet Settings
                    </h3>
                  </div>

                  {backupNotice && (
                    <p
                      role="status"
                      className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2.5 py-1.5 text-xs text-semantic-ok"
                    >
                      {backupNotice}
                    </p>
                  )}

                  {!showRevealPrompt && !revealedWords && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowRevealPrompt(true);
                        setRevealError(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-sm border border-hairline bg-surface px-3 py-2 text-left font-mono text-xs text-ink-primary hover:border-brand-primary/60"
                    >
                      <Eye className="h-3.5 w-3.5 shrink-0 text-brand-primary" aria-hidden="true" />
                      <span>Show recovery words</span>
                    </button>
                  )}

                  {showRevealPrompt && !revealedWords && (
                    <form
                      onSubmit={(ev) => void handleRevealSubmit(ev)}
                      className="space-y-2.5 rounded-sm border border-hairline bg-void p-3"
                    >
                      <label
                        htmlFor="drawer-reveal-password"
                        className="block text-xs font-medium text-ink-secondary"
                      >
                        Enter Wallet Password
                      </label>
                      <input
                        id="drawer-reveal-password"
                        type="password"
                        value={revealPassword}
                        onChange={(ev) => setRevealPassword(ev.target.value)}
                        placeholder="Wallet password"
                        autoComplete="current-password"
                        className="w-full rounded-sm border border-hairline bg-surface px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                      />
                      {revealError && (
                        <p role="alert" className="text-xs text-semantic-danger">
                          {revealError}
                        </p>
                      )}
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={revealBusy}
                          className="flex-1 rounded-xs bg-brand-primary px-3 py-1.5 font-mono text-xs font-semibold text-ink-on-brand disabled:opacity-50"
                        >
                          {revealBusy ? 'Verifying...' : 'Show words'}
                        </button>
                        <button
                          type="button"
                          onClick={handleHideRevealedWords}
                          className="rounded-xs border border-hairline bg-raised px-3 py-1.5 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {revealedWords && (
                    <div className="space-y-2.5 rounded-sm border border-brand-signal/40 bg-void p-3">
                      <RecoveryWordsGrid
                        words={revealedWords}
                        defaultRevealed
                        testId="drawer-revealed-words-grid"
                      />
                      <button
                        type="button"
                        onClick={handleHideRevealedWords}
                        className="w-full rounded-xs border border-hairline bg-raised px-3 py-1.5 font-mono text-xs font-medium text-ink-primary hover:border-brand-primary/60"
                      >
                        Hide &amp; clear words
                      </button>
                    </div>
                  )}

                  {hasWebVault && (
                    <button
                      type="button"
                      onClick={handleExportBackup}
                      className="flex w-full items-center gap-2 rounded-sm border border-hairline bg-surface px-3 py-2 text-left font-mono text-xs text-ink-primary hover:border-brand-primary/60"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                      <span>Export encrypted backup</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleLock}
                    className="flex w-full items-center gap-2 rounded-sm border border-hairline bg-surface px-3 py-2 text-left font-mono text-xs text-ink-primary hover:border-border-strong"
                  >
                    <Lock className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                    <span>Lock wallet</span>
                  </button>

                  {!confirmRemove ? (
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(true)}
                      className="flex w-full items-center gap-2 rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle px-3 py-2 text-left font-mono text-xs text-semantic-danger hover:border-semantic-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Remove wallet from this browser</span>
                    </button>
                  ) : (
                    <div
                      role="alertdialog"
                      aria-label="Confirm remove wallet"
                      className="space-y-2.5 rounded-sm border border-semantic-danger/60 bg-semantic-danger-subtle p-3 text-xs"
                    >
                      <p className="leading-relaxed text-ink-primary">
                        This permanently removes your encrypted wallet from this
                        browser. Make sure you have your 24 recovery words saved —
                        without them, any funds in this wallet are gone.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleRemoveWallet}
                          className="rounded-xs bg-semantic-danger px-3 py-1.5 font-mono text-xs font-semibold text-white"
                        >
                          Remove Wallet
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemove(false)}
                          className="rounded-xs border border-hairline bg-raised px-3 py-1.5 font-mono text-xs text-ink-primary"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              )}

              {mode === 'extension' && (
                <div className="border-t border-hairline pt-4">
                  <button
                    type="button"
                    onClick={disconnect}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle px-3 py-2 font-mono text-xs text-semantic-danger hover:border-semantic-danger"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Disconnect</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              <div
                role="note"
                className="rounded-sm border border-brand-signal/50 bg-brand-signal-subtle p-3 text-xs leading-relaxed text-ink-primary"
              >
                {TESTNET_ONLY_WALLET_WARNING}
              </div>

              <div
                role="tablist"
                aria-label="Wallet connection method"
                className="grid grid-cols-2 gap-1.5 rounded-sm border border-hairline bg-void p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'web-vault'}
                  onClick={() => {
                    setTab('web-vault');
                    setLocalError(null);
                  }}
                  className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
                    tab === 'web-vault'
                      ? 'bg-raised text-ink-primary'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Zekko Wallet (this browser)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'extension'}
                  onClick={() => {
                    setTab('extension');
                    setLocalError(null);
                  }}
                  className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
                    tab === 'extension'
                      ? 'bg-raised text-ink-primary'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Extension (window.zekko)
                </button>
              </div>

              {tab === 'web-vault' ? (
                hasWebVault && isLocked && storedAccount && !showRestoreExisting ? (
                  <div className="space-y-4">
                    {activeError && (
                      <div
                        role="alert"
                        className="rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3 text-xs text-semantic-danger"
                      >
                        {activeError}
                      </div>
                    )}

                    <div className="rounded-md border border-hairline bg-raised p-4">
                      <div className="font-mono text-xs text-ink-secondary">
                        Wallet Locked
                      </div>
                      {storedAccount.label && (
                        <div className="mt-1 text-sm font-semibold text-ink-primary">
                          {storedAccount.label}
                        </div>
                      )}
                      <div className="mt-1 font-mono text-sm font-medium text-ink-primary">
                        {shortenZkAddress(storedAccount.address, 10, 8)}
                      </div>
                    </div>

                    <form
                      onSubmit={(ev) => void handleUnlockSubmit(ev)}
                      className="space-y-3"
                    >
                      <div>
                        <label
                          htmlFor="drawer-unlock-passphrase"
                          className="block text-xs font-medium text-ink-secondary"
                        >
                          Wallet Password
                        </label>
                        <input
                          id="drawer-unlock-passphrase"
                          type="password"
                          value={passphrase}
                          onChange={(ev) => setPassphrase(ev.target.value)}
                          placeholder="Enter your wallet password"
                          autoComplete="current-password"
                          className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isLoading}
                        className="w-full rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
                      >
                        {isLoading ? 'Unlocking Wallet...' : 'Unlock Wallet'}
                      </button>
                    </form>

                    <div className="space-y-2 border-t border-hairline pt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setRestoreMethod('mnemonic');
                          setShowRestoreExisting(true);
                          setLocalError(null);
                        }}
                        className="block font-mono text-xs text-ink-secondary underline hover:text-ink-primary"
                      >
                        Restore with 24 recovery words
                      </button>

                      {!confirmRemove ? (
                        <button
                          type="button"
                          onClick={() => setConfirmRemove(true)}
                          className="block font-mono text-xs text-ink-secondary underline hover:text-semantic-danger"
                        >
                          Remove wallet from this browser
                        </button>
                      ) : (
                        <div className="rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle p-3 text-xs">
                          <p className="text-ink-primary">
                            This permanently deletes the encrypted wallet from this
                            browser. Make sure you have your 24 recovery words saved
                            first.
                          </p>
                          <div className="mt-2.5 flex gap-2">
                            <button
                              type="button"
                              onClick={handleRemoveWallet}
                              className="rounded-xs bg-semantic-danger px-2.5 py-1 font-mono text-xs font-semibold text-white"
                            >
                              Remove Wallet
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemove(false)}
                              className="rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-primary"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <WalletSetupFlow
                    idPrefix="drawer"
                    compact
                    initialMode={showRestoreExisting ? 'restore' : 'create'}
                    initialRestoreMethod={restoreMethod}
                    onComplete={handleSetupComplete}
                    onCreatingChange={setHoldingReadyStep}
                    {...(showRestoreExisting && hasWebVault && isLocked
                      ? {
                          onBackToUnlock: () => {
                            setShowRestoreExisting(false);
                            setLocalError(null);
                          },
                        }
                      : {})}
                  />
                )
              ) : (
                <div className="space-y-4">
                  {activeError && (
                    <div
                      role="alert"
                      className="rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3 text-xs text-semantic-danger"
                    >
                      {activeError}
                    </div>
                  )}

                  <div className="rounded-md border border-hairline bg-raised p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-ink-primary">
                        window.zekko Provider
                      </span>
                      <span
                        className={`rounded-xs border px-2 py-0.5 font-mono text-xs ${
                          hasExtension
                            ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                            : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                        }`}
                      >
                        {hasExtension ? 'Detected' : 'Not Detected'}
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                      {hasExtension
                        ? 'Zekko Chrome Extension is installed. Approve the connection prompt in your extension popup to link your zk1 address.'
                        : 'No window.zekko extension provider was found in this browser tab. Switch to Zekko Wallet (this browser) for instant zero-install testnet access, or load the developer preview extension.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={isLoading || !hasExtension}
                    onClick={() => void handleConnectExtension()}
                    className="w-full rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isLoading
                      ? 'Awaiting Extension Approval...'
                      : 'Connect Chrome Extension'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
