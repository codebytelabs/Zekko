// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useEffect, useState } from 'react';
import { verifyLocalEnvelope, type VerifyLocalResult } from '../lib/sign';
import { styles } from './styles';

interface VerifyPanelProps {
  initialEnvelopeJson?: string;
}

export const VerifyPanel: React.FC<VerifyPanelProps> = ({ initialEnvelopeJson = '' }) => {
  const [envelopeJson, setEnvelopeJson] = useState(initialEnvelopeJson);
  const [result, setResult] = useState<VerifyLocalResult | null>(null);

  useEffect(() => {
    if (initialEnvelopeJson) {
      setEnvelopeJson(initialEnvelopeJson);
    }
  }, [initialEnvelopeJson]);

  useEffect(() => {
    let cancelled = false;
    const trimmed = envelopeJson.trim();
    if (!trimmed) {
      setResult(null);
      return;
    }
    void verifyLocalEnvelope(trimmed).then((res) => {
      if (!cancelled) setResult(res);
    });
    return () => {
      cancelled = true;
    };
  }, [envelopeJson]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <p style={styles.modalDesc}>
        Paste any HybridEnvelope JSON below. Edit a single byte to watch dual-curve
        verification fail live in WASM.
      </p>

      <div style={styles.inputGroup}>
        <label htmlFor="verify-envelope" style={styles.label}>
          HybridEnvelope JSON
        </label>
        <textarea
          id="verify-envelope"
          rows={6}
          placeholder='{"version":1,"scheme":"hybrid-secp256k1-mldsa65",...}'
          value={envelopeJson}
          onChange={(e) => setEnvelopeJson(e.target.value)}
          style={{
            ...styles.textarea,
            fontFamily: 'var(--zekko-font-mono)',
            fontSize: '10px',
          }}
        />
      </div>

      {result && (
        <div
          role="status"
          style={{
            ...styles.errorBox,
            borderColor: result.valid ? 'var(--zekko-positive)' : 'var(--zekko-negative)',
            color: result.valid ? 'var(--zekko-positive)' : 'var(--zekko-negative)',
            backgroundColor: result.valid
              ? 'rgba(62, 142, 110, 0.12)'
              : 'rgba(180, 69, 58, 0.12)',
          }}
        >
          <div style={{ fontWeight: 600 }}>
            {result.valid ? 'VALID HYBRID SIGNATURE' : 'INVALID / TAMPERED ENVELOPE'}
          </div>
          {result.scheme && (
            <div style={{ fontSize: '11px', marginTop: '4px', display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              <span>Scheme: {result.scheme}</span>
              <span>Domain: {result.domain}</span>
            </div>
          )}
          {result.classicalSigBytes !== undefined && result.pqSigBytes !== undefined && (
            <div style={{ fontSize: '11px' }}>
              Sig sizes: {result.classicalSigBytes} B classical + {result.pqSigBytes} B ML-DSA-65
            </div>
          )}
          {result.error && (
            <div style={{ fontSize: '11px', marginTop: '4px' }}>{result.error}</div>
          )}
        </div>
      )}
    </div>
  );
};
