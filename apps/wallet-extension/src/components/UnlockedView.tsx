// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { shortenAddress } from '../lib/address';
import { errMessage } from '../lib/format';
import {
  getSchemeOption,
  isSecp256k1Scheme,
  seedHexToMnemonic,
  splitMnemonicWords,
} from '../lib/recovery';
import {
  DEFAULT_RPC_PRESETS,
  isAllowedRpcUrl,
  keyIdHexToZkAddress,
} from '../lib/testnet';
import {
  type DecryptedWallet,
  DecryptError,
  loadWalletSeedHexByName,
} from '../lib/wallet';
import { RecoveryWordsGrid } from './RecoveryWordsGrid';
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
  const [detailsOpen, setDetailsOpen] = useState(false);

  // "Show recovery words" modal state (re-authenticates with wallet password; scrubbed on close/switch/lock)
  const [revealOpen, setRevealOpen] = useState(false);
  const [revealPassword, setRevealPassword] = useState('');
  const [revealedWords, setRevealedWords] = useState<string[] | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);

  const current = wallets[selectedIndex];
  const zkAddress = useMemo(
    () => (current ? keyIdHexToZkAddress(current.keyIdHex) : ''),
    [current]
  );

  const closeAndScrubReveal = useCallback(() => {
    setRevealOpen(false);
    setRevealPassword('');
    setRevealedWords(null);
    setRevealError(null);
    setRevealBusy(false);
  }, []);

  // Always wipe plaintext recovery words on unmount (e.g., idle/manual lock) or wallet change.
  useEffect(() => {
    return () => {
      setRevealPassword('');
      setRevealedWords(null);
    };
  }, []);

  useEffect(() => {
    closeAndScrubReveal();
    setDetailsOpen(false);
  }, [current?.name, closeAndScrubReveal]);

  useEffect(() => {
    if (!revealOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAndScrubReveal();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [revealOpen, closeAndScrubReveal]);

  if (!current) return null;

  const schemeMeta = getSchemeOption(current.scheme);
  const hasCompanion0x = isSecp256k1Scheme(current.scheme) && Boolean(current.ethAddress);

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

  const handleRevealSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRevealError(null);
    if (!revealPassword) {
      setRevealError('Enter your wallet password to show recovery words.');
      return;
    }
    setRevealBusy(true);
    try {
      const seedHex = await loadWalletSeedHexByName(current.name, revealPassword);
      const phrase = seedHexToMnemonic(seedHex);
      const words = splitMnemonicWords(phrase);
      setRevealPassword('');
      setRevealedWords(words);
    } catch (err: unknown) {
      if (err instanceof DecryptError) {
        setRevealError('Incorrect wallet password.');
      } else {
        setRevealError(errMessage(err, 'Could not unlock recovery words.'));
      }
    } finally {
      setRevealBusy(false);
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
        <div style={styles.addressLabel}>Zekko Address</div>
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
            toast('Zekko address copied');
          }}
        >
          <span>{shortenAddress(zkAddress, 14, 10)}</span>
          <span style={{ fontSize: '10px', color: 'var(--ink-secondary)' }}>Copy</span>
        </button>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
        <span style={styles.schemeBadge}>
          {current.scheme === 'hybrid-ed25519-mldsa65'
            ? 'Standard account'
            : schemeMeta.label}
        </span>
        <button
          type="button"
          onClick={() => setDetailsOpen((prev) => !prev)}
          aria-expanded={detailsOpen}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--ink-secondary)',
            fontFamily: 'var(--font-mono)',
            fontSize: '10px',
            cursor: 'pointer',
            textDecoration: 'underline',
          }}
        >
          {detailsOpen ? 'Hide details' : 'Details'}
        </button>
      </div>

      {detailsOpen && (
        <div style={styles.walletManagerBox}>
          <div style={{ fontSize: '11px', color: 'var(--ink-secondary)' }}>
            <strong style={{ color: 'var(--ink-primary)' }}>{schemeMeta.technicalLabel}</strong>{' '}
            · {schemeMeta.technicalDetail}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '10px', color: 'var(--ink-secondary)' }}>
              Key fingerprint
            </span>
            <button
              type="button"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--ink-primary)',
                fontFamily: 'var(--font-mono)',
                fontVariantNumeric: 'tabular-nums',
                fontSize: '10px',
                cursor: 'pointer',
              }}
              onClick={() => {
                void navigator.clipboard.writeText(current.keyIdHex);
                toast('Key fingerprint copied');
              }}
            >
              {shortenAddress(current.keyIdHex, 8, 6)} · Copy
            </button>
          </div>
          {hasCompanion0x && current.ethAddress && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '10px', color: 'var(--ink-secondary)' }}>
                Companion 0x ID (not MetaMask)
              </span>
              <button
                type="button"
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--ink-primary)',
                  fontFamily: 'var(--font-mono)',
                  fontVariantNumeric: 'tabular-nums',
                  fontSize: '10px',
                  cursor: 'pointer',
                }}
                onClick={() => {
                  void navigator.clipboard.writeText(current.ethAddress!);
                  toast('Companion 0x ID copied');
                }}
              >
                {shortenAddress(current.ethAddress, 8, 6)} · Copy
              </button>
            </div>
          )}
        </div>
      )}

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
                  : 'Settings'}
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
              <div style={styles.managerHeader}>Recovery Backup</div>
              <div style={{ fontSize: '11px', color: 'var(--ink-secondary)', lineHeight: 1.4 }}>
                Your 24 recovery words restore this wallet on any Zekko app.
                Re-enter your wallet password to view them.
              </div>
              <button
                type="button"
                onClick={() => {
                  setRevealError(null);
                  setRevealPassword('');
                  setRevealedWords(null);
                  setRevealOpen(true);
                }}
                style={styles.secondaryBtn}
              >
                Show recovery words
              </button>
            </div>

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
              <div style={styles.managerHeader}>Wallets on This Device</div>
              {wallets.map((w) => (
                <div key={w.name} style={styles.managerItem}>
                  <div style={{ minWidth: 0 }}>
                    <div style={styles.managerName}>{w.name}</div>
                    <div style={styles.managerAddr}>
                      <span>{getSchemeOption(w.scheme).technicalLabel}</span>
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
              Create another wallet
            </button>
            <button
              type="button"
              onClick={onRestore}
              style={styles.secondaryBtn}
            >
              Restore with 24 recovery words
            </button>
          </div>
        )}
      </div>

      {revealOpen && (
        <div
          className="zekko-modal-fade-in"
          style={styles.modalOverlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="reveal-title"
        >
          <div style={styles.modalContent}>
            <h3 id="reveal-title" style={styles.modalTitle}>
              Show recovery words
            </h3>
            {!revealedWords ? (
              <form onSubmit={(e) => void handleRevealSubmit(e)} style={styles.form}>
                <p style={styles.modalDesc}>
                  Enter your wallet password for <strong>{current.name}</strong> to
                  reveal your 24 recovery words.
                </p>
                {revealError && (
                  <div role="alert" style={styles.errorBox}>
                    {revealError}
                  </div>
                )}
                <div style={styles.inputGroup}>
                  <label htmlFor="reveal-wallet-password" style={styles.label}>
                    Wallet Password
                  </label>
                  <input
                    id="reveal-wallet-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Enter wallet password"
                    value={revealPassword}
                    onChange={(e) => setRevealPassword(e.target.value)}
                    style={styles.input}
                  />
                </div>
                <div style={styles.modalActions}>
                  <button
                    type="button"
                    onClick={closeAndScrubReveal}
                    style={styles.modalCancelBtn}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={revealBusy}
                    style={{
                      ...styles.modalSubmitBtn,
                      ...(revealBusy ? styles.btnDisabled : {}),
                    }}
                  >
                    {revealBusy ? 'Unlocking...' : 'Reveal words'}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div role="note" style={styles.signalBox}>
                  Never share these 24 words. Anyone with them controls this wallet.
                </div>
                <RecoveryWordsGrid words={revealedWords} defaultRevealed={false} />
                <button
                  type="button"
                  onClick={closeAndScrubReveal}
                  style={styles.primaryBtn}
                >
                  Hide & close
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
};
