// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useEffect, useState } from 'react';
import { errMessage } from '../lib/format';
import {
  type LocalHybridScheme,
  restoreLocalHybridWalletFromSeed,
} from '../lib/sign';
import {
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  NEW_VAULT_PASSPHRASE_GUIDANCE,
  TESTNET_ONLY_WALLET_WARNING,
  countCodePoints,
  saveWalletToStorage,
  validateNewVaultPassphrase,
} from '../lib/wallet';
import { styles } from './styles';

interface Props {
  onClose: () => void;
  onRestored: (passphrase: string, name: string) => Promise<void>;
}

export const RestoreWalletModal: React.FC<Props> = ({ onClose, onRestored }) => {
  const [name, setName] = useState('');
  const [scheme, setScheme] = useState<LocalHybridScheme>('hybrid-ed25519-mldsa65');
  const [seedHex, setSeedHex] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = seedHex.trim().replace(/^0x/i, '');
    if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) {
      setError('Seed must be 32 bytes (64 hex characters).');
      return;
    }
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(name)) {
      setError('Name must be 1–32 chars (alphanumeric/hyphen/underscore).');
      return;
    }
    const passphraseError = validateNewVaultPassphrase(passphrase);
    if (passphraseError !== null) {
      setError(passphraseError);
      return;
    }
    if (passphrase !== confirm) {
      setError('Passphrases do not match.');
      return;
    }
    setBusy(true);
    try {
      const wallet = await restoreLocalHybridWalletFromSeed(scheme, cleaned);
      await saveWalletToStorage(
        name,
        wallet.address,
        {
          scheme: wallet.scheme,
          classicalPkHex: wallet.classicalPkHex,
          pqPkHex: wallet.pqPkHex,
          classicalSkHex: wallet.classicalSkHex,
          pqSkHex: wallet.pqSkHex,
          keyIdHex: wallet.keyIdHex,
          ethAddress: wallet.ethAddress,
          seedHex: cleaned.toLowerCase(),
        },
        passphrase
      );
      await onRestored(passphrase, name);
    } catch (err: unknown) {
      setError(errMessage(err, 'Deterministic WASM restore failed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="zekko-modal-fade-in"
      style={styles.modalOverlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="restore-title"
    >
      <div style={styles.modalContent}>
        <h3 id="restore-title" style={styles.modalTitle}>
          Restore from 32-byte Seed
        </h3>
        <p style={styles.modalDesc}>
          Deterministically derives both classical and ML-DSA-65 keys locally in WASM.
        </p>
        <div role="note" style={styles.signalBox}>
          {TESTNET_ONLY_WALLET_WARNING}
        </div>
        {error && (
          <div role="alert" style={styles.errorBox}>
            {error}
          </div>
        )}
        <form onSubmit={submit} style={styles.form}>
          <div style={styles.inputGroup}>
            <span style={styles.label}>Hybrid Signature Scheme</span>
            <div style={styles.toggleRow} role="group" aria-label="Hybrid signature scheme">
              <button
                type="button"
                style={{
                  ...styles.toggleBtn,
                  ...(scheme === 'hybrid-ed25519-mldsa65' ? styles.toggleBtnActive : {}),
                }}
                onClick={() => setScheme('hybrid-ed25519-mldsa65')}
                aria-pressed={scheme === 'hybrid-ed25519-mldsa65'}
              >
                Ed25519 + ML-DSA-65
              </button>
              <button
                type="button"
                style={{
                  ...styles.toggleBtn,
                  ...(scheme === 'hybrid-secp256k1-mldsa65' ? styles.toggleBtnActive : {}),
                }}
                onClick={() => setScheme('hybrid-secp256k1-mldsa65')}
                aria-pressed={scheme === 'hybrid-secp256k1-mldsa65'}
              >
                secp256k1 + ML-DSA-65
              </button>
            </div>
          </div>
          <div style={styles.inputGroup}>
            <label htmlFor="restore-seed" style={styles.label}>
              32-byte Master Seed (64 hex chars)
            </label>
            <textarea
              id="restore-seed"
              value={seedHex}
              onChange={(e) => setSeedHex(e.target.value)}
              style={{ ...styles.textarea, fontFamily: 'var(--font-mono)' }}
              rows={2}
              placeholder="0x... or 64 hex characters"
            />
          </div>
          <div style={styles.inputGroup}>
            <label htmlFor="restore-name" style={styles.label}>
              Account name
            </label>
            <input
              id="restore-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={styles.input}
            />
          </div>
          <div style={styles.inputGroup}>
            <label htmlFor="restore-pass" style={styles.label}>
              Passphrase (min {MIN_NEW_VAULT_PASSPHRASE_LENGTH} chars)
            </label>
            <input
              id="restore-pass"
              type="password"
              autoComplete="new-password"
              placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters (spaces allowed)`}
              aria-describedby="restore-pass-help"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              style={styles.input}
            />
            <div
              id="restore-pass-help"
              style={{ fontSize: '11px', color: 'var(--ink-secondary)', lineHeight: 1.4 }}
            >
              {NEW_VAULT_PASSPHRASE_GUIDANCE} ({countCodePoints(passphrase)}/
              {MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters)
            </div>
          </div>
          <div style={styles.inputGroup}>
            <label htmlFor="restore-pass2" style={styles.label}>
              Confirm passphrase
            </label>
            <input
              id="restore-pass2"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              style={styles.input}
            />
          </div>
          <div style={styles.modalActions}>
            <button type="button" onClick={onClose} style={styles.modalCancelBtn}>
              Cancel
            </button>
            <button type="submit" disabled={busy} style={styles.modalSubmitBtn}>
              {busy ? 'Deriving...' : 'Restore (WASM)'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
