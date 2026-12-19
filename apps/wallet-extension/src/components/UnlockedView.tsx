// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useMemo, useState } from 'react';
import { shortenAddress } from '../lib/address';
import {
  DEFAULT_RPC_PRESETS,
  isAllowedRpcUrl,
  keyIdHexToZkAddress,
} from '../lib/testnet';
import type { DecryptedWallet } from '../lib/wallet';
import { SignPanel } from './SignPanel';
import { TestnetPanel } from './TestnetPanel';
import { VerifyPanel } from './VerifyPanel';
import { styles } from './styles';

interface Props {
  wallets: DecryptedWallet[];
  selectedIndex: number;
  setSelectedIndex: (i: number) => void;
  rpcUrl: string;
  onChangeRpcUrl: (nextUrl: string, presetId: string) => Promise<void>;
  approvedOrigins: string[];
  onRevokeOrigin: (origin: string) => Promise<void>;
  onDelete: (name: string) => Promise<void>;
  onCreate: () => void;
  onRestore: () => void;
  toast: (text: string, isError?: boolean) => void;
}

export const UnlockedView: React.FC<Props> = ({
  wallets,
  selectedIndex,
  setSelectedIndex,
  rpcUrl,
  onChangeRpcUrl,
  approvedOrigins,
  onRevokeOrigin,
  onDelete,
  onCreate,
  onRestore,
  toast,
}) => {
  const [tab, setTab] = useState<'testnet' | 'sign' | 'verify' | 'vault'>('testnet');
  const [verifyDraft, setVerifyDraft] = useState('');
  const [customRpcInput, setCustomRpcInput] = useState(rpcUrl);
  const [rpcError, setRpcError] = useState<string | null>(null);

  const current = wallets[selectedIndex];
  const zkAddress = useMemo(
    () => (current ? keyIdHexToZkAddress(current.keyIdHex) : ''),
    [current]
  );

  if (!current) return null;

  const isSecp256k1 = current.scheme === 'hybrid-secp256k1-mldsa65';
  const schemeLabel = isSecp256k1
    ? 'Hybrid secp256k1 + ML-DSA-65'
    : 'Hybrid Ed25519 + ML-DSA-65';

  const applyCustomRpc = async (e: React.FormEvent) => {
    e.preventDefault();
    setRpcError(null);
    if (!isAllowedRpcUrl(customRpcInput)) {
      setRpcError('RPC URL must use HTTPS, or HTTP on 127.0.0.1 / localhost.');
      return;
    }
    try {
      await onChangeRpcUrl(customRpcInput, 'custom');
      toast('RPC endpoint updated');
    } catch (err: unknown) {
      setRpcError(err instanceof Error ? err.message : 'Failed to update RPC endpoint');
    }
  };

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
              {w.name} ({shortenAddress(keyIdHexToZkAddress(w.keyIdHex), 8, 6)})
            </option>
          ))}
        </select>
      </div>

      <div style={styles.addressBox}>
        <div style={styles.addressLabel}>Zekko Testnet Address (Bech32m)</div>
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
            void navigator.clipboard.writeText(zkAddress);
            toast('Zekko zk1 address copied');
          }}
        >
          <span>{shortenAddress(zkAddress, 14, 10)}</span>
          <span style={{ fontSize: '10px', color: 'var(--ink-secondary)' }}>Copy</span>
        </button>
      </div>

      {current.ethAddress && (
        <div style={styles.addressBox}>
          <div style={styles.addressLabel}>Derived EVM Address (secp256k1)</div>
          <button
            type="button"
            style={{
              ...styles.addressText,
              color: 'var(--ink-primary)',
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
            <span>{shortenAddress(current.ethAddress, 12, 10)}</span>
            <span style={{ fontSize: '10px', color: 'var(--ink-secondary)' }}>Copy</span>
          </button>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
        <span style={styles.schemeBadge}>{schemeLabel}</span>
        <button
          type="button"
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--ink-secondary)',
            fontFamily: 'var(--font-mono)',
            fontVariantNumeric: 'tabular-nums',
            fontSize: '10px',
            cursor: 'pointer',
          }}
          onClick={() => {
            void navigator.clipboard.writeText(current.keyIdHex);
            toast('PQ key fingerprint copied');
          }}
        >
          KeyID: {shortenAddress(current.keyIdHex, 6, 4)}
        </button>
      </div>

      <div style={styles.tabsRow} role="tablist">
        {(['testnet', 'sign', 'verify', 'vault'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            style={{ ...styles.tabBtn, ...(tab === t ? styles.tabBtnActive : {}) }}
          >
            {t === 'testnet'
              ? 'Testnet'
              : t === 'sign'
                ? 'Sign'
                : t === 'verify'
                  ? 'Verify'
                  : 'Vault'}
          </button>
        ))}
      </div>

      <div style={styles.tabContent} role="tabpanel">
        {tab === 'testnet' && (
          <TestnetPanel
            wallet={current}
            zkAddress={zkAddress}
            rpcUrl={rpcUrl}
            toast={toast}
          />
        )}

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
              <div style={styles.managerHeader}>Testnet RPC Endpoint</div>
              <div style={styles.toggleRow}>
                {DEFAULT_RPC_PRESETS.map((preset) => {
                  const active = rpcUrl === preset.rpcUrl;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      style={{
                        ...styles.toggleBtn,
                        ...(active ? styles.toggleBtnActive : {}),
                      }}
                      onClick={() => {
                        setCustomRpcInput(preset.rpcUrl);
                        void onChangeRpcUrl(preset.rpcUrl, preset.id);
                      }}
                    >
                      {preset.id === 'zekko-public-testnet' ? 'Public Testnet' : 'Localhost'}
                    </button>
                  );
                })}
              </div>
              {rpcError && (
                <div role="alert" style={styles.errorBox}>
                  {rpcError}
                </div>
              )}
              <form onSubmit={(e) => void applyCustomRpc(e)} style={{ display: 'flex', gap: '6px' }}>
                <label htmlFor="custom-rpc-url" className="sr-only">
                  Custom RPC URL
                </label>
                <input
                  id="custom-rpc-url"
                  type="url"
                  value={customRpcInput}
                  onChange={(e) => setCustomRpcInput(e.target.value)}
                  placeholder="https://testnet-rpc.zekko.network"
                  style={{ ...styles.input, fontFamily: 'var(--font-mono)', fontSize: '11px', padding: '7px 9px' }}
                />
                <button
                  type="submit"
                  style={{ ...styles.refreshBtn, color: 'var(--brand-primary)', flexShrink: 0 }}
                >
                  Apply
                </button>
              </form>
            </div>

            <div style={styles.walletManagerBox}>
              <div style={styles.managerHeader}>Connected dApps (window.zekko)</div>
              {approvedOrigins.length === 0 ? (
                <div style={{ fontSize: '11px', color: 'var(--ink-secondary)' }}>
                  No dApp origins connected.
                </div>
              ) : (
                approvedOrigins.map((origin) => (
                  <div key={origin} style={styles.managerItem}>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '11px',
                        color: 'var(--ink-primary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {origin}
                    </span>
                    <button
                      type="button"
                      onClick={() => void onRevokeOrigin(origin)}
                      style={styles.deleteBtn}
                    >
                      Revoke
                    </button>
                  </div>
                ))
              )}
            </div>

            <div style={styles.walletManagerBox}>
              <div style={styles.managerHeader}>Encrypted Accounts (Local)</div>
              {wallets.map((w) => (
                <div key={w.name} style={styles.managerItem}>
                  <div style={{ minWidth: 0 }}>
                    <div style={styles.managerName}>{w.name}</div>
                    <div style={styles.managerAddr}>
                      <span>{w.scheme}</span>
                      <span>{shortenAddress(keyIdHexToZkAddress(w.keyIdHex), 8, 6)}</span>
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
              style={styles.secondaryBtn}
            >
              Restore from 32-byte seed
            </button>
          </div>
        )}
      </div>
    </>
  );
};
