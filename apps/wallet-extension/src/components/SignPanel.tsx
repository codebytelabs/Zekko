// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useState } from 'react';
import { errMessage } from '../lib/format';
import { signLocalMessage, type SignLocalResult } from '../lib/sign';
import type { DecryptedWallet } from '../lib/wallet';
import { styles } from './styles';

interface SignPanelProps {
  wallet: DecryptedWallet;
  onSendToVerify: (envelopeJson: string) => void;
  toast: (text: string, isError?: boolean) => void;
}

export const SignPanel: React.FC<SignPanelProps> = ({
  wallet,
  onSendToVerify,
  toast,
}) => {
  const [domain, setDomain] = useState('zekko-testnet-1:tx:v1');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SignLocalResult | null>(null);

  const handleSign = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!message.trim()) {
      setError('Enter a message or transaction payload to sign.');
      return;
    }
    setBusy(true);
    try {
      const signed = await signLocalMessage(wallet, domain, message);
      setResult(signed);
      toast(`Signed in ${signed.latencyMs.toFixed(1)} ms (local WASM)`);
    } catch (err: unknown) {
      setError(errMessage(err, 'Local WASM signing failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <p style={styles.modalDesc}>
        Signs locally in WebAssembly ({wallet.scheme}). Private keys never leave this device.
      </p>

      {error && (
        <div role="alert" style={styles.errorBox}>
          {error}
        </div>
      )}

      <form onSubmit={handleSign} style={styles.form}>
        <div style={styles.inputGroup}>
          <label htmlFor="sign-domain" style={styles.label}>
            Domain separator
          </label>
          <input
            id="sign-domain"
            type="text"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            disabled={busy}
            style={{ ...styles.input, fontFamily: 'var(--font-mono)', fontSize: '12px' }}
          />
        </div>

        <div style={styles.inputGroup}>
          <label htmlFor="sign-message" style={styles.label}>
            Message or JSON intent
          </label>
          <textarea
            id="sign-message"
            rows={3}
            placeholder="0x... or JSON intent payload"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            disabled={busy}
            style={{ ...styles.textarea, fontFamily: 'var(--font-mono)', fontSize: '12px' }}
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          style={{ ...styles.primaryBtn, ...(busy ? styles.btnDisabled : {}) }}
        >
          {busy ? 'Signing (WASM)...' : 'Sign Locally (WASM)'}
        </button>
      </form>

      {result && (
        <div style={styles.walletManagerBox}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
            <span
              style={{
                color: 'var(--semantic-ok)',
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              Signed in {result.latencyMs.toFixed(2)} ms
            </span>
            <span
              style={{
                color: 'var(--ink-secondary)',
                fontFamily: 'var(--font-mono)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {result.classicalSigBytes} B + {result.pqSigBytes} B
            </span>
          </div>
          <textarea
            readOnly
            aria-label="Signed HybridEnvelope JSON"
            rows={5}
            value={result.envelopeJson}
            style={{
              ...styles.textarea,
              fontFamily: 'var(--font-mono)',
              fontSize: '10px',
            }}
          />
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              style={styles.secondaryBtn}
              onClick={() => {
                void navigator.clipboard.writeText(result.envelopeJson);
                toast('HybridEnvelope JSON copied');
              }}
            >
              Copy JSON
            </button>
            <button
              type="button"
              style={styles.primaryBtn}
              onClick={() => onSendToVerify(result.envelopeJson)}
            >
              Verify Envelope
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
