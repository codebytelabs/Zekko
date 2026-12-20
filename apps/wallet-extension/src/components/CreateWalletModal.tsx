// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useEffect, useState } from 'react';
import { errMessage } from '../lib/format';
import {
  createLocalHybridWallet,
  type LocalHybridScheme,
  type LocalHybridWallet,
} from '../lib/sign';
import { keyIdHexToZkAddress } from '../lib/testnet';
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
  onCreated: (passphrase: string, name: string) => Promise<void>;
}

export const CreateWalletModal: React.FC<Props> = ({ onClose, onCreated }) => {
  const [name, setName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [scheme, setScheme] = useState<LocalHybridScheme>('hybrid-ed25519-mldsa65');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    name: string;
    wallet: LocalHybridWallet;
    zkAddress: string;
  } | null>(null);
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

  const generate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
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
      const wallet = await createLocalHybridWallet(scheme);
      const zkAddress = keyIdHexToZkAddress(wallet.keyIdHex);
      setPending({ name, wallet, zkAddress });
    } catch (err: unknown) {
      setError(errMessage(err, 'Local WASM key generation failed.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmSave = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const { wallet } = pending;
      await saveWalletToStorage(
        pending.name,
        wallet.address,
        {
          scheme: wallet.scheme,
          classicalPkHex: wallet.classicalPkHex,
          pqPkHex: wallet.pqPkHex,
          classicalSkHex: wallet.classicalSkHex,
          pqSkHex: wallet.pqSkHex,
          keyIdHex: wallet.keyIdHex,
          ethAddress: wallet.ethAddress,
        },
        passphrase
      );
      await onCreated(passphrase, pending.name);
    } catch (err: unknown) {
      setError(errMessage(err, 'Failed to save encrypted wallet'));
      setPending(null);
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
      aria-labelledby="create-title"
    >
      <div style={styles.modalContent}>
        {!pending ? (
          <>
            <h3 id="create-title" style={styles.modalTitle}>
              Create PQ Hybrid Account
            </h3>
            <div role="note" style={styles.signalBox}>
              {TESTNET_ONLY_WALLET_WARNING}
            </div>
            {error && (
              <div role="alert" style={styles.errorBox}>
                {error}
              </div>
            )}
            <form onSubmit={generate} style={styles.form}>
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
                    <div style={{ fontSize: '10px', opacity: 0.8 }}>Zekko / Solana / Cosmos</div>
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
                    <div style={{ fontSize: '10px', opacity: 0.8 }}>Zekko / EVM (0x)</div>
                  </button>
                </div>
              </div>
              <div style={styles.inputGroup}>
                <label htmlFor="create-name" style={styles.label}>
                  Account name
                </label>
                <input
                  id="create-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  style={styles.input}
                  placeholder="pq-vault-1"
                />
              </div>
              <div style={styles.inputGroup}>
                <label htmlFor="create-pass" style={styles.label}>
                  Passphrase (AES-GCM 600k PBKDF2, min {MIN_NEW_VAULT_PASSPHRASE_LENGTH} chars)
                </label>
                <input
                  id="create-pass"
                  type="password"
                  autoComplete="new-password"
                  placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters (spaces allowed)`}
                  aria-describedby="create-pass-help"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  style={styles.input}
                />
                <div
                  id="create-pass-help"
                  style={{ fontSize: '11px', color: 'var(--ink-secondary)', lineHeight: 1.4 }}
                >
                  {NEW_VAULT_PASSPHRASE_GUIDANCE} ({countCodePoints(passphrase)}/
                  {MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters)
                </div>
              </div>
              <div style={styles.inputGroup}>
                <label htmlFor="create-pass2" style={styles.label}>
                  Confirm passphrase
                </label>
                <input
                  id="create-pass2"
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
                  {busy ? 'Generating...' : 'Generate (WASM)'}
                </button>
              </div>
            </form>
          </>
        ) : (
          <>
            <h3 id="create-title" style={styles.modalTitle}>
              PQ Hybrid Keys Generated
            </h3>
            <p style={styles.modalDesc}>
              Generated locally via FIPS 204 WASM. Secret keys will be encrypted at rest in
              chrome.storage.local.
            </p>
            <div style={styles.addressBox}>
              <div style={styles.addressLabel}>Zekko Testnet Address (Bech32m)</div>
              <div style={{ ...styles.addressText, fontSize: '11px', wordBreak: 'break-all' as const }}>
                {pending.zkAddress}
              </div>
            </div>
            {pending.wallet.ethAddress && (
              <div style={styles.addressBox}>
                <div style={styles.addressLabel}>Derived EVM Address</div>
                <div style={{ ...styles.addressText, fontSize: '11px', wordBreak: 'break-all' as const }}>
                  {pending.wallet.ethAddress}
                </div>
              </div>
            )}
            <div style={styles.addressBox}>
              <div style={styles.addressLabel}>PQ Key Fingerprint (BLAKE3)</div>
              <div style={{ ...styles.addressText, fontSize: '11px', wordBreak: 'break-all' as const }}>
                {pending.wallet.keyIdHex}
              </div>
            </div>
            {error && (
              <div role="alert" style={styles.errorBox}>
                {error}
              </div>
            )}
            <div style={styles.modalActions}>
              <button
                type="button"
                onClick={confirmSave}
                disabled={busy}
                style={styles.modalSubmitBtn}
              >
                {busy ? 'Encrypting...' : 'Encrypt & Save Vault'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
