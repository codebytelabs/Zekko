// SPDX-License-Identifier: MIT OR Apache-2.0
import { useState } from 'react';
import {
  deriveKeypairFromSeed,
  generateKeypair,
  signEnvelope,
  verifyEnvelope,
  type CryptoScheme,
  type HybridEnvelope,
  type HybridKeypair,
} from '@zekko/pq-sdk';

type HybridChoice = 'hybrid-secp256k1-mldsa65' | 'hybrid-ed25519-mldsa65';

const SCHEME_OPTIONS: { value: HybridChoice; label: string; pkNote: string }[] = [
  {
    value: 'hybrid-secp256k1-mldsa65',
    label: 'Hybrid secp256k1 + ML-DSA-65 (BTC / ETH)',
    pkNote: '33 B + 1,952 B',
  },
  {
    value: 'hybrid-ed25519-mldsa65',
    label: 'Hybrid Ed25519 + ML-DSA-65 (Solana / Sui)',
    pkNote: '32 B + 1,952 B',
  },
];

const SAMPLE_SEED =
  '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';

export function HybridSignerTab() {
  const [scheme, setScheme] = useState<HybridChoice>('hybrid-secp256k1-mldsa65');
  const [seedHex, setSeedHex] = useState<string>('');
  const [keypair, setKeypair] = useState<HybridKeypair | null>(null);
  const [domain, setDomain] = useState<string>('zekko-custody-v1');
  const [payload, setPayload] = useState<string>(
    '{"action":"transfer","asset":"BTC","amount":"1.50","to":"zk1q..."}'
  );
  const [envelope, setEnvelope] = useState<HybridEnvelope | null>(null);
  const [tamperedEnvelope, setTamperedEnvelope] = useState<HybridEnvelope | null>(null);
  const [signMs, setSignMs] = useState<number | null>(null);
  const [verifyMs, setVerifyMs] = useState<number | null>(null);
  const [verifyState, setVerifyState] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = () => {
    setError(null);
    try {
      const kp = generateKeypair(scheme);
      setKeypair(kp);
      setEnvelope(null);
      setTamperedEnvelope(null);
      setVerifyState(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDerive = () => {
    setError(null);
    const clean = seedHex.trim().replace(/^0x/, '');
    if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
      setError('Seed must be exactly 32 bytes (64 hex characters).');
      return;
    }
    try {
      const kp = deriveKeypairFromSeed(scheme, clean);
      setKeypair(kp);
      setEnvelope(null);
      setTamperedEnvelope(null);
      setVerifyState(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleSign = () => {
    if (!keypair) return;
    setError(null);
    try {
      const t0 = performance.now();
      const env = signEnvelope(keypair, domain, payload);
      const t1 = performance.now();
      const valid = verifyEnvelope(env);
      const t2 = performance.now();
      setEnvelope(env);
      setTamperedEnvelope(null);
      setSignMs(t1 - t0);
      setVerifyMs(t2 - t1);
      setVerifyState({
        ok: valid,
        message: valid
          ? 'VERIFY PASSED — Both classical and FIPS 204 ML-DSA-65 signatures verified.'
          : 'VERIFY FAILED — Envelope rejected.',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const runAttack = (kind: 'classical' | 'mldsa' | 'downgrade') => {
    if (!envelope) return;
    const clone: HybridEnvelope = {
      ...envelope,
      payload: [...envelope.payload],
      classical_pk: [...envelope.classical_pk],
      pq_pk: [...envelope.pq_pk],
      classical_sig: [...envelope.classical_sig],
      pq_sig: [...envelope.pq_sig],
    };

    let reasonLabel = '';
    if (kind === 'classical') {
      if (clone.classical_sig[0] !== undefined) {
        clone.classical_sig[0] = clone.classical_sig[0] ^ 0x01;
      }
      reasonLabel = '1-bit flip in classical signature (Ed25519 / secp256k1)';
    } else if (kind === 'mldsa') {
      if (clone.pq_sig[0] !== undefined) {
        clone.pq_sig[0] = clone.pq_sig[0] ^ 0x01;
      }
      reasonLabel = '1-bit flip in FIPS 204 ML-DSA-65 signature';
    } else {
      const downgradeTarget: CryptoScheme =
        keypair?.scheme === 'hybrid-secp256k1-mldsa65'
          ? 'secp256k1-ecdsa'
          : 'ed25519';
      clone.scheme =
        downgradeTarget === 'secp256k1-ecdsa' ? 'Secp256k1Ecdsa' : 'Ed25519';
      clone.pq_sig = [];
      reasonLabel = `Scheme downgrade attempt to classical-only (${clone.scheme})`;
    }

    setTamperedEnvelope(clone);
    const t0 = performance.now();
    let ok = false;
    let detail = '';
    try {
      ok = verifyEnvelope(clone);
    } catch (e) {
      ok = false;
      detail = e instanceof Error ? e.message : String(e);
    }
    const t1 = performance.now();
    setVerifyMs(t1 - t0);
    setVerifyState({
      ok,
      message: ok
        ? 'UNEXPECTED: Verification passed.'
        : `VERIFY FAILED (${reasonLabel})${detail ? ` — ${detail}` : ' — Hybrid verifier rejected tampered/downgraded envelope.'}`,
    });
  };

  const restoreValid = () => {
    if (!envelope) return;
    setTamperedEnvelope(null);
    const t0 = performance.now();
    const ok = verifyEnvelope(envelope);
    const t1 = performance.now();
    setVerifyMs(t1 - t0);
    setVerifyState({
      ok,
      message: ok
        ? 'VERIFY PASSED — Restored valid dual-curve HybridEnvelope.'
        : 'VERIFY FAILED',
    });
  };

  const activeSchemeMeta = SCHEME_OPTIONS.find((s) => s.value === scheme);
  const displayedEnv = tamperedEnvelope ?? envelope;

  return (
    <div>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">1. Keypair Generation &amp; Deterministic Seed Derivation</h2>
            <p className="panel-desc">
              Dual-curve keys combine a classical curve with NIST FIPS 204 ML-DSA-65 inside browser WASM.
            </p>
          </div>
        </div>

        <div className="grid-2">
          <div>
            <label htmlFor="scheme-select">Hybrid Signature Scheme</label>
            <select
              id="scheme-select"
              value={scheme}
              onChange={(e) => {
                setScheme(e.target.value as HybridChoice);
                setKeypair(null);
                setEnvelope(null);
                setTamperedEnvelope(null);
                setVerifyState(null);
              }}
            >
              {SCHEME_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <div className="btn-row">
              <button className="btn primary" onClick={handleGenerate}>
                Generate Random Keypair
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="seed-input">Or Derive from 32-Byte Hex Seed (64 hex chars)</label>
            <input
              id="seed-input"
              type="text"
              placeholder={SAMPLE_SEED}
              value={seedHex}
              onChange={(e) => setSeedHex(e.target.value)}
            />
            <div className="btn-row">
              <button className="btn" onClick={handleDerive}>
                Derive from Seed
              </button>
              <button className="btn" onClick={() => setSeedHex(SAMPLE_SEED)}>
                Fill Sample Seed
              </button>
            </div>
          </div>
        </div>

        {error && <div className="banner fail">{error}</div>}

        {keypair && (
          <div className="kv-grid">
            <div className="kv-box">
              <div className="kv-label">Key ID (BLAKE3)</div>
              <div className="kv-val">{keypair.keyIdHex}</div>
            </div>
            {keypair.ethAddress && (
              <div className="kv-box">
                <div className="kv-label">Derived EVM Address</div>
                <div className="kv-val">{keypair.ethAddress}</div>
              </div>
            )}
            <div className="kv-box">
              <div className="kv-label">Public Key Footprint</div>
              <div className="kv-val">
                {activeSchemeMeta?.pkNote} ({keypair.classicalPkHex.length / 2} B +{' '}
                {keypair.pqPkHex.length / 2} B)
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-label">Classical PK (Hex)</div>
              <div className="kv-val">{keypair.classicalPkHex}</div>
            </div>
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">2. Sign Payload &amp; Simulate Tamper / Downgrade Attacks</h2>
            <p className="panel-desc">
              Every <code>HybridEnvelope</code> binds domain separation, classical signature, and ML-DSA-65 signature.
            </p>
          </div>
        </div>

        <div className="grid-2">
          <div>
            <label htmlFor="domain-input">Domain Separation Tag</label>
            <input
              id="domain-input"
              type="text"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="payload-input">Payload (UTF-8)</label>
            <input
              id="payload-input"
              type="text"
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
            />
          </div>
        </div>

        <div className="btn-row">
          <button className="btn primary" disabled={!keypair} onClick={handleSign}>
            Sign HybridEnvelope
          </button>
          <button
            className="btn danger"
            disabled={!envelope}
            onClick={() => runAttack('classical')}
          >
            Test Attack: Flip Classical Bit
          </button>
          <button
            className="btn danger"
            disabled={!envelope}
            onClick={() => runAttack('mldsa')}
          >
            Test Attack: Flip ML-DSA Bit
          </button>
          <button
            className="btn danger"
            disabled={!envelope}
            onClick={() => runAttack('downgrade')}
          >
            Test Attack: Attempt Downgrade
          </button>
          {tamperedEnvelope && (
            <button className="btn" onClick={restoreValid}>
              Restore Valid Envelope
            </button>
          )}
        </div>

        {verifyState && (
          <div className={`banner ${verifyState.ok ? 'ok' : 'fail'}`}>
            <strong>{verifyState.message}</strong>
            {signMs !== null && verifyMs !== null && (
              <div style={{ marginTop: 4, fontFamily: 'var(--mono)', fontSize: 12 }}>
                sign: {signMs.toFixed(2)} ms · verify: {verifyMs.toFixed(2)} ms
              </div>
            )}
          </div>
        )}

        {displayedEnv && (
          <pre className="code-box">
            {JSON.stringify(
              {
                version: displayedEnv.version,
                scheme: displayedEnv.scheme,
                domain: displayedEnv.domain,
                payload_bytes: displayedEnv.payload.length,
                classical_pk_bytes: displayedEnv.classical_pk.length,
                pq_pk_bytes: displayedEnv.pq_pk.length,
                classical_sig_bytes: displayedEnv.classical_sig.length,
                pq_sig_bytes: displayedEnv.pq_sig.length,
                classical_sig_head: displayedEnv.classical_sig.slice(0, 12),
                pq_sig_head: displayedEnv.pq_sig.slice(0, 12),
              },
              null,
              2
            )}
          </pre>
        )}
      </div>
    </div>
  );
}
