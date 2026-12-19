// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useState } from 'react';
import { DecryptedWallet } from '../lib/wallet';
import { shortenAddress } from '../lib/address';
import { SignPanel } from './SignPanel';
import { VerifyPanel } from './VerifyPanel';
import { styles } from './styles';

interface Props {
  wallets: DecryptedWallet[];
  selectedIndex: number;
  setSelectedIndex: (i: number) => void;
  onDelete: (name: string) => Promise<void>;
  onCreate: () => void;
  onRestore: () => void;
  toast: (text: string, isError?: boolean) => void;
}

export const UnlockedView: React.FC<Props> = ({
  wallets,
  selectedIndex,
  setSelectedIndex,
  onDelete,
  onCreate,
  onRestore,
  toast,
}) => {
  const [tab, setTab] = useState<'sign' | 'verify' | 'vault'>('sign');
  const [verifyDraft, setVerifyDraft] = useState('');
  const current = wallets[selectedIndex];
  if (!current) return null;

  const isSecp256k1 = current.scheme === 'hybrid-secp256k1-mldsa65';
  const schemeLabel = isSecp256k1
    ? 'Hybrid secp256k1 + ML-DSA-65 (BTC/ETH)'
    : 'Hybrid Ed25519 + ML-DSA-65 (SOL/Cosmos/Zekko)';

  return (
    <>
      <div style={styles.walletPickerRow}>
        <label htmlFor="wallet-select" className="sr-only">
          Account
        </label>
        <select
          id="wallet-select"
          value={selectedIndex}
          onChange={(e) => setSelectedIndex(Number(e.target.value))}
          style={styles.walletSelect}
        >
          {wallets.map((w, idx) => (
            <option key={w.name} value={idx}>
              {w.name} ({shortenAddress(w.address, 8, 6)})
            </option>
          ))}
        </select>
      </div>

      {current.ethAddress && (
        <div style={styles.addressBox}>
          <div style={styles.addressLabel}>Derived EVM Address (secp256k1)</div>
          <button
            type="button"
            style={{
              ...styles.addressText,
              background: 'none',
              border: 'none',
              width: '100%',
              textAlign: 'left' as const,
            }}
            onClick={() => {
              void navigator.clipboard.writeText(current.ethAddress!);
              toast('EVM address copied');
            }}
          >
            {shortenAddress(current.ethAddress, 14, 12)}
            <span style={{ fontSize: '11px', color: 'var(--zekko-text-muted)' }}>Copy</span>
          </button>
        </div>
      )}

      <div style={styles.addressBox}>
        <div style={styles.addressLabel}>PQ Key Fingerprint (BLAKE3)</div>
        <button
          type="button"
          style={{
            ...styles.addressText,
            background: 'none',
            border: 'none',
            width: '100%',
            textAlign: 'left' as const,
          }}
          onClick={() => {
            void navigator.clipboard.writeText(current.keyIdHex);
            toast('PQ key fingerprint copied');
          }}
        >
          {shortenAddress(current.keyIdHex, 14, 12)}
          <span style={{ fontSize: '11px', color: 'var(--zekko-text-muted)' }}>Copy</span>
        </button>
      </div>
      <span style={styles.schemeBadge}>{schemeLabel}</span>

      <div style={styles.tabsRow} role="tablist">
        {(['sign', 'verify', 'vault'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            style={{ ...styles.tabBtn, ...(tab === t ? styles.tabBtnActive : {}) }}
          >
            {t === 'sign' ? 'Sign' : t === 'verify' ? 'Verify Envelope' : 'Vault'}
          </button>
        ))}
      </div>

      <div style={styles.tabContent} role="tabpanel">
        {tab === 'sign' && (
          <SignPanel
            wallet={current}
            onSendToVerify={(json) => {
              setVerifyDraft(json);
              setTab('verify');
            }}
            toast={toast}
          />
        )}

        {tab === 'verify' && <VerifyPanel initialEnvelopeJson={verifyDraft} />}

        {tab === 'vault' && (
          <div style={styles.settingsPanel}>
            <div style={styles.walletManagerBox}>
              <div style={styles.managerHeader}>Encrypted Accounts (Local)</div>
              {wallets.map((w) => (
                <div key={w.name} style={styles.managerItem}>
                  <div>
                    <div style={styles.managerName}>{w.name}</div>
                    <div style={styles.managerAddr}>
                      <span>{w.scheme}</span>
                      <span>{shortenAddress(w.address, 10, 6)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDelete(w.name)}
                    style={styles.deleteBtn}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
            <button type="button" onClick={onCreate} style={styles.primaryBtn}>
              Create another PQ wallet
            </button>
            <button
              type="button"
              onClick={onRestore}
              style={{ ...styles.secondaryBtn, marginTop: '8px' }}
            >
              Restore from 32-byte seed
            </button>
          </div>
        )}
      </div>
    </>
  );
};
