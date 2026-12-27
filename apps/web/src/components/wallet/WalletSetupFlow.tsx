// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  KeyRound,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  isValidMnemonic,
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  normalizeMnemonic,
  previewAccountFromMnemonic,
  previewAccountFromSeedHex,
  seedHexToMnemonic,
  shortenZkAddress,
  splitMnemonicWords,
  suggestMnemonicWords,
  useZekko,
  validateNewVaultPassphrase,
  type TestnetHybridScheme,
  type ZekkoAccount,
} from '@zekko/provider';
import {
  downloadJsonFile,
  generateRandomSeedHex,
  HYBRID_SCHEME_OPTIONS,
  pickConfirmPositions,
} from './walletHelpers';
import { PasswordStrengthMeter } from './PasswordStrengthMeter';
import { RecoveryWordsGrid } from './RecoveryWordsGrid';

export type SetupFlowMode = 'create' | 'restore';
export type RestoreMethod = 'mnemonic' | 'seed-hex' | 'backup-json';
export type CreateStep = 1 | 2 | 3 | 4;

export interface WalletSetupFlowProps {
  idPrefix: string;
  compact?: boolean;
  initialMode?: SetupFlowMode;
  initialRestoreMethod?: RestoreMethod;
  onComplete?: (account: ZekkoAccount) => void;
  onBackToUnlock?: () => void;
  onCreatingChange?: (isHoldingReadyStep: boolean) => void;
}

const BACKUP_WAIT_SECONDS = 5;

export function WalletSetupFlow({
  idPrefix,
  compact = false,
  initialMode = 'create',
  initialRestoreMethod = 'mnemonic',
  onComplete,
  onBackToUnlock,
  onCreatingChange,
}: WalletSetupFlowProps): React.ReactElement {
  const {
    isLoading,
    error,
    clearError,
    importWebWallet,
    importMnemonicWallet,
    unlockWebWallet,
    webVault,
  } = useZekko();

  const [flowMode, setFlowMode] = useState<SetupFlowMode>(initialMode);
  const [restoreMethod, setRestoreMethod] = useState<RestoreMethod>(initialRestoreMethod);
  const [mnemonicInputStyle, setMnemonicInputStyle] = useState<'paste' | 'words'>('paste');

  // Shared configuration fields
  const [label, setLabel] = useState<string>('');
  const [scheme, setScheme] = useState<TestnetHybridScheme>('hybrid-ed25519-mldsa65');
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);

  // Create flow state (kept strictly in memory until Step 3 passes, then wiped immediately)
  const [createStep, setCreateStep] = useState<CreateStep>(1);
  const [pendingSeedHex, setPendingSeedHex] = useState<string>('');
  const [pendingWords, setPendingWords] = useState<string[]>([]);
  const [previewAddress, setPreviewAddress] = useState<string>('');
  const [confirmPositions, setConfirmPositions] = useState<[number, number, number]>([
    3, 11, 20,
  ]);
  const [confirmInputs, setConfirmInputs] = useState<[string, string, string]>([
    '',
    '',
    '',
  ]);
  const [backupTimer, setBackupTimer] = useState<number>(BACKUP_WAIT_SECONDS);
  const [readyAccount, setReadyAccount] = useState<ZekkoAccount | null>(null);
  const [copiedReadyAddr, setCopiedReadyAddr] = useState<boolean>(false);
  const [isActivating, setIsActivating] = useState<boolean>(false);
  const [hydrated, setHydrated] = useState<boolean>(false);

  // Restore flow state
  const [pastePhrase, setPastePhrase] = useState<string>('');
  const [wordInputs, setWordInputs] = useState<string[]>(() =>
    Array.from({ length: 24 }, () => '')
  );
  const [activeWordIdx, setActiveWordIdx] = useState<number | null>(null);
  const [seedHexInput, setSeedHexInput] = useState<string>('');
  const [backupJson, setBackupJson] = useState<string>('');
  const [restorePreview, setRestorePreview] = useState<ZekkoAccount | null>(null);
  const [restorePreviewLoading, setRestorePreviewLoading] = useState<boolean>(false);
  const [restorePreviewError, setRestorePreviewError] = useState<string | null>(null);

  const mountedRef = useRef<boolean>(true);

  const scrubTransientSecrets = useCallback((): void => {
    setPendingSeedHex('');
    setPendingWords([]);
    setPassword('');
    setConfirmPassword('');
    setConfirmInputs(['', '', '']);
    setPastePhrase('');
    setWordInputs(Array.from({ length: 24 }, () => ''));
    setSeedHexInput('');
    setBackupJson('');
    setBackupNotice(null);
    setActiveWordIdx(null);
  }, []);

  // Wipe all plaintext words, seeds, and passwords on unmount
  useEffect(() => {
    mountedRef.current = true;
    setHydrated(true);
    return () => {
      mountedRef.current = false;
      onCreatingChange?.(false);
    };
  }, [onCreatingChange]);

  // Real 5-second countdown timer on Step 2 ("I wrote them down")
  useEffect(() => {
    if (flowMode !== 'create' || createStep !== 2) return;
    if (backupTimer <= 0) return;
    const timer = window.setTimeout(() => {
      if (mountedRef.current) {
        setBackupTimer((prev) => Math.max(0, prev - 1));
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [flowMode, createStep, backupTimer]);

  // Keep parent informed while activating and showing Step 4 ("Ready") so the
  // parent never unmounts this flow on the render frame when `account` flips non-null.
  useEffect(() => {
    onCreatingChange?.(
      flowMode === 'create' &&
        (isActivating || (createStep === 4 && readyAccount !== null))
    );
  }, [flowMode, isActivating, createStep, readyAccount, onCreatingChange]);

  const effectiveRestorePhrase = useMemo<string>(() => {
    if (mnemonicInputStyle === 'paste') {
      return normalizeMnemonic(pastePhrase);
    }
    return normalizeMnemonic(wordInputs.join(' '));
  }, [mnemonicInputStyle, pastePhrase, wordInputs]);

  // Live derived zk1... address preview during Restore (never persists or activates wallet)
  useEffect(() => {
    if (flowMode !== 'restore' || restoreMethod === 'backup-json') {
      setRestorePreview(null);
      setRestorePreviewError(null);
      setRestorePreviewLoading(false);
      return;
    }

    let cancelled = false;
    const handle = window.setTimeout(() => {
      if (restoreMethod === 'mnemonic') {
        const words = splitMnemonicWords(effectiveRestorePhrase);
        if (words.length !== 24) {
          setRestorePreview(null);
          setRestorePreviewError(null);
          setRestorePreviewLoading(false);
          return;
        }
        if (!isValidMnemonic(effectiveRestorePhrase)) {
          setRestorePreview(null);
          setRestorePreviewError('Invalid recovery phrase. Check spelling and word order.');
          setRestorePreviewLoading(false);
          return;
        }
        setRestorePreviewLoading(true);
        setRestorePreviewError(null);
        void previewAccountFromMnemonic(effectiveRestorePhrase, scheme)
          .then((acct) => {
            if (!cancelled && mountedRef.current) {
              setRestorePreview(acct);
              setRestorePreviewLoading(false);
            }
          })
          .catch((err: unknown) => {
            if (!cancelled && mountedRef.current) {
              setRestorePreview(null);
              setRestorePreviewError(
                err instanceof Error ? err.message : 'Could not derive preview address.'
              );
              setRestorePreviewLoading(false);
            }
          });
      } else {
        const trimmed = seedHexInput.trim();
        const clean =
          trimmed.startsWith('0x') || trimmed.startsWith('0X')
            ? trimmed.slice(2)
            : trimmed;
        if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
          setRestorePreview(null);
          setRestorePreviewError(null);
          setRestorePreviewLoading(false);
          return;
        }
        setRestorePreviewLoading(true);
        setRestorePreviewError(null);
        void previewAccountFromSeedHex(clean, scheme)
          .then((acct) => {
            if (!cancelled && mountedRef.current) {
              setRestorePreview(acct);
              setRestorePreviewLoading(false);
            }
          })
          .catch((err: unknown) => {
            if (!cancelled && mountedRef.current) {
              setRestorePreview(null);
              setRestorePreviewError(
                err instanceof Error ? err.message : 'Could not derive preview address.'
              );
              setRestorePreviewLoading(false);
            }
          });
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [flowMode, restoreMethod, effectiveRestorePhrase, seedHexInput, scheme]);

  const switchMode = useCallback(
    (nextMode: SetupFlowMode): void => {
      scrubTransientSecrets();
      setFlowMode(nextMode);
      setCreateStep(1);
      setReadyAccount(null);
      setPreviewAddress('');
      setRestorePreview(null);
      setRestorePreviewError(null);
      setLocalError(null);
      clearError();
    },
    [scrubTransientSecrets, clearError]
  );

  // Step 1 -> Step 2 (generate 32-byte seed + 24 BIP-39 words without persisting yet)
  const handleCreateStep1Submit = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();

      const pwError = validateNewVaultPassphrase(password);
      if (pwError !== null) {
        setLocalError(pwError);
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Wallet passwords do not match.');
        return;
      }

      setIsActivating(true);
      try {
        const freshSeed = generateRandomSeedHex();
        const phrase = seedHexToMnemonic(freshSeed);
        const words = splitMnemonicWords(phrase);
        const preview = await previewAccountFromMnemonic(phrase, scheme);
        if (!mountedRef.current) return;
        setPendingSeedHex(freshSeed);
        setPendingWords(words);
        setPreviewAddress(preview.address);
        setConfirmPositions(pickConfirmPositions());
        setConfirmInputs(['', '', '']);
        setBackupTimer(BACKUP_WAIT_SECONDS);
        setBackupNotice(null);
        setCreateStep(2);
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Failed to prepare your recovery words.'
        );
      } finally {
        if (mountedRef.current) {
          setIsActivating(false);
        }
      }
    },
    [password, confirmPassword, scheme, clearError]
  );

  // Step 2 optional encrypted .json backup download (before activation)
  const handleDownloadPendingBackup = useCallback(async (): Promise<void> => {
    if (!pendingSeedHex || !password) return;
    setLocalError(null);
    try {
      const json = await webVault.exportEncryptedBackupFromSeed(
        pendingSeedHex,
        password,
        scheme,
        label
      );
      const shortAddr = previewAddress ? previewAddress.slice(0, 12) : 'wallet';
      downloadJsonFile(`zekko-wallet-${shortAddr}.json`, json);
      setBackupNotice(
        'Encrypted backup downloaded. Keep it safe, and still write down your 24 recovery words.'
      );
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to create encrypted backup.'
      );
    }
  }, [pendingSeedHex, password, scheme, label, previewAddress, webVault]);

  // Step 2 cancel -> scrub everything and return to Step 1
  const handleCancelCreate = useCallback((): void => {
    scrubTransientSecrets();
    setPreviewAddress('');
    setLocalError(null);
    setCreateStep(1);
  }, [scrubTransientSecrets]);

  // Step 3 -> Step 4 (verify 3 words, activate wallet, wipe plaintext immediately)
  const handleConfirmWordsSubmit = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();

      const wrongPositions: number[] = [];
      for (let i = 0; i < 3; i++) {
        const pos = confirmPositions[i];
        const expected = pos !== undefined ? pendingWords[pos] : undefined;
        const entered = (confirmInputs[i] ?? '').trim().toLowerCase();
        if (!expected || entered !== expected) {
          wrongPositions.push((pos ?? i) + 1);
        }
      }

      if (wrongPositions.length > 0) {
        setLocalError(
          wrongPositions.length === 1
            ? `Word #${wrongPositions[0]} does not match your recovery phrase. Check your backup and try again.`
            : `Words #${wrongPositions.join(', #')} do not match your recovery phrase. Check your backup and try again.`
        );
        return;
      }

      const phrase = pendingWords.join(' ');
      const chosenPassword = password;
      const chosenScheme = scheme;
      const chosenLabel = label;

      setIsActivating(true);
      // Hold the Ready step synchronously BEFORE importMnemonicWallet sets `account`
      // so the parent (WalletClient / WalletDrawer) does not unmount this flow mid-transition.
      onCreatingChange?.(true);
      try {
        const created = await importMnemonicWallet(
          phrase,
          chosenPassword,
          chosenScheme,
          chosenLabel
        );
        // Immediately scrub plaintext recovery phrase, seed, and password from state
        scrubTransientSecrets();
        setPreviewAddress('');
        if (!mountedRef.current) return;
        setReadyAccount(created);
        setCreateStep(4);
      } catch (err) {
        onCreatingChange?.(false);
        setLocalError(
          err instanceof Error ? err.message : 'Unable to activate wallet.'
        );
      } finally {
        if (mountedRef.current) {
          setIsActivating(false);
        }
      }
    },
    [
      confirmPositions,
      confirmInputs,
      pendingWords,
      password,
      scheme,
      label,
      importMnemonicWallet,
      scrubTransientSecrets,
      clearError,
      onCreatingChange,
    ]
  );

  const handleCopyReadyAddress = useCallback(async (): Promise<void> => {
    if (!readyAccount) return;
    try {
      await navigator.clipboard.writeText(readyAccount.address);
      setCopiedReadyAddr(true);
      window.setTimeout(() => setCopiedReadyAddr(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }, [readyAccount]);

  const handleFinishReady = useCallback((): void => {
    const doneAccount = readyAccount;
    onCreatingChange?.(false);
    setCreateStep(1);
    setReadyAccount(null);
    if (doneAccount) {
      onComplete?.(doneAccount);
    }
  }, [readyAccount, onComplete, onCreatingChange]);

  const handleRestoreMnemonic = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();

      if (!isValidMnemonic(effectiveRestorePhrase)) {
        setLocalError(
          'Enter a valid 24-word recovery phrase. Check spelling, word count, and word order.'
        );
        return;
      }
      const pwError = validateNewVaultPassphrase(password);
      if (pwError !== null) {
        setLocalError(pwError);
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Wallet passwords do not match.');
        return;
      }

      setIsActivating(true);
      try {
        const restored = await importMnemonicWallet(
          effectiveRestorePhrase,
          password,
          scheme,
          label
        );
        scrubTransientSecrets();
        setRestorePreview(null);
        onComplete?.(restored);
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to restore wallet from recovery words.'
        );
      } finally {
        if (mountedRef.current) {
          setIsActivating(false);
        }
      }
    },
    [
      effectiveRestorePhrase,
      password,
      confirmPassword,
      scheme,
      label,
      importMnemonicWallet,
      scrubTransientSecrets,
      clearError,
      onComplete,
    ]
  );

  const handleRestoreSeedHex = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();

      const trimmed = seedHexInput.trim();
      const clean =
        trimmed.startsWith('0x') || trimmed.startsWith('0X')
          ? trimmed.slice(2)
          : trimmed;
      if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
        setLocalError('Enter a valid 64-character hex recovery seed (32 bytes).');
        return;
      }
      const pwError = validateNewVaultPassphrase(password);
      if (pwError !== null) {
        setLocalError(pwError);
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Wallet passwords do not match.');
        return;
      }

      setIsActivating(true);
      try {
        const restored = await importWebWallet(clean, password, scheme, label);
        scrubTransientSecrets();
        setRestorePreview(null);
        onComplete?.(restored);
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to restore from legacy hex seed.'
        );
      } finally {
        if (mountedRef.current) {
          setIsActivating(false);
        }
      }
    },
    [
      seedHexInput,
      password,
      confirmPassword,
      scheme,
      label,
      importWebWallet,
      scrubTransientSecrets,
      clearError,
      onComplete,
    ]
  );

  const handleRestoreBackup = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();

      if (!backupJson.trim()) {
        setLocalError('Paste or upload an encrypted wallet backup (.json) file.');
        return;
      }
      if (!password) {
        setLocalError('Enter the wallet password used for this backup.');
        return;
      }

      setIsActivating(true);
      try {
        await webVault.importEncryptedBackup(backupJson.trim(), password);
        const unlocked = await unlockWebWallet(password);
        scrubTransientSecrets();
        onComplete?.(unlocked);
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to decrypt backup file.'
        );
      } finally {
        if (mountedRef.current) {
          setIsActivating(false);
        }
      }
    },
    [backupJson, password, webVault, unlockWebWallet, scrubTransientSecrets, clearError, onComplete]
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

  const activeWordValue =
    activeWordIdx !== null ? (wordInputs[activeWordIdx] ?? '') : '';
  const wordSuggestions = useMemo<string[]>(() => {
    if (activeWordIdx === null || !activeWordValue.trim()) {
      return [];
    }
    return suggestMnemonicWords(activeWordValue, 6);
  }, [activeWordIdx, activeWordValue]);

  const busy = isLoading || isActivating;
  const activeError = localError ?? error;
  const selectedSchemeMeta = HYBRID_SCHEME_OPTIONS.find((opt) => opt.value === scheme);

  const renderAdvancedAccordion = (): React.ReactElement => (
    <div className="rounded-sm border border-hairline bg-void">
      <button
        type="button"
        onClick={() => setAdvancedOpen((prev) => !prev)}
        aria-expanded={advancedOpen}
        data-testid={`${idPrefix}-advanced-toggle`}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left font-mono text-xs text-ink-secondary hover:text-ink-primary"
      >
        <span>
          Advanced account options
          {scheme !== 'hybrid-ed25519-mldsa65' && selectedSchemeMeta
            ? `: ${selectedSchemeMeta.label}`
            : ''}
        </span>
        {advancedOpen ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
      </button>

      {advancedOpen && (
        <div className="space-y-2 border-t border-hairline p-3">
          <p className="text-xs text-ink-secondary">
            Most users should keep <strong className="text-ink-primary">Standard (recommended)</strong>.
          </p>
          <fieldset className="space-y-2">
            <legend className="sr-only">Account type</legend>
            {HYBRID_SCHEME_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className={`flex cursor-pointer items-start gap-2.5 rounded-xs border p-2.5 text-xs transition-colors ${
                  scheme === opt.value
                    ? 'border-brand-primary bg-brand-primary-subtle'
                    : 'border-hairline bg-surface hover:border-border-strong'
                }`}
              >
                <input
                  type="radio"
                  name={`${idPrefix}-scheme`}
                  value={opt.value}
                  checked={scheme === opt.value}
                  onChange={() => setScheme(opt.value)}
                  className="mt-0.5 accent-brand-primary"
                />
                <span className="space-y-0.5">
                  <span className="block font-medium text-ink-primary">
                    {opt.label}
                  </span>
                  <span className="block text-ink-secondary">
                    {opt.plainDescription}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  );

  const renderStepIndicator = (): React.ReactElement => {
    const steps: readonly { num: CreateStep; label: string }[] = [
      { num: 1, label: 'Password' },
      { num: 2, label: 'Save words' },
      { num: 3, label: 'Confirm' },
      { num: 4, label: 'Ready' },
    ];
    return (
      <ol
        aria-label="Wallet creation progress"
        className="grid grid-cols-4 gap-1.5"
      >
        {steps.map((s) => {
          const isCurrent = createStep === s.num;
          const isDone = createStep > s.num;
          return (
            <li
              key={s.num}
              className={`rounded-xs border px-2 py-1 text-center font-mono text-[11px] ${
                isCurrent
                  ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                  : isDone
                    ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                    : 'border-hairline bg-void text-ink-muted'
              }`}
            >
              <span className="tabular-nums">{s.num}.</span> {s.label}
            </li>
          );
        })}
      </ol>
    );
  };

  return (
    <div className="space-y-4">
      {onBackToUnlock && createStep === 1 && (
        <button
          type="button"
          onClick={onBackToUnlock}
          className="inline-flex items-center gap-1 font-mono text-xs text-brand-primary underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to unlock wallet</span>
        </button>
      )}

      {createStep === 1 && (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => switchMode('create')}
            className={`rounded-sm border px-3 py-2 font-mono text-xs font-medium ${
              flowMode === 'create'
                ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Create Wallet
          </button>
          <button
            type="button"
            onClick={() => switchMode('restore')}
            className={`rounded-sm border px-3 py-2 font-mono text-xs font-medium ${
              flowMode === 'restore'
                ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Restore Wallet
          </button>
        </div>
      )}

      {activeError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3 text-xs leading-relaxed text-semantic-danger"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{activeError}</span>
        </div>
      )}

      {flowMode === 'create' ? (
        <div className="space-y-4">
          {renderStepIndicator()}

          {createStep === 1 && (
            <form
              onSubmit={(ev) => void handleCreateStep1Submit(ev)}
              className="space-y-4"
            >
              <div>
                <label
                  htmlFor={`${idPrefix}-create-label`}
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Wallet Name <span className="text-ink-muted">(optional)</span>
                </label>
                <input
                  id={`${idPrefix}-create-label`}
                  type="text"
                  value={label}
                  onChange={(ev) => setLabel(ev.target.value)}
                  placeholder="e.g. Main testnet wallet"
                  maxLength={64}
                  autoComplete="off"
                  className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                />
              </div>

              <div className={compact ? 'space-y-3' : 'grid grid-cols-1 gap-4 sm:grid-cols-2'}>
                <div>
                  <label
                    htmlFor={`${idPrefix}-create-passphrase`}
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Wallet Password
                  </label>
                  <input
                    id={`${idPrefix}-create-passphrase`}
                    type="password"
                    value={password}
                    onChange={(ev) => setPassword(ev.target.value)}
                    placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters`}
                    autoComplete="new-password"
                    aria-describedby={`${idPrefix}-create-passphrase-help`}
                    className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-create-confirm`}
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Confirm Wallet Password
                  </label>
                  <input
                    id={`${idPrefix}-create-confirm`}
                    type="password"
                    value={confirmPassword}
                    onChange={(ev) => setConfirmPassword(ev.target.value)}
                    placeholder="Repeat password"
                    autoComplete="new-password"
                    className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                  />
                </div>
              </div>

              <PasswordStrengthMeter
                id={`${idPrefix}-create-passphrase-help`}
                password={password}
              />

              {renderAdvancedAccordion()}

              <button
                type="submit"
                disabled={!hydrated || busy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>{busy ? 'Generating recovery words...' : 'Continue'}</span>
              </button>
            </form>
          )}

          {createStep === 2 && (
            <div className="space-y-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-ink-primary">
                  Save Your 24 Recovery Words
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                  Write these 24 words down in order and keep them offline. They
                  are your only backup if you clear this browser or forget your
                  wallet password.
                </p>
              </div>

              <RecoveryWordsGrid
                words={pendingWords}
                defaultRevealed
                testId={`${idPrefix}-backup-words-grid`}
              />

              {backupNotice && (
                <p
                  role="status"
                  className="rounded-sm border border-semantic-ok/40 bg-semantic-ok-subtle p-2.5 text-xs text-semantic-ok"
                >
                  {backupNotice}
                </p>
              )}

              <button
                type="button"
                onClick={() => void handleDownloadPendingBackup()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-xs font-medium text-ink-primary hover:border-brand-primary/60"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download encrypted backup (.json)</span>
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleCancelCreate}
                  className="rounded-sm border border-hairline bg-void px-3.5 py-2.5 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={backupTimer > 0}
                  onClick={() => {
                    setLocalError(null);
                    setCreateStep(3);
                  }}
                  className="inline-flex flex-1 items-center justify-center rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {backupTimer > 0
                    ? `I wrote them down (${backupTimer}s)`
                    : 'I wrote them down'}
                </button>
              </div>
            </div>
          )}

          {createStep === 3 && (
            <form
              onSubmit={(ev) => void handleConfirmWordsSubmit(ev)}
              className="space-y-4"
            >
              <div>
                <h3 className="font-display text-lg font-semibold text-ink-primary">
                  Confirm 3 Recovery Words
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                  Enter the matching words from your backup to confirm you saved
                  them. Your wallet stays inactive until all 3 match.
                </p>
              </div>

              <div className="space-y-3">
                {confirmPositions.map((pos, idx) => (
                  <div key={pos}>
                    <label
                      htmlFor={`${idPrefix}-confirm-word-${idx}`}
                      className="block font-mono text-xs font-medium text-ink-secondary"
                    >
                      Word #{pos + 1}
                    </label>
                    <input
                      id={`${idPrefix}-confirm-word-${idx}`}
                      data-testid={`confirm-word-input-${idx}`}
                      data-word-position={pos + 1}
                      type="text"
                      value={confirmInputs[idx] ?? ''}
                      onChange={(ev) => {
                        const val = ev.target.value;
                        setConfirmInputs((prev) => {
                          const next: [string, string, string] = [
                            prev[0],
                            prev[1],
                            prev[2],
                          ];
                          next[idx] = val;
                          return next;
                        });
                      }}
                      placeholder={`Enter word #${pos + 1}`}
                      autoComplete="off"
                      spellCheck={false}
                      className="mt-1 w-full rounded-sm border border-hairline bg-void px-3 py-2 font-mono text-sm text-ink-primary placeholder:text-ink-muted"
                    />
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    setCreateStep(2);
                  }}
                  className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-void px-3.5 py-2.5 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex flex-1 items-center justify-center rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
                >
                  {busy ? 'Activating wallet...' : 'Confirm & Activate Wallet'}
                </button>
              </div>
            </form>
          )}

          {createStep === 4 && readyAccount && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-md border border-semantic-ok/40 bg-semantic-ok-subtle p-4">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-semantic-ok"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h3 className="font-display text-lg font-semibold text-ink-primary">
                    Your wallet is ready
                  </h3>
                  <p className="text-xs leading-relaxed text-ink-secondary">
                    Your 24 recovery words have been cleared from this screen.
                    Your wallet is encrypted on this device only.
                  </p>
                </div>
              </div>

              <div className="rounded-md border border-hairline bg-void p-3.5">
                {readyAccount.label && (
                  <p className="mb-1 text-xs font-medium text-ink-primary">
                    {readyAccount.label}
                  </p>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-ink-secondary">
                    Your Zekko address
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyReadyAddress()}
                    className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2 py-0.5 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                  >
                    {copiedReadyAddr ? (
                      <Check
                        className="h-3 w-3 text-semantic-ok"
                        aria-hidden="true"
                      />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{copiedReadyAddr ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <p
                  data-testid="ready-wallet-address"
                  className="mt-1.5 break-all font-mono text-xs font-medium tabular-nums text-ink-primary"
                >
                  {readyAccount.address}
                </p>
              </div>

              <button
                type="button"
                onClick={handleFinishReady}
                className="inline-flex w-full items-center justify-center rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
              >
                {compact ? 'Done' : 'Go to Wallet Dashboard'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div
            role="tablist"
            aria-label="Restore method"
            className="grid grid-cols-1 gap-1.5 sm:grid-cols-3"
          >
            <button
              type="button"
              role="tab"
              aria-selected={restoreMethod === 'mnemonic'}
              onClick={() => {
                setRestoreMethod('mnemonic');
                setLocalError(null);
              }}
              className={`rounded-xs border px-2.5 py-2 font-mono text-xs ${
                restoreMethod === 'mnemonic'
                  ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                  : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
              }`}
            >
              24 Recovery Words
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={restoreMethod === 'seed-hex'}
              onClick={() => {
                setRestoreMethod('seed-hex');
                setLocalError(null);
              }}
              className={`rounded-xs border px-2.5 py-2 font-mono text-xs ${
                restoreMethod === 'seed-hex'
                  ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                  : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
              }`}
            >
              Legacy 64-hex seed
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={restoreMethod === 'backup-json'}
              onClick={() => {
                setRestoreMethod('backup-json');
                setLocalError(null);
              }}
              className={`rounded-xs border px-2.5 py-2 font-mono text-xs ${
                restoreMethod === 'backup-json'
                  ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                  : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
              }`}
            >
              Encrypted backup (.json)
            </button>
          </div>

          {restoreMethod === 'mnemonic' && (
            <form
              onSubmit={(ev) => void handleRestoreMnemonic(ev)}
              className="space-y-4"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor={
                      mnemonicInputStyle === 'paste'
                        ? `${idPrefix}-restore-phrase`
                        : `${idPrefix}-restore-word-0`
                    }
                    className="text-xs font-medium text-ink-secondary"
                  >
                    24-Word Recovery Phrase
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (mnemonicInputStyle === 'paste') {
                        const existing = splitMnemonicWords(pastePhrase);
                        setWordInputs(
                          Array.from({ length: 24 }, (_, idx) => existing[idx] ?? '')
                        );
                        setMnemonicInputStyle('words');
                      } else {
                        setPastePhrase(normalizeMnemonic(wordInputs.join(' ')));
                        setActiveWordIdx(null);
                        setMnemonicInputStyle('paste');
                      }
                    }}
                    className="font-mono text-xs text-brand-primary underline"
                  >
                    {mnemonicInputStyle === 'paste'
                      ? 'Enter word by word'
                      : 'Paste full phrase'}
                  </button>
                </div>

                {mnemonicInputStyle === 'paste' ? (
                  <textarea
                    id={`${idPrefix}-restore-phrase`}
                    rows={3}
                    value={pastePhrase}
                    onChange={(ev) => setPastePhrase(ev.target.value)}
                    placeholder="Enter or paste your 24 recovery words separated by spaces"
                    spellCheck={false}
                    autoComplete="off"
                    className="w-full rounded-sm border border-hairline bg-void px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
                  />
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {wordInputs.map((word, idx) => (
                        <div key={`slot-${idx + 1}`} className="relative">
                          <label
                            htmlFor={`${idPrefix}-restore-word-${idx}`}
                            className="sr-only"
                          >
                            Recovery word {idx + 1}
                          </label>
                          <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-[11px] tabular-nums text-ink-muted">
                            {idx + 1}.
                          </span>
                          <input
                            id={`${idPrefix}-restore-word-${idx}`}
                            type="text"
                            value={word}
                            onFocus={() => setActiveWordIdx(idx)}
                            onChange={(ev) => {
                              const val = ev.target.value;
                              if (val.trim().includes(' ')) {
                                const pasted = splitMnemonicWords(val);
                                if (pasted.length > 1) {
                                  setWordInputs((prev) => {
                                    const next = [...prev];
                                    for (let offset = 0; offset < pasted.length && idx + offset < 24; offset++) {
                                      next[idx + offset] = pasted[offset] ?? '';
                                    }
                                    return next;
                                  });
                                  setActiveWordIdx(null);
                                  return;
                                }
                              }
                              setWordInputs((prev) => {
                                const next = [...prev];
                                next[idx] = val.trim().toLowerCase();
                                return next;
                              });
                            }}
                            autoComplete="off"
                            spellCheck={false}
                            className="w-full rounded-xs border border-hairline bg-void py-1.5 pl-7 pr-2 font-mono text-xs text-ink-primary"
                          />
                        </div>
                      ))}
                    </div>

                    {wordSuggestions.length > 0 && activeWordIdx !== null && (
                      <div
                        aria-label="Word suggestions"
                        className="flex flex-wrap items-center gap-1.5 rounded-xs border border-hairline bg-void p-2"
                      >
                        <span className="font-mono text-[11px] text-ink-muted">
                          Suggestions:
                        </span>
                        {wordSuggestions.map((suggestion) => (
                          <button
                            key={suggestion}
                            type="button"
                            onClick={() => {
                              const targetIdx = activeWordIdx;
                              setWordInputs((prev) => {
                                const next = [...prev];
                                next[targetIdx] = suggestion;
                                return next;
                              });
                              setActiveWordIdx(targetIdx < 23 ? targetIdx + 1 : null);
                            }}
                            className="rounded-xs border border-hairline bg-raised px-2 py-0.5 font-mono text-xs text-ink-primary hover:border-brand-primary"
                          >
                            {suggestion}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {(restorePreviewLoading || restorePreview || restorePreviewError) && (
                <div
                  data-testid={`${idPrefix}-restore-preview`}
                  className="rounded-sm border border-hairline bg-void p-3 text-xs"
                >
                  {restorePreviewLoading ? (
                    <p className="font-mono text-ink-secondary">
                      Deriving address preview…
                    </p>
                  ) : restorePreviewError ? (
                    <p className="text-semantic-danger">{restorePreviewError}</p>
                  ) : restorePreview ? (
                    <div className="space-y-1.5">
                      <p className="font-mono text-ink-secondary">
                        Address preview
                      </p>
                      <p className="break-all font-mono text-xs font-medium tabular-nums text-ink-primary">
                        {shortenZkAddress(restorePreview.address, 14, 10)}
                      </p>
                      <button
                        type="button"
                        onClick={() => setAdvancedOpen(true)}
                        className="font-mono text-xs text-brand-primary underline"
                      >
                        Not your address? Try another account type
                      </button>
                    </div>
                  ) : null}
                </div>
              )}

              <div>
                <label
                  htmlFor={`${idPrefix}-restore-label`}
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Wallet Name <span className="text-ink-muted">(optional)</span>
                </label>
                <input
                  id={`${idPrefix}-restore-label`}
                  type="text"
                  value={label}
                  onChange={(ev) => setLabel(ev.target.value)}
                  placeholder="e.g. Restored wallet"
                  maxLength={64}
                  autoComplete="off"
                  className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                />
              </div>

              <div className={compact ? 'space-y-3' : 'grid grid-cols-1 gap-4 sm:grid-cols-2'}>
                <div>
                  <label
                    htmlFor={`${idPrefix}-restore-passphrase`}
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    New Wallet Password
                  </label>
                  <input
                    id={`${idPrefix}-restore-passphrase`}
                    type="password"
                    value={password}
                    onChange={(ev) => setPassword(ev.target.value)}
                    placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters`}
                    autoComplete="new-password"
                    aria-describedby={`${idPrefix}-restore-passphrase-help`}
                    className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-restore-confirm`}
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Confirm Wallet Password
                  </label>
                  <input
                    id={`${idPrefix}-restore-confirm`}
                    type="password"
                    value={confirmPassword}
                    onChange={(ev) => setConfirmPassword(ev.target.value)}
                    placeholder="Repeat password"
                    autoComplete="new-password"
                    className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                  />
                </div>
              </div>

              <PasswordStrengthMeter
                id={`${idPrefix}-restore-passphrase-help`}
                password={password}
              />

              {renderAdvancedAccordion()}

              <button
                type="submit"
                disabled={!hydrated || busy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                <span>{busy ? 'Restoring wallet...' : 'Restore Wallet'}</span>
              </button>
            </form>
          )}

          {restoreMethod === 'seed-hex' && (
            <form
              onSubmit={(ev) => void handleRestoreSeedHex(ev)}
              className="space-y-4"
            >
              <div>
                <label
                  htmlFor={`${idPrefix}-import-seed`}
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Legacy 64-Hex Seed (32 bytes)
                </label>
                <textarea
                  id={`${idPrefix}-import-seed`}
                  rows={3}
                  value={seedHexInput}
                  onChange={(ev) => setSeedHexInput(ev.target.value)}
                  placeholder="Paste 64-character hex seed (optional 0x prefix)"
                  spellCheck={false}
                  autoComplete="off"
                  className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
                />
              </div>

              {(restorePreviewLoading || restorePreview || restorePreviewError) && (
                <div className="rounded-sm border border-hairline bg-void p-3 text-xs">
                  {restorePreviewLoading ? (
                    <p className="font-mono text-ink-secondary">
                      Deriving address preview…
                    </p>
                  ) : restorePreviewError ? (
                    <p className="text-semantic-danger">{restorePreviewError}</p>
                  ) : restorePreview ? (
                    <div className="space-y-1.5">
                      <p className="font-mono text-ink-secondary">
                        Address preview
                      </p>
                      <p className="break-all font-mono text-xs font-medium tabular-nums text-ink-primary">
                        {shortenZkAddress(restorePreview.address, 14, 10)}
                      </p>
                      <button
                        type="button"
                        onClick={() => setAdvancedOpen(true)}
                        className="font-mono text-xs text-brand-primary underline"
                      >
                        Not your address? Try another account type
                      </button>
                    </div>
                  ) : null}
                </div>
              )}

              <div className={compact ? 'space-y-3' : 'grid grid-cols-1 gap-4 sm:grid-cols-2'}>
                <div>
                  <label
                    htmlFor={`${idPrefix}-import-passphrase`}
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    New Wallet Password
                  </label>
                  <input
                    id={`${idPrefix}-import-passphrase`}
                    type="password"
                    value={password}
                    onChange={(ev) => setPassword(ev.target.value)}
                    placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters`}
                    autoComplete="new-password"
                    aria-describedby={`${idPrefix}-import-passphrase-help`}
                    className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-import-confirm`}
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Confirm Wallet Password
                  </label>
                  <input
                    id={`${idPrefix}-import-confirm`}
                    type="password"
                    value={confirmPassword}
                    onChange={(ev) => setConfirmPassword(ev.target.value)}
                    placeholder="Repeat password"
                    autoComplete="new-password"
                    className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                  />
                </div>
              </div>

              <PasswordStrengthMeter
                id={`${idPrefix}-import-passphrase-help`}
                password={password}
              />

              {renderAdvancedAccordion()}

              <button
                type="submit"
                disabled={!hydrated || busy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                <span>{busy ? 'Restoring wallet...' : 'Restore from Legacy Seed'}</span>
              </button>
            </form>
          )}

          {restoreMethod === 'backup-json' && (
            <form
              onSubmit={(ev) => void handleRestoreBackup(ev)}
              className="space-y-4"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor={`${idPrefix}-backup-json`}
                    className="text-xs font-medium text-ink-secondary"
                  >
                    Encrypted Backup JSON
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
                  id={`${idPrefix}-backup-json`}
                  rows={4}
                  value={backupJson}
                  onChange={(ev) => setBackupJson(ev.target.value)}
                  placeholder='{"schema":1,"address":"zk1...","encrypted":{...}}'
                  spellCheck={false}
                  className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-backup-passphrase`}
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Wallet Password
                </label>
                <input
                  id={`${idPrefix}-backup-passphrase`}
                  type="password"
                  value={password}
                  onChange={(ev) => setPassword(ev.target.value)}
                  placeholder="Password used when backup was saved"
                  autoComplete="current-password"
                  className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted"
                />
              </div>

              <button
                type="submit"
                disabled={!hydrated || busy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{busy ? 'Decrypting backup...' : 'Restore from Backup'}</span>
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
