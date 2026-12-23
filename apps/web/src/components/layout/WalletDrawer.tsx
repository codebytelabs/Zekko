// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  Copy,
  Droplets,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Wallet,
  X,
} from 'lucide-react';
import {
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  NEW_VAULT_PASSPHRASE_GUIDANCE,
  TESTNET_ONLY_WALLET_WARNING,
  countCodePoints,
  formatAssetAmount,
  shortenZkAddress,
  useZekko,
  validateNewVaultPassphrase,
  type TestnetHybridScheme,
} from '@zekko/provider';
import { useAppShell } from './AppProviders';
import { DualSealBadge } from './DualSealBadge';
import { formatGroupedDecimal } from '@/components/wallet/walletHelpers';

type DrawerTab = 'web-vault' | 'extension';
type VaultFormMode = 'create' | 'import';

const HYBRID_SCHEME_OPTIONS: readonly {
  value: TestnetHybridScheme;
  label: string;
  detail: string;
}[] = [
  {
    value: 'hybrid-ed25519-mldsa65',
    label: 'Ed25519 + ML-DSA-65 (Recommended)',
    detail: 'NIST Cat 3, 1,984 B public key, 3,373 B signature',
  },
  {
    value: 'hybrid-secp256k1-mldsa65',
    label: 'secp256k1 + ML-DSA-65 (EVM-Compatible)',
    detail: 'Derives 0x address + zk1 address, 3,373 B signature',
  },
  {
    value: 'hybrid-ed25519-mldsa87',
    label: 'Ed25519 + ML-DSA-87 (Cat 5 Maximum)',
    detail: 'NIST Cat 5, 4,691 B hybrid signature',
  },
  {
    value: 'hybrid-secp256k1-mldsa87',
    label: 'secp256k1 + ML-DSA-87 (EVM Cat 5)',
    detail: 'NIST Cat 5 with EVM key binding',
  },
];

export function WalletDrawer(): React.ReactElement | null {
  const { isWalletDrawerOpen, closeWalletDrawer, resetOnboarding } = useAppShell();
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
    createWebWallet,
    importWebWallet,
    unlockWebWallet,
    lockWallet,
    disconnect,
    refreshBalances,
    webVault,
  } = useZekko();

  const [tab, setTab] = useState<DrawerTab>('web-vault');
  const [vaultFormMode, setVaultFormMode] = useState<VaultFormMode>('create');
  const [passphrase, setPassphrase] = useState<string>('');
  const [seedHex, setSeedHex] = useState<string>('');
  const [scheme, setScheme] = useState<TestnetHybridScheme>(
    'hybrid-ed25519-mldsa65'
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedAddr, setCopiedAddr] = useState<boolean>(false);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);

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
        setLocalError('Enter your vault passphrase to unlock.');
        return;
      }
      try {
        await unlockWebWallet(passphrase);
        setPassphrase('');
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to unlock Web Vault.'
        );
      }
    },
    [passphrase, unlockWebWallet, clearError]
  );

  const handleCreateOrImport = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();
      const passphraseError = validateNewVaultPassphrase(passphrase);
      if (passphraseError !== null) {
        setLocalError(passphraseError);
        return;
      }
      try {
        if (vaultFormMode === 'create') {
          await createWebWallet(passphrase, scheme);
        } else {
          await importWebWallet(seedHex, passphrase, scheme);
        }
        setPassphrase('');
        setSeedHex('');
      } catch (err) {
        setLocalError(
          err instanceof Error
            ? err.message
            : 'Failed to initialize Web Vault.'
        );
      }
    },
    [
      passphrase,
      seedHex,
      scheme,
      vaultFormMode,
      createWebWallet,
      importWebWallet,
      clearError,
    ]
  );

  const handleConnectExtension = useCallback(async (): Promise<void> => {
    setLocalError(null);
    clearError();
    try {
      await connectExtension();
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Unable to connect Chrome Extension.'
      );
    }
  }, [connectExtension, clearError]);

  const handleResetVault = useCallback((): void => {
    webVault.clearVault();
    disconnect();
    resetOnboarding();
    setConfirmReset(false);
    setPassphrase('');
    setLocalError(null);
  }, [webVault, disconnect, resetOnboarding]);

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
        aria-label="Zekko Post-Quantum Wallet Connector"
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-hairline bg-surface text-ink-primary shadow-panel"
      >
        <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Wallet className="h-5 w-5 text-brand-primary" aria-hidden="true" />
            <h2 className="font-display text-lg font-semibold">
              {account ? 'Connected PQ Wallet' : 'Connect Zekko Wallet'}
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
          {activeError && (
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

          {account ? (
            <div className="space-y-5">
              <div className="rounded-md border border-hairline bg-raised p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-ink-secondary">
                    {mode === 'extension'
                      ? 'Chrome Extension (window.zekko)'
                      : 'Encrypted Browser Web Vault'}
                  </span>
                  <span className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2 py-0.5 font-mono text-xs text-semantic-ok">
                    Active
                  </span>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2">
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

                {account.ethAddress && (
                  <p className="mt-2 font-mono text-xs text-ink-secondary">
                    EVM Key Binding: {account.ethAddress}
                  </p>
                )}

                <div className="mt-3">
                  <DualSealBadge scheme={account.scheme} compact />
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
                  <span>Open Web Wallet</span>
                </Link>
              </div>

              <div className="flex items-center gap-2.5 border-t border-hairline pt-4">
                {mode === 'web-vault' && (
                  <button
                    type="button"
                    onClick={lockWallet}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-xs text-ink-primary hover:border-border-strong"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Lock Vault</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={disconnect}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle px-3 py-2 font-mono text-xs text-semantic-danger hover:border-semantic-danger"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Disconnect</span>
                </button>
              </div>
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
                  onClick={() => setTab('web-vault')}
                  className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
                    tab === 'web-vault'
                      ? 'bg-raised text-ink-primary'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Built-In Web Vault
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'extension'}
                  onClick={() => setTab('extension')}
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
                hasWebVault && isLocked && storedAccount ? (
                  <div className="space-y-4">
                    <div className="rounded-md border border-hairline bg-raised p-4">
                      <div className="font-mono text-xs text-ink-secondary">
                        Stored Encrypted Vault Found
                      </div>
                      <div className="mt-1 font-mono text-sm font-medium text-ink-primary">
                        {shortenZkAddress(storedAccount.address, 10, 8)}
                      </div>
                      <div className="mt-1 font-mono text-xs text-ink-secondary">
                        {storedAccount.scheme}
                      </div>
                    </div>

                    <form
                      onSubmit={(ev) => void handleUnlockSubmit(ev)}
                      className="space-y-3"
                    >
                      <div>
                        <label
                          htmlFor="zekko-unlock-passphrase"
                          className="block text-xs font-medium text-ink-secondary"
                        >
                          Vault Passphrase
                        </label>
                        <input
                          id="zekko-unlock-passphrase"
                          type="password"
                          value={passphrase}
                          onChange={(ev) => setPassphrase(ev.target.value)}
                          placeholder="Enter passphrase to decrypt AES-256-GCM vault"
                          autoComplete="current-password"
                          className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isLoading}
                        className="w-full rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
                      >
                        {isLoading ? 'Decrypting Vault...' : 'Unlock Web Vault'}
                      </button>
                    </form>

                    <div className="border-t border-hairline pt-3">
                      {!confirmReset ? (
                        <button
                          type="button"
                          onClick={() => setConfirmReset(true)}
                          className="font-mono text-xs text-ink-secondary underline hover:text-semantic-danger"
                        >
                          Replace or clear stored vault
                        </button>
                      ) : (
                        <div className="rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle p-3 text-xs">
                          <p className="text-ink-primary">
                            This permanently deletes the encrypted vault from
                            localStorage. Ensure you exported a backup first.
                          </p>
                          <div className="mt-2.5 flex gap-2">
                            <button
                              type="button"
                              onClick={handleResetVault}
                              className="rounded-xs bg-semantic-danger px-2.5 py-1 font-mono text-xs font-semibold text-white"
                            >
                              Delete Stored Vault
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmReset(false)}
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
                  <div className="space-y-4">
                    <p className="text-xs leading-relaxed text-ink-secondary">
                      Generate or derive an Ed25519 + NIST FIPS 204 ML-DSA-65
                      hybrid keypair locally in browser WebAssembly. Keys are
                      encrypted with PBKDF2 (600,000 iterations) and AES-256-GCM
                      and never leave your device.
                    </p>

                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setVaultFormMode('create')}
                        className={`flex-1 rounded-xs border px-3 py-1.5 font-mono text-xs ${
                          vaultFormMode === 'create'
                            ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                            : 'border-hairline bg-raised text-ink-secondary'
                        }`}
                      >
                        Create New Wallet
                      </button>
                      <button
                        type="button"
                        onClick={() => setVaultFormMode('import')}
                        className={`flex-1 rounded-xs border px-3 py-1.5 font-mono text-xs ${
                          vaultFormMode === 'import'
                            ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                            : 'border-hairline bg-raised text-ink-secondary'
                        }`}
                      >
                        Import 32-Byte Seed
                      </button>
                    </div>

                    <form
                      onSubmit={(ev) => void handleCreateOrImport(ev)}
                      className="space-y-3.5"
                    >
                      {vaultFormMode === 'import' && (
                        <div>
                          <label
                            htmlFor="zekko-seed-hex"
                            className="block text-xs font-medium text-ink-secondary"
                          >
                            64-Char Hex Seed (32 bytes)
                          </label>
                          <input
                            id="zekko-seed-hex"
                            type="text"
                            value={seedHex}
                            onChange={(ev) => setSeedHex(ev.target.value)}
                            placeholder="0x..."
                            className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
                          />
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="zekko-scheme-select"
                          className="block text-xs font-medium text-ink-secondary"
                        >
                          Hybrid Signature Scheme
                        </label>
                        <select
                          id="zekko-scheme-select"
                          value={scheme}
                          onChange={(ev) =>
                            setScheme(ev.target.value as TestnetHybridScheme)
                          }
                          className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 font-mono text-xs text-ink-primary"
                        >
                          {HYBRID_SCHEME_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <p className="mt-1 font-mono text-xs text-ink-secondary">
                          {
                            HYBRID_SCHEME_OPTIONS.find(
                              (opt) => opt.value === scheme
                            )?.detail
                          }
                        </p>
                      </div>

                      <div>
                        <label
                          htmlFor="zekko-new-passphrase"
                          className="block text-xs font-medium text-ink-secondary"
                        >
                          Encryption Passphrase
                        </label>
                        <input
                          id="zekko-new-passphrase"
                          type="password"
                          value={passphrase}
                          onChange={(ev) => setPassphrase(ev.target.value)}
                          placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters (spaces allowed)`}
                          autoComplete="new-password"
                          aria-describedby="zekko-new-passphrase-help"
                          className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                        />
                        <p
                          id="zekko-new-passphrase-help"
                          className="mt-1.5 text-xs leading-relaxed text-ink-secondary"
                        >
                          {NEW_VAULT_PASSPHRASE_GUIDANCE} ({countCodePoints(passphrase)}/
                          {MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters)
                        </p>
                      </div>

                      <button
                        type="submit"
                        disabled={isLoading}
                        className="w-full rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
                      >
                        {isLoading
                          ? 'Generating FIPS 204 Keypair...'
                          : vaultFormMode === 'create'
                            ? 'Create Quantum-Safe Wallet'
                            : 'Derive and Encrypt Wallet'}
                      </button>
                    </form>
                  </div>
                )
              ) : (
                <div className="space-y-4">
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
                        : 'No window.zekko extension provider was found in this browser tab. You can switch to the Built-In Web Vault tab for instant zero-install testnet access, or load the MV3 extension from apps/wallet-extension.'}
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
