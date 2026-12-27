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
        <h2 style={styles.panelTitle}>Unlock Zekko Wallet</h2>
        <p style={styles.panelDesc}>
          Enter your wallet password to unlock the keys stored on this device.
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
            Wallet Password
          </label>
          <input
            id="unlock-pass"
            type="password"
            autoComplete="current-password"
            placeholder="Enter wallet password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            style={styles.input}
          />
          <button type="submit" style={styles.primaryBtn}>
            Unlock Wallet
          </button>
        </form>
        <div style={styles.divider}>or</div>
        <button type="button" onClick={onRestore} style={styles.secondaryBtn}>
          Restore with 24 recovery words
        </button>
      </div>
    );
  }

  return (
    <div style={styles.lockPanel}>
      <div style={styles.welcomeMark}>
        <ZekkoMark size={36} />
      </div>
      <h2 style={styles.panelTitle}>Zekko Wallet</h2>
      <p style={styles.panelDesc}>
        Post-quantum testnet wallet with local signing in your browser. Backed up by
        24 recovery words — encrypted on this device only.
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
        Create Wallet
      </button>
      <button
        type="button"
        onClick={onRestore}
        style={{ ...styles.secondaryBtn, marginTop: '8px' }}
      >
        Restore with 24 recovery words
      </button>
    </div>
  );
};
