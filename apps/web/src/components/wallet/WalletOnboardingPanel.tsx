// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  KeyRound,
  Lock,
  ShieldCheck,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  NEW_VAULT_PASSPHRASE_GUIDANCE,
  TESTNET_ONLY_WALLET_WARNING,
  countCodePoints,
  shortenZkAddress,
  useZekko,
  validateNewVaultPassphrase,
  type TestnetHybridScheme,
} from '@zekko/provider';
import { useAppShell } from '@/components/layout/AppProviders';
import {
  HYBRID_SCHEME_OPTIONS,
  generateRandomSeedHex,
} from './walletHelpers';

type ConnectorTab = 'web-vault' | 'extension';
type VaultAction = 'create' | 'import-seed' | 'import-backup';

const EXTENSION_RELEASE_URL =
  'https://github.com/codebytelabs/Zekko/releases/tag/v1.0.0-wallet-extension';

interface WalletOnboardingPanelProps {
  onSeedCreated: (seedHex: string, zkAddress: string, scheme: TestnetHybridScheme) => void;
}

export function WalletOnboardingPanel({
  onSeedCreated,
}: WalletOnboardingPanelProps): React.ReactElement {
  const {
    hasExtension,
    hasWebVault,
    isLocked,
    isLoading,
    error,
    clearError,
    connectExtension,
    importWebWallet,
    unlockWebWallet,
    disconnect,
    webVault,
  } = useZekko();
  const { markOnboardingStep, resetOnboarding } = useAppShell();

  const [tab, setTab] = useState<ConnectorTab>('web-vault');
  const [vaultAction, setVaultAction] = useState<VaultAction>('create');
  const [scheme, setScheme] = useState<TestnetHybridScheme>('hybrid-ed25519-mldsa65');
  const [passphrase, setPassphrase] = useState<string>('');
  const [confirmPassphrase, setConfirmPassphrase] = useState<string>('');
  const [seedHex, setSeedHex] = useState<string>('');
  const [backupJson, setBackupJson] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);
  const [showRestoreExisting, setShowRestoreExisting] = useState<boolean>(false);

  const storedAccount = hasWebVault ? webVault.getStoredAccount() : null;
  const activeError = localError ?? error;

  const handleUnlock = useCallback(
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
        markOnboardingStep('wallet');
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to unlock encrypted Web Vault.'
        );
      }
    },
    [passphrase, unlockWebWallet, clearError, markOnboardingStep]
  );

  const handleCreateWallet = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();
      const passphraseError = validateNewVaultPassphrase(passphrase);
      if (passphraseError !== null) {
        setLocalError(passphraseError);
        return;
      }
      if (passphrase !== confirmPassphrase) {
        setLocalError('Passphrases do not match.');
        return;
      }

      try {
        const freshSeed = generateRandomSeedHex();
        const created = await importWebWallet(freshSeed, passphrase, scheme);
        setPassphrase('');
        setConfirmPassphrase('');
        markOnboardingStep('wallet');
        onSeedCreated(freshSeed, created.address, scheme);
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Failed to generate hybrid wallet.'
        );
      }
    },
    [
      passphrase,
      confirmPassphrase,
      scheme,
      importWebWallet,
      clearError,
      markOnboardingStep,
      onSeedCreated,
    ]
  );

  const handleImportSeed = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();

      const trimmed = seedHex.trim();
      const normalized =
        trimmed.startsWith('0x') || trimmed.startsWith('0X')
          ? trimmed.slice(2)
          : trimmed;
      if (!/^[0-9a-fA-F]{64}$/.test(normalized)) {
        setLocalError('Enter a valid 64-character hex recovery seed (32 bytes).');
        return;
      }
      const passphraseError = validateNewVaultPassphrase(passphrase);
      if (passphraseError !== null) {
        setLocalError(passphraseError);
        return;
      }
      if (passphrase !== confirmPassphrase) {
        setLocalError('Passphrases do not match.');
        return;
      }

      try {
        await importWebWallet(normalized, passphrase, scheme);
        setSeedHex('');
        setPassphrase('');
        setConfirmPassphrase('');
        markOnboardingStep('wallet');
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Failed to import recovery seed.'
        );
      }
    },
    [
      seedHex,
      passphrase,
      confirmPassphrase,
      scheme,
      importWebWallet,
      clearError,
      markOnboardingStep,
    ]
  );

  const handleImportBackup = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();
      if (!backupJson.trim()) {
        setLocalError('Paste or upload an encrypted Zekko vault JSON backup.');
        return;
      }
      if (!passphrase) {
        setLocalError('Enter the passphrase that encrypts this backup.');
        return;
      }

      try {
        await webVault.importEncryptedBackup(backupJson.trim(), passphrase);
        await unlockWebWallet(passphrase);
        setBackupJson('');
        setPassphrase('');
        setShowRestoreExisting(false);
        markOnboardingStep('wallet');
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to decrypt encrypted backup JSON.'
        );
      }
    },
    [backupJson, passphrase, webVault, unlockWebWallet, clearError, markOnboardingStep]
  );

  const handleBackupFileChange = useCallback(
    async (ev: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        setBackupJson(text);
        setLocalError(null);
      } catch {
        setLocalError('Could not read the selected JSON file.');
      }
    },
    []
  );

  const handleConnectExtension = useCallback(async (): Promise<void> => {
    setLocalError(null);
    clearError();
    try {
      await connectExtension();
      markOnboardingStep('wallet');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to connect Chrome Extension.'
      );
    }
  }, [connectExtension, clearError, markOnboardingStep]);

  const handleResetVault = useCallback((): void => {
    webVault.clearVault();
    disconnect();
    resetOnboarding();
    setConfirmReset(false);
    setShowRestoreExisting(false);
    setPassphrase('');
    setConfirmPassphrase('');
    setLocalError(null);
  }, [webVault, disconnect, resetOnboarding]);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section
        aria-label="Wallet onboarding"
        className="rounded-md border border-hairline bg-surface p-5 shadow-panel sm:p-6 lg:col-span-7"
      >
        <div
          role="tablist"
          aria-label="Choose wallet method"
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
            Built-In Web Vault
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
            Chrome Extension (window.zekko)
          </button>
        </div>

        <div
          role="note"
          className="mt-4 flex items-start gap-2.5 rounded-sm border border-brand-signal/50 bg-brand-signal-subtle p-3 text-xs leading-relaxed text-ink-primary"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal" aria-hidden="true" />
          <span>{TESTNET_ONLY_WALLET_WARNING}</span>
        </div>

        {activeError && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3.5 text-xs leading-relaxed text-semantic-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
        )}

        {tab === 'web-vault' ? (
          hasWebVault && isLocked && storedAccount && !showRestoreExisting ? (
            <div className="mt-5 space-y-5">
              <div className="rounded-md border border-hairline bg-void p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs text-ink-secondary">
                    <Lock className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
                    <span>Encrypted Vault Locked</span>
                  </span>
                  <span className="rounded-xs border border-hairline bg-raised px-2 py-0.5 font-mono text-xs text-ink-secondary">
                    AES-256-GCM
                  </span>
                </div>
                <p className="mt-2 break-all font-mono text-sm font-medium tabular-nums text-ink-primary">
                  {shortenZkAddress(storedAccount.address, 14, 10)}
                </p>
                <p className="mt-1 font-mono text-xs text-ink-secondary">
                  {storedAccount.scheme}
                </p>
                {storedAccount.ethAddress && (
                  <p className="mt-1 font-mono text-xs text-ink-secondary">
                    EVM Binding: {storedAccount.ethAddress}
                  </p>
                )}
              </div>

              <form onSubmit={(ev) => void handleUnlock(ev)} className="space-y-4">
                <div>
                  <label
                    htmlFor="wallet-unlock-passphrase"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Vault Passphrase
                  </label>
                  <input
                    id="wallet-unlock-passphrase"
                    type="password"
                    value={passphrase}
                    onChange={(ev) => setPassphrase(ev.target.value)}
                    placeholder="Enter passphrase to decrypt your local vault"
                    autoComplete="current-password"
                    className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  <span>{isLoading ? 'Decrypting Vault...' : 'Unlock Web Vault'}</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setShowRestoreExisting(true);
                    setVaultAction('import-backup');
                    setLocalError(null);
                  }}
                  className="font-mono text-xs text-ink-secondary underline hover:text-ink-primary"
                >
                  Restore from encrypted JSON backup
                </button>
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="font-mono text-xs text-ink-secondary underline hover:text-semantic-danger"
                  >
                    Replace or delete stored vault
                  </button>
                ) : (
                  <div className="w-full rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle p-3.5 text-xs">
                    <p className="text-ink-primary">
                      Deleting removes the encrypted vault from localStorage. Confirm you
                      saved your recovery seed hex or JSON backup first.
                    </p>
                    <div className="mt-2.5 flex gap-2">
                      <button
                        type="button"
                        onClick={handleResetVault}
                        className="rounded-xs bg-semantic-danger px-3 py-1.5 font-mono text-xs font-semibold text-white"
                      >
                        Delete Stored Vault
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="rounded-xs border border-hairline bg-raised px-3 py-1.5 font-mono text-xs text-ink-primary"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              {showRestoreExisting && hasWebVault && isLocked && (
                <button
                  type="button"
                  onClick={() => {
                    setShowRestoreExisting(false);
                    setLocalError(null);
                  }}
                  className="font-mono text-xs text-brand-primary underline"
                >
                  Back to Unlock Stored Vault
                </button>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => {
                    setVaultAction('create');
                    setLocalError(null);
                  }}
                  className={`rounded-sm border px-3 py-2 font-mono text-xs font-medium ${
                    vaultAction === 'create'
                      ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                      : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Create New Wallet
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVaultAction('import-seed');
                    setLocalError(null);
                  }}
                  className={`rounded-sm border px-3 py-2 font-mono text-xs font-medium ${
                    vaultAction === 'import-seed'
                      ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                      : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Import 64-Hex Seed
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVaultAction('import-backup');
                    setLocalError(null);
                  }}
                  className={`rounded-sm border px-3 py-2 font-mono text-xs font-medium ${
                    vaultAction === 'import-backup'
                      ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                      : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Restore JSON Backup
                </button>
              </div>

              {vaultAction === 'create' && (
                <form
                  onSubmit={(ev) => void handleCreateWallet(ev)}
                  className="space-y-4"
                >
                  <div>
                    <label
                      htmlFor="wallet-create-scheme"
                      className="block text-xs font-medium text-ink-secondary"
                    >
                      Post-Quantum Hybrid Scheme
                    </label>
                    <select
                      id="wallet-create-scheme"
                      value={scheme}
                      onChange={(ev) =>
                        setScheme(ev.target.value as TestnetHybridScheme)
                      }
                      className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 font-mono text-xs text-ink-primary"
                    >
                      {HYBRID_SCHEME_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1.5 font-mono text-xs text-ink-secondary">
                      {
                        HYBRID_SCHEME_OPTIONS.find((opt) => opt.value === scheme)
                          ?.detail
                      }
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="wallet-create-passphrase"
                        className="block text-xs font-medium text-ink-secondary"
                      >
                        Vault Passphrase
                      </label>
                      <input
                        id="wallet-create-passphrase"
                        type="password"
                        value={passphrase}
                        onChange={(ev) => setPassphrase(ev.target.value)}
                        placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters (spaces allowed)`}
                        autoComplete="new-password"
                        aria-describedby="wallet-create-passphrase-help"
                        className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wallet-create-confirm"
                        className="block text-xs font-medium text-ink-secondary"
                      >
                        Confirm Passphrase
                      </label>
                      <input
                        id="wallet-create-confirm"
                        type="password"
                        value={confirmPassphrase}
                        onChange={(ev) => setConfirmPassphrase(ev.target.value)}
                        placeholder="Repeat passphrase"
                        autoComplete="new-password"
                        className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted"
                      />
                    </div>
                  </div>
                  <p
                    id="wallet-create-passphrase-help"
                    className="text-xs leading-relaxed text-ink-secondary"
                  >
                    {NEW_VAULT_PASSPHRASE_GUIDANCE} ({countCodePoints(passphrase)}/
                    {MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters)
                  </p>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
                  >
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isLoading
                        ? 'Deriving FIPS 204 Hybrid Keypair...'
                        : 'Create Hybrid Wallet'}
                    </span>
                  </button>
                </form>
              )}

              {vaultAction === 'import-seed' && (
                <form
                  onSubmit={(ev) => void handleImportSeed(ev)}
                  className="space-y-4"
                >
                  <div>
                    <label
                      htmlFor="wallet-import-seed"
                      className="block text-xs font-medium text-ink-secondary"
                    >
                      Recovery Seed (64 Hex Characters / 32 Bytes)
                    </label>
                    <textarea
                      id="wallet-import-seed"
                      rows={3}
                      value={seedHex}
                      onChange={(ev) => setSeedHex(ev.target.value)}
                      placeholder="Paste 64-character hex seed (optional 0x prefix)"
                      spellCheck={false}
                      autoComplete="off"
                      className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="wallet-import-scheme"
                      className="block text-xs font-medium text-ink-secondary"
                    >
                      Hybrid Scheme
                    </label>
                    <select
                      id="wallet-import-scheme"
                      value={scheme}
                      onChange={(ev) =>
                        setScheme(ev.target.value as TestnetHybridScheme)
                      }
                      className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 font-mono text-xs text-ink-primary"
                    >
                      {HYBRID_SCHEME_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="wallet-import-passphrase"
                        className="block text-xs font-medium text-ink-secondary"
                      >
                        New Vault Passphrase
                      </label>
                      <input
                        id="wallet-import-passphrase"
                        type="password"
                        value={passphrase}
                        onChange={(ev) => setPassphrase(ev.target.value)}
                        placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters (spaces allowed)`}
                        autoComplete="new-password"
                        aria-describedby="wallet-import-passphrase-help"
                        className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wallet-import-confirm"
                        className="block text-xs font-medium text-ink-secondary"
                      >
                        Confirm Passphrase
                      </label>
                      <input
                        id="wallet-import-confirm"
                        type="password"
                        value={confirmPassphrase}
                        onChange={(ev) => setConfirmPassphrase(ev.target.value)}
                        placeholder="Repeat passphrase"
                        autoComplete="new-password"
                        className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted"
                      />
                    </div>
                  </div>
                  <p
                    id="wallet-import-passphrase-help"
                    className="text-xs leading-relaxed text-ink-secondary"
                  >
                    {NEW_VAULT_PASSPHRASE_GUIDANCE} ({countCodePoints(passphrase)}/
                    {MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters)
                  </p>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isLoading
                        ? 'Deriving & Encrypting...'
                        : 'Import Seed & Encrypt Vault'}
                    </span>
                  </button>
                </form>
              )}

              {vaultAction === 'import-backup' && (
                <form
                  onSubmit={(ev) => void handleImportBackup(ev)}
                  className="space-y-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="wallet-backup-json"
                        className="text-xs font-medium text-ink-secondary"
                      >
                        Encrypted Vault Backup JSON
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-primary hover:border-brand-primary/60">
                        <Upload className="h-3 w-3 text-brand-primary" aria-hidden="true" />
                        <span>Load .json File</span>
                        <input
                          type="file"
                          accept=".json,application/json"
                          onChange={(ev) => void handleBackupFileChange(ev)}
                          className="sr-only"
                        />
                      </label>
                    </div>
                    <textarea
                      id="wallet-backup-json"
                      rows={4}
                      value={backupJson}
                      onChange={(ev) => setBackupJson(ev.target.value)}
                      placeholder='{"schema":1,"address":"zk1...","encrypted":{...}}'
                      spellCheck={false}
                      className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="wallet-backup-passphrase"
                      className="block text-xs font-medium text-ink-secondary"
                    >
                      Backup Passphrase
                    </label>
                    <input
                      id="wallet-backup-passphrase"
                      type="password"
                      value={passphrase}
                      onChange={(ev) => setPassphrase(ev.target.value)}
                      placeholder="Passphrase used when backup was exported"
                      autoComplete="current-password"
                      className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    <span>{isLoading ? 'Decrypting Backup...' : 'Restore & Unlock Backup'}</span>
                  </button>
                </form>
              )}
            </div>
          )
        ) : (
          <div className="mt-5 space-y-5">
            <div className="rounded-md border border-hairline bg-void p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-ink-primary">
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
                  ? 'Zekko Chrome Extension is active in this browser. Click below to approve sharing your public zk1... address and signing requests.'
                  : 'No injected window.zekko extension was detected in this tab. Load apps/wallet-extension in Chrome Developer Mode, or use the Built-In Web Vault tab for zero-install encrypted custody.'}
              </p>
            </div>

            {!hasExtension && (
              <div className="space-y-4 rounded-md border border-brand-primary/35 bg-void p-4">
                <a
                  href={EXTENSION_RELEASE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Download Chrome Extension (Developer Preview)</span>
                </a>
                <div className="space-y-2 text-xs leading-relaxed text-ink-secondary">
                  <p className="font-mono font-semibold text-ink-primary">
                    Install unpacked in Chrome / Brave / Arc / Edge:
                  </p>
                  <ol className="list-inside list-decimal space-y-1.5 pl-1">
                    <li>
                      Download and unzip{' '}
                      <code className="font-mono text-ink-primary">
                        zekko-wallet-extension-v1.0.0.zip
                      </code>{' '}
                      (verify <code className="font-mono text-ink-primary">SHA256SUMS.txt</code>).
                    </li>
                    <li>
                      Open <code className="font-mono text-ink-primary">chrome://extensions</code>{' '}
                      and toggle <strong className="text-ink-primary">Developer mode</strong> ON.
                    </li>
                    <li>
                      Click <strong className="text-ink-primary">Load unpacked</strong>, select the
                      unzipped folder, then refresh <code className="font-mono text-ink-primary">/wallet</code>.
                    </li>
                  </ol>
                  <p className="pt-1 text-ink-secondary">
                    Chrome Web Store submission &amp; MetaMask Snap follow independent third-party
                    audit; until then, <strong className="text-ink-primary">Web Vault</strong> works
                    with zero install.
                  </p>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={isLoading || !hasExtension}
              onClick={() => void handleConnectExtension()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              <span>
                {isLoading ? 'Awaiting Extension Approval...' : 'Connect Chrome Extension'}
              </span>
            </button>
          </div>
        )}
      </section>

      <aside className="space-y-6 lg:col-span-5">
        <section className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
          <h2 className="font-display text-base font-semibold text-ink-primary">
            Local Post-Quantum Security
          </h2>
          <ul className="mt-4 space-y-3 text-xs leading-relaxed text-ink-secondary">
            <li className="flex items-start gap-2.5">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-semantic-ok"
                aria-hidden="true"
              />
              <span>
                All keypairs are generated or derived in browser WebAssembly using{' '}
                <strong className="font-medium text-ink-primary">
                  NIST FIPS 204 ML-DSA
                </strong>{' '}
                paired with Ed25519 or secp256k1.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Lock
                className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
                aria-hidden="true"
              />
              <span>
                Vault ciphertexts are protected with{' '}
                <strong className="font-medium text-ink-primary">
                  PBKDF2-SHA256 (600,000 iterations)
                </strong>{' '}
                and AES-256-GCM bound via AAD to your scheme and{' '}
                <code className="text-ink-primary">zk1...</code> address.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
                aria-hidden="true"
              />
              <span>
                Private keys and recovery seeds never leave memory unencrypted,
                are never logged, and are never transmitted over RPC.
              </span>
            </li>
          </ul>
        </section>

        <section className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
          <h2 className="font-display text-base font-semibold text-ink-primary">
            Hybrid Scheme Comparison
          </h2>
          <dl className="mt-3.5 space-y-3 text-xs">
            {HYBRID_SCHEME_OPTIONS.slice(0, 2).map((opt) => (
              <div
                key={opt.value}
                className="rounded-sm border border-hairline bg-void p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-mono font-semibold text-ink-primary">
                    {opt.shortLabel}
                  </dt>
                  <span className="rounded-xs border border-brand-primary/40 bg-brand-primary-subtle px-1.5 py-0.5 font-mono text-xs text-brand-primary">
                    {opt.nistLevel}
                  </span>
                </div>
                <dd className="mt-1 text-ink-secondary">{opt.detail}</dd>
              </div>
            ))}
          </dl>
        </section>
      </aside>
    </div>
  );
}
