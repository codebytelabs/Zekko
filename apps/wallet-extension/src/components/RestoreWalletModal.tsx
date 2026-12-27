// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { shortenAddress } from '../lib/address';
import { errMessage } from '../lib/format';
import {
  cleanSeedHexInput,
  isValidMnemonic,
  mnemonicToSeedHex,
  normalizeMnemonic,
  resolveWalletName,
  splitMnemonicWords,
  suggestMnemonicWords,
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
import { styles } from './styles';

type RestoreMethod = 'mnemonic' | 'seed-hex';

interface Props {
  onClose: () => void;
  onRestored: (passphrase: string, name: string) => Promise<void>;
}

export const RestoreWalletModal: React.FC<Props> = ({ onClose, onRestored }) => {
  const [restoreMethod, setRestoreMethod] = useState<RestoreMethod>('mnemonic');
  const [wordEntryMode, setWordEntryMode] = useState<'paste' | 'words'>('paste');

  const [pastePhrase, setPastePhrase] = useState('');
  const [wordInputs, setWordInputs] = useState<string[]>(() =>
    Array.from({ length: 24 }, () => '')
  );
  const [activeWordIdx, setActiveWordIdx] = useState<number | null>(null);
  const [seedHex, setSeedHex] = useState('');

  const [name, setName] = useState('');
  const [scheme, setScheme] = useState<LocalHybridScheme>('hybrid-ed25519-mldsa65');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const [previewAddress, setPreviewAddress] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);

  const scrubSecrets = useCallback(() => {
    setPastePhrase('');
    setWordInputs(Array.from({ length: 24 }, () => ''));
    setSeedHex('');
    setPassword('');
    setConfirm('');
    setActiveWordIdx(null);
  }, []);

  const handleClose = useCallback(() => {
    scrubSecrets();
    onClose();
  }, [onClose, scrubSecrets]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setPastePhrase('');
      setWordInputs(Array.from({ length: 24 }, () => ''));
      setSeedHex('');
      setPassword('');
      setConfirm('');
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

  const effectivePhrase = useMemo(() => {
    if (wordEntryMode === 'paste') {
      return normalizeMnemonic(pastePhrase);
    }
    return normalizeMnemonic(wordInputs.join(' '));
  }, [wordEntryMode, pastePhrase, wordInputs]);

  // Live zk1... preview without persisting anything
  useEffect(() => {
    let cancelled = false;
    const handle = setTimeout(() => {
      let candidateSeedHex: string | null = null;
      if (restoreMethod === 'mnemonic') {
        const words = splitMnemonicWords(effectivePhrase);
        if (words.length !== 24) {
          setPreviewAddress('');
          setPreviewError(null);
          setPreviewLoading(false);
          return;
        }
        if (!isValidMnemonic(effectivePhrase)) {
          setPreviewAddress('');
          setPreviewError('Invalid recovery phrase. Check spelling and word order.');
          setPreviewLoading(false);
          return;
        }
        try {
          candidateSeedHex = mnemonicToSeedHex(effectivePhrase);
        } catch {
          setPreviewAddress('');
          setPreviewError('Invalid recovery phrase. Check spelling and word order.');
          setPreviewLoading(false);
          return;
        }
      } else {
        const cleaned = cleanSeedHexInput(seedHex);
        if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) {
          setPreviewAddress('');
          setPreviewError(null);
          setPreviewLoading(false);
          return;
        }
        candidateSeedHex = cleaned;
      }

      setPreviewLoading(true);
      setPreviewError(null);
      void restoreLocalHybridWalletFromSeed(scheme, candidateSeedHex)
        .then((kp) => {
          if (!cancelled && mountedRef.current) {
            setPreviewAddress(keyIdHexToZkAddress(kp.keyIdHex));
            setPreviewLoading(false);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled && mountedRef.current) {
            setPreviewAddress('');
            setPreviewError(errMessage(err, 'Could not derive preview address.'));
            setPreviewLoading(false);
          }
        });
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [restoreMethod, effectivePhrase, seedHex, scheme]);

  const activeWordValue = activeWordIdx !== null ? (wordInputs[activeWordIdx] ?? '') : '';
  const wordSuggestions = useMemo(() => {
    if (activeWordIdx === null || !activeWordValue.trim()) {
      return [];
    }
    return suggestMnemonicWords(activeWordValue, 6);
  }, [activeWordIdx, activeWordValue]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    let derivedSeedHex: string;
    if (restoreMethod === 'mnemonic') {
      if (!isValidMnemonic(effectivePhrase)) {
        setError(
          'Enter a valid 24-word recovery phrase. Check spelling, word count, and word order.'
        );
        return;
      }
      try {
        derivedSeedHex = mnemonicToSeedHex(effectivePhrase);
      } catch (err: unknown) {
        setError(errMessage(err, 'Invalid 24-word recovery phrase.'));
        return;
      }
    } else {
      const cleaned = cleanSeedHexInput(seedHex);
      if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) {
        setError('Enter a valid 64-character hex seed.');
        return;
      }
      derivedSeedHex = cleaned.toLowerCase();
    }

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

    const chosenPassword = password;
    setBusy(true);
    try {
      const existingNames = await listStoredWalletNames();
      const finalName = resolveWalletName(trimmedName, existingNames);
      const wallet = await restoreLocalHybridWalletFromSeed(scheme, derivedSeedHex);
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
          seedHex: derivedSeedHex,
        },
        chosenPassword
      );
      scrubSecrets();
      await onRestored(chosenPassword, finalName);
    } catch (err: unknown) {
      setError(errMessage(err, 'Could not restore wallet.'));
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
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
          Restore Wallet
        </h3>
        <div role="note" style={styles.signalBox}>
          {TESTNET_ONLY_WALLET_WARNING}
        </div>

        <div style={styles.toggleRow} role="tablist" aria-label="Restore method">
          <button
            type="button"
            role="tab"
            aria-selected={restoreMethod === 'mnemonic'}
            onClick={() => {
              setRestoreMethod('mnemonic');
              setError(null);
            }}
            style={{
              ...styles.toggleBtn,
              fontSize: '11px',
              ...(restoreMethod === 'mnemonic' ? styles.toggleBtnActive : {}),
            }}
          >
            24 Recovery Words
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={restoreMethod === 'seed-hex'}
            onClick={() => {
              setRestoreMethod('seed-hex');
              setError(null);
            }}
            style={{
              ...styles.toggleBtn,
              fontSize: '11px',
              ...(restoreMethod === 'seed-hex' ? styles.toggleBtnActive : {}),
            }}
          >
            Legacy 64-hex seed
          </button>
        </div>

        {error && (
          <div role="alert" style={styles.errorBox}>
            {error}
          </div>
        )}

        <form onSubmit={(e) => void submit(e)} style={styles.form}>
          {restoreMethod === 'mnemonic' ? (
            <div style={styles.inputGroup}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <label
                  htmlFor={
                    wordEntryMode === 'paste' ? 'restore-phrase' : 'restore-word-0'
                  }
                  style={styles.label}
                >
                  24-word recovery phrase
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (wordEntryMode === 'paste') {
                      const existing = splitMnemonicWords(pastePhrase);
                      setWordInputs(
                        Array.from({ length: 24 }, (_, idx) => existing[idx] ?? '')
                      );
                      setWordEntryMode('words');
                    } else {
                      setPastePhrase(normalizeMnemonic(wordInputs.join(' ')));
                      setActiveWordIdx(null);
                      setWordEntryMode('paste');
                    }
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    ...styles.link,
                    fontSize: '10px',
                  }}
                >
                  {wordEntryMode === 'paste' ? 'Enter word by word' : 'Paste full phrase'}
                </button>
              </div>

              {wordEntryMode === 'paste' ? (
                <textarea
                  id="restore-phrase"
                  value={pastePhrase}
                  onChange={(e) => setPastePhrase(e.target.value)}
                  style={{ ...styles.textarea, fontFamily: 'var(--font-mono)' }}
                  rows={3}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="Enter or paste your 24 recovery words separated by spaces"
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: '4px',
                    }}
                  >
                    {wordInputs.map((word, idx) => (
                      <div key={`slot-${idx + 1}`} style={{ position: 'relative' }}>
                        <label htmlFor={`restore-word-${idx}`} className="sr-only">
                          Recovery word {idx + 1}
                        </label>
                        <span
                          aria-hidden="true"
                          style={{
                            position: 'absolute',
                            left: '7px',
                            top: '50%',
                            transform: 'translateY(-50%)',
                            fontFamily: 'var(--font-mono)',
                            fontSize: '10px',
                            fontVariantNumeric: 'tabular-nums',
                            color: 'var(--ink-muted)',
                            pointerEvents: 'none',
                          }}
                        >
                          {idx + 1}.
                        </span>
                        <input
                          id={`restore-word-${idx}`}
                          type="text"
                          value={word}
                          onFocus={() => setActiveWordIdx(idx)}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val.trim().includes(' ')) {
                              const pasted = splitMnemonicWords(val);
                              if (pasted.length > 1) {
                                setWordInputs((prev) => {
                                  const next = [...prev];
                                  for (
                                    let offset = 0;
                                    offset < pasted.length && idx + offset < 24;
                                    offset++
                                  ) {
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
                          style={{
                            ...styles.input,
                            fontFamily: 'var(--font-mono)',
                            fontSize: '11px',
                            padding: '5px 6px 5px 25px',
                          }}
                        />
                      </div>
                    ))}
                  </div>

                  {wordSuggestions.length > 0 && activeWordIdx !== null && (
                    <div
                      aria-label="Word suggestions"
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '4px',
                        padding: '6px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-hairline)',
                        backgroundColor: 'var(--bg-void)',
                      }}
                    >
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
                          style={{
                            ...styles.refreshBtn,
                            fontSize: '10px',
                            padding: '3px 6px',
                            fontFamily: 'var(--font-mono)',
                            color: 'var(--ink-primary)',
                          }}
                        >
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div style={styles.inputGroup}>
              <label htmlFor="restore-seed" style={styles.label}>
                Legacy 64-hex seed
              </label>
              <textarea
                id="restore-seed"
                value={seedHex}
                onChange={(e) => setSeedHex(e.target.value)}
                style={{ ...styles.textarea, fontFamily: 'var(--font-mono)' }}
                rows={2}
                spellCheck={false}
                autoComplete="off"
                placeholder="Paste 64-character hex seed (optional 0x prefix)"
              />
            </div>
          )}

          {(previewLoading || previewAddress || previewError) && (
            <div style={styles.addressBox}>
              {previewLoading ? (
                <div style={{ fontSize: '11px', color: 'var(--ink-secondary)' }}>
                  Deriving address preview...
                </div>
              ) : previewError ? (
                <div style={{ fontSize: '11px', color: 'var(--semantic-danger)' }}>
                  {previewError}
                </div>
              ) : (
                <>
                  <div style={styles.addressLabel}>Address preview</div>
                  <div
                    style={{
                      ...styles.addressText,
                      fontSize: '11px',
                      marginBottom: '4px',
                    }}
                  >
                    {shortenAddress(previewAddress, 14, 10)}
                  </div>
                  <button
                    type="button"
                    onClick={() => setAdvancedOpen(true)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      ...styles.link,
                      fontSize: '10px',
                    }}
                  >
                    Not your address? Try another account type
                  </button>
                </>
              )}
            </div>
          )}

          <div style={styles.inputGroup}>
            <label htmlFor="restore-name" style={styles.label}>
              Wallet Name <span style={{ color: 'var(--ink-muted)' }}>(optional)</span>
            </label>
            <input
              id="restore-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={styles.input}
              maxLength={32}
              autoComplete="off"
              placeholder="e.g. Restored wallet"
            />
          </div>

          <div style={styles.inputGroup}>
            <label htmlFor="restore-pass" style={styles.label}>
              New Wallet Password
            </label>
            <input
              id="restore-pass"
              type="password"
              autoComplete="new-password"
              placeholder={`Minimum ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters`}
              aria-describedby="restore-pass-help"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={styles.input}
            />
          </div>

          <div style={styles.inputGroup}>
            <label htmlFor="restore-pass2" style={styles.label}>
              Confirm Wallet Password
            </label>
            <input
              id="restore-pass2"
              type="password"
              autoComplete="new-password"
              placeholder="Repeat password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              style={styles.input}
            />
          </div>

          <PasswordStrengthMeter id="restore-pass-help" password={password} />

          <AdvancedSchemeAccordion
            namePrefix="restore"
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
              {busy ? 'Restoring...' : 'Restore Wallet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
