// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import { styles } from './styles';

interface Props {
  passphrase: string;
  setPassphrase: (v: string) => void;
  unlockError: string | null;
  onUnlock: (e: React.FormEvent) => void;
  onCreate: () => void;
  onRestore: () => void;
  hasWallets: boolean;
}

export const LockedView: React.FC<Props> = ({
  passphrase,
  setPassphrase,
  unlockError,
  onUnlock,
  onCreate,
  onRestore,
  hasWallets,
}) => {
  if (hasWallets) {
    return (
      <div style={styles.lockPanel}>
        <h2 style={styles.panelTitle}>Unlock PQ Vault</h2>
        <p style={styles.panelDesc}>
          Enter your passphrase to decrypt local hybrid keys stored on this device.
        </p>
        {unlockError && (
          <div role="alert" style={styles.errorBox}>
            {unlockError}
          </div>
        )}
        <form onSubmit={onUnlock} style={styles.form}>
          <label htmlFor="unlock-pass" style={styles.label}>
            Passphrase
          </label>
          <input
            id="unlock-pass"
            type="password"
            autoComplete="current-password"
            placeholder="Enter passphrase"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            style={styles.input}
          />
          <button type="submit" style={styles.primaryBtn}>
            Unlock
          </button>
        </form>
        <div style={styles.divider}>or</div>
        <button type="button" onClick={onRestore} style={styles.secondaryBtn}>
          Restore from 32-byte seed
        </button>
      </div>
    );
  }

  return (
    <div style={styles.lockPanel}>
      <div style={styles.welcomeMark} aria-hidden="true" />
      <h2 style={styles.panelTitle}>Zekko PQ Custody</h2>
      <p style={styles.panelDesc}>
        Standalone post-quantum hybrid wallet powered by pure-Rust FIPS 204 ML-DSA-65
        WASM. Supports Ed25519 (Solana/Cosmos/Zekko) and secp256k1 (Bitcoin/Ethereum)
        with 100% local signing and verification.
      </p>
      <button type="button" onClick={onCreate} style={styles.primaryBtn}>
        Create PQ hybrid wallet
      </button>
      <button
        type="button"
        onClick={onRestore}
        style={{ ...styles.secondaryBtn, marginTop: '8px' }}
      >
        Restore from 32-byte seed
      </button>
    </div>
  );
};
