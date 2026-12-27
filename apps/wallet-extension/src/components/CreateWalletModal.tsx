// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { shortenAddress } from '../lib/address';
import { errMessage } from '../lib/format';
import {
  generateRandomSeedHex,
  pickConfirmPositions,
  resolveWalletName,
  seedHexToMnemonic,
  splitMnemonicWords,
} from '../lib/recovery';
import {
  type LocalHybridScheme,
  restoreLocalHybridWalletFromSeed,
} from '../lib/sign';
import { keyIdHexToZkAddress } from '../lib/testnet';
import {
  listStoredWalletNames,
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  saveWalletToStorage,
  TESTNET_ONLY_WALLET_WARNING,
  validateNewVaultPassphrase,
} from '../lib/wallet';
import { AdvancedSchemeAccordion } from './AdvancedSchemeAccordion';
import { PasswordStrengthMeter } from './PasswordStrengthMeter';
import { RecoveryWordsGrid } from './RecoveryWordsGrid';
import { styles } from './styles';

type CreateStep = 1 | 2 | 3 | 4;

const BACKUP_WAIT_SECONDS = 5;

interface Props {
  onClose: () => void;
  onCreated: (passphrase: string, name: string) => Promise<void>;
}

export const CreateWalletModal: React.FC<Props> = ({ onClose, onCreated }) => {
  const [step, setStep] = useState<CreateStep>(1);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [scheme, setScheme] = useState<LocalHybridScheme>('hybrid-ed25519-mldsa65');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [pendingSeedHex, setPendingSeedHex] = useState('');
  const [pendingWords, setPendingWords] = useState<string[]>([]);
  const [confirmPositions, setConfirmPositions] = useState<[number, number, number]>([
    3, 11, 20,
  ]);
  const [confirmInputs, setConfirmInputs] = useState<[string, string, string]>([
    '',
    '',
    '',
  ]);
  const [backupTimer, setBackupTimer] = useState(BACKUP_WAIT_SECONDS);
  const [readyAddress, setReadyAddress] = useState('');
  const [readyName, setReadyName] = useState('');
  const [copiedAddr, setCopiedAddr] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);

  const scrubSecrets = useCallback(() => {
    setPendingSeedHex('');
    setPendingWords([]);
    setPassword('');
    setConfirm('');
    setConfirmInputs(['', '', '']);
  }, []);

  const handleClose = useCallback(() => {
    scrubSecrets();
    onClose();
  }, [onClose, scrubSecrets]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setPendingSeedHex('');
      setPendingWords([]);
      setPassword('');
      setConfirm('');
      setConfirmInputs(['', '', '']);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [handleClose]);

  useEffect(() => {
    if (step !== 2 || backupTimer <= 0) return;
    const timer = setTimeout(() => {
      if (mountedRef.current) {
        setBackupTimer((prev) => Math.max(0, prev - 1));
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [step, backupTimer]);

  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (trimmedName.length > 32) {
      setError('Wallet name must be 32 characters or fewer.');
      return;
    }

    const pwError = validateNewVaultPassphrase(password);
    if (pwError !== null) {
      setError(pwError);
      return;
    }
    if (password !== confirm) {
      setError('Wallet passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const freshSeed = generateRandomSeedHex();
      const phrase = seedHexToMnemonic(freshSeed);
      const words = splitMnemonicWords(phrase);
      if (!mountedRef.current) return;
      setPendingSeedHex(freshSeed);
      setPendingWords(words);
      setConfirmPositions(pickConfirmPositions());
      setConfirmInputs(['', '', '']);
      setBackupTimer(BACKUP_WAIT_SECONDS);
      setStep(2);
    } catch (err: unknown) {
      setError(errMessage(err, 'Failed to generate recovery words.'));
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleConfirmWordsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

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
      setError(
        wrongPositions.length === 1
          ? `Word #${wrongPositions[0]} does not match your recovery phrase. Check your backup and try again.`
          : `Words #${wrongPositions.join(', #')} do not match your recovery phrase. Check your backup and try again.`
      );
      return;
    }

    const chosenSeed = pendingSeedHex;
    const chosenPassword = password;
    const chosenScheme = scheme;
    const rawName = name;

    setBusy(true);
    try {
      const existingNames = await listStoredWalletNames();
      const finalName = resolveWalletName(rawName, existingNames);
      const wallet = await restoreLocalHybridWalletFromSeed(chosenScheme, chosenSeed);
      const zkAddress = keyIdHexToZkAddress(wallet.keyIdHex);

      await saveWalletToStorage(
        finalName,
        wallet.address,
        {
          scheme: wallet.scheme,
          classicalPkHex: wallet.classicalPkHex,
          pqPkHex: wallet.pqPkHex,
          classicalSkHex: wallet.classicalSkHex,
          pqSkHex: wallet.pqSkHex,
          keyIdHex: wallet.keyIdHex,
          ethAddress: wallet.ethAddress,
          seedHex: chosenSeed.toLowerCase(),
        },
        chosenPassword
      );

      // Immediately scrub plaintext recovery phrase, seed, and password from React state.
      scrubSecrets();
      await onCreated(chosenPassword, finalName);

      if (!mountedRef.current) return;
      setReadyName(finalName);
      setReadyAddress(zkAddress);
      setStep(4);
    } catch (err: unknown) {
      setError(errMessage(err, 'Failed to save encrypted wallet.'));
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const renderStepIndicator = () => {
    const steps: ReadonlyArray<{ num: CreateStep; label: string }> = [
      { num: 1, label: 'Password' },
      { num: 2, label: 'Save' },
      { num: 3, label: 'Confirm' },
      { num: 4, label: 'Ready' },
    ];
    return (
      <ol
        aria-label="Wallet creation progress"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: '4px',
          listStyle: 'none',
          margin: 0,
          padding: 0,
        }}
      >
        {steps.map((s) => {
          const isCurrent = step === s.num;
          const isDone = step > s.num;
          return (
            <li
              key={s.num}
              style={{
                borderRadius: 'var(--radius-sm)',
                border: `1px solid ${
                  isCurrent
                    ? 'var(--brand-primary)'
                    : isDone
                      ? 'rgba(16, 185, 129, 0.45)'
                      : 'var(--border-hairline)'
                }`,
                backgroundColor: isCurrent
                  ? 'var(--brand-primary-subtle)'
                  : isDone
                    ? 'var(--semantic-ok-subtle)'
                    : 'var(--bg-void)',
                color: isCurrent
                  ? 'var(--brand-primary)'
                  : isDone
                    ? 'var(--semantic-ok)'
                    : 'var(--ink-muted)',
                padding: '4px 2px',
                textAlign: 'center',
                fontFamily: 'var(--font-mono)',
                fontSize: '10px',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {s.num}. {s.label}
            </li>
          );
        })}
      </ol>
    );
  };

  return (
    <div
      className="zekko-modal-fade-in"
      style={styles.modalOverlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-title"
    >
      <div style={styles.modalContent}>
        <h3 id="create-title" style={styles.modalTitle}>
          {step === 1
            ? 'Create Wallet'
            : step === 2
              ? 'Save Your 24 Recovery Words'
              : step === 3
                ? 'Confirm 3 Recovery Words'
                : 'Your wallet is ready'}
        </h3>

        {renderStepIndicator()}

        {error && (
          <div role="alert" style={styles.errorBox}>
            {error}
          </div>
        )}

        {step === 1 && (
          <>
            <div role="note" style={styles.signalBox}>
              {TESTNET_ONLY_WALLET_WARNING}
            </div>
            <form onSubmit={(e) => void handleStep1Submit(e)} style={styles.form}>
              <div style={styles.inputGroup}>
                <label htmlFor="create-name" style={styles.label}>
                  Wallet Name{' '}
                  <span style={{ color: 'var(--ink-muted)' }}>(optional)</span>
                </label>
                <input
                  id="create-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  style={styles.input}
                  maxLength={32}
                  autoComplete="off"
                  placeholder="e.g. Main testnet wallet"
                />
              </div>

              <div style={styles.inputGroup}>
                <label htmlFor="create-pass" style={styles.label}>
                  Wallet Password
                </label>
                <input
                  id="create-pass"
                  type="password"
                  autoComplete="new-password"
                  placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters`}
                  aria-describedby="create-pass-help"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={styles.input}
                />
              </div>

              <div style={styles.inputGroup}>
                <label htmlFor="create-pass2" style={styles.label}>
                  Confirm Wallet Password
                </label>
                <input
                  id="create-pass2"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Repeat password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  style={styles.input}
                />
              </div>

              <PasswordStrengthMeter id="create-pass-help" password={password} />

              <AdvancedSchemeAccordion
                namePrefix="create"
                scheme={scheme}
                onChangeScheme={setScheme}
                open={advancedOpen}
                onToggle={() => setAdvancedOpen((prev) => !prev)}
              />

              <div style={styles.modalActions}>
                <button type="button" onClick={handleClose} style={styles.modalCancelBtn}>
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  style={{ ...styles.modalSubmitBtn, ...(busy ? styles.btnDisabled : {}) }}
                >
                  {busy ? 'Generating...' : 'Continue'}
                </button>
              </div>
            </form>
          </>
        )}

        {step === 2 && (
          <>
            <p style={styles.modalDesc}>
              Write these 24 words down in order and keep them offline. They are your only
              backup if you clear this browser or forget your wallet password.
            </p>
            <RecoveryWordsGrid words={pendingWords} defaultRevealed />
            <div style={styles.modalActions}>
              <button
                type="button"
                onClick={() => {
                  scrubSecrets();
                  setError(null);
                  setStep(1);
                }}
                style={styles.modalCancelBtn}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={backupTimer > 0}
                onClick={() => {
                  setError(null);
                  setStep(3);
                }}
                style={{
                  ...styles.modalSubmitBtn,
                  ...(backupTimer > 0 ? styles.btnDisabled : {}),
                }}
              >
                {backupTimer > 0
                  ? `I wrote them down (${backupTimer}s)`
                  : 'I wrote them down'}
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <form onSubmit={(e) => void handleConfirmWordsSubmit(e)} style={styles.form}>
            <p style={styles.modalDesc}>
              Enter the matching words from your backup to confirm you saved them. Your
              wallet is not saved until all 3 match.
            </p>
            {confirmPositions.map((pos, idx) => (
              <div key={pos} style={styles.inputGroup}>
                <label htmlFor={`create-confirm-word-${idx}`} style={styles.label}>
                  Word #{pos + 1}
                </label>
                <input
                  id={`create-confirm-word-${idx}`}
                  type="text"
                  value={confirmInputs[idx] ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setConfirmInputs((prev) => {
                      const next: [string, string, string] = [prev[0], prev[1], prev[2]];
                      next[idx] = val;
                      return next;
                    });
                  }}
                  placeholder={`Enter word #${pos + 1}`}
                  autoComplete="off"
                  spellCheck={false}
                  style={{ ...styles.input, fontFamily: 'var(--font-mono)' }}
                />
              </div>
            ))}
            <div style={styles.modalActions}>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep(2);
                }}
                style={styles.modalCancelBtn}
              >
                Back
              </button>
              <button
                type="submit"
                disabled={busy}
                style={{ ...styles.modalSubmitBtn, ...(busy ? styles.btnDisabled : {}) }}
              >
                {busy ? 'Saving...' : 'Confirm & Save Wallet'}
              </button>
            </div>
          </form>
        )}

        {step === 4 && (
          <>
            <div role="status" style={styles.okBox}>
              Your 24 recovery words have been cleared from this screen. Your wallet is
              encrypted on this device only.
            </div>
            <div style={styles.addressBox}>
              <div style={styles.addressLabel}>
                {readyName ? `${readyName} · Your Zekko address` : 'Your Zekko address'}
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(readyAddress);
                  setCopiedAddr(true);
                  setTimeout(() => setCopiedAddr(false), 1800);
                }}
                style={{
                  ...styles.addressText,
                  background: 'none',
                  border: 'none',
                  width: '100%',
                  textAlign: 'left',
                }}
              >
                <span>{shortenAddress(readyAddress, 14, 10)}</span>
                <span style={{ fontSize: '10px', color: 'var(--ink-secondary)' }}>
                  {copiedAddr ? 'Copied' : 'Copy'}
                </span>
              </button>
            </div>
            <button type="button" onClick={handleClose} style={styles.primaryBtn}>
              Done
            </button>
          </>
        )}
      </div>
    </div>
  );
};
