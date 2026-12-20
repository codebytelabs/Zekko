// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import { TESTNET_ONLY_WALLET_WARNING } from '../lib/wallet';
import { ZekkoMark } from './ZekkoMark';
import { styles } from './styles';

interface Props {
  passphrase: string;
  setPassphrase: (v: string) => void;
  unlockError: string | null;
  onUnlock: (e: React.FormEvent) => void;
  onCreate: () => void;
  onRestore: () => void;
  hasWallets: boolean;
  pendingApprovalOrigin?: string | null;
}

export const LockedView: React.FC<Props> = ({
  passphrase,
  setPassphrase,
  unlockError,
  onUnlock,
  onCreate,
  onRestore,
  hasWallets,
  pendingApprovalOrigin,
}) => {
  if (hasWallets) {
    return (
      <div style={styles.lockPanel}>
        <div style={styles.welcomeMark}>
          <ZekkoMark size={32} />
        </div>
        <h2 style={styles.panelTitle}>Unlock Sovereign Vault</h2>
        <p style={styles.panelDesc}>
          Enter your passphrase to decrypt local FIPS 204 hybrid keys stored on this device.
        </p>
        {pendingApprovalOrigin && (
          <div role="status" style={{ ...styles.signalBox, width: '100%', marginBottom: '10px', textAlign: 'left' }}>
            Pending dApp request from{' '}
            <span style={{ fontFamily: 'var(--font-mono)' }}>{pendingApprovalOrigin}</span>.
            Unlock to review and approve or reject.
          </div>
        )}
        {unlockError && (
          <div role="alert" style={{ ...styles.errorBox, width: '100%', marginBottom: '10px' }}>
            {unlockError}
          </div>
        )}
        <form onSubmit={onUnlock} style={styles.form}>
          <label htmlFor="unlock-pass" style={{ ...styles.label, textAlign: 'left' }}>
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
            Unlock Vault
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
      <div style={styles.welcomeMark}>
        <ZekkoMark size={36} />
      </div>
      <h2 style={styles.panelTitle}>Zekko Sovereign Vault</h2>
      <p style={styles.panelDesc}>
        Post-quantum hybrid wallet powered by pure-Rust NIST FIPS 204 ML-DSA-65
        WASM. Supports Ed25519 + secp256k1 with 100% local signing and live
        Testnet sync.
      </p>
      <div role="note" style={{ ...styles.signalBox, width: '100%', marginBottom: '12px', textAlign: 'left' }}>
        {TESTNET_ONLY_WALLET_WARNING}
      </div>
      {pendingApprovalOrigin && (
        <div role="status" style={{ ...styles.signalBox, width: '100%', marginBottom: '10px', textAlign: 'left' }}>
          Create or restore a wallet to review the pending request from{' '}
          <span style={{ fontFamily: 'var(--font-mono)' }}>{pendingApprovalOrigin}</span>.
        </div>
      )}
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
