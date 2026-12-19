// SPDX-License-Identifier: MIT OR Apache-2.0
import { useEffect, useRef, useState } from 'react';
import {
  deriveKeypairFromSeed,
  generateKeypair,
  signEnvelope,
  verifyEnvelope,
  type CryptoScheme,
  type HybridEnvelope,
  type HybridKeypair,
} from '@zekko/pq-sdk';

type SignerChoice =
  | 'hybrid-secp256k1-mldsa65'
  | 'hybrid-ed25519-mldsa65'
  | 'hybrid-secp256k1-mldsa87'
  | 'hybrid-ed25519-mldsa87'
  | 'mldsa-65'
  | 'mldsa-87';

const SCHEME_OPTIONS: {
  value: SignerChoice;
  label: string;
  pkNote: string;
  isHybrid: boolean;
}[] = [
  {
    value: 'hybrid-secp256k1-mldsa65',
    label: 'Hybrid secp256k1 + ML-DSA-65 (BTC / ETH)',
    pkNote: '33 B + 1,952 B',
    isHybrid: true,
  },
  {
    value: 'hybrid-ed25519-mldsa65',
    label: 'Hybrid Ed25519 + ML-DSA-65 (Solana / Cosmos)',
    pkNote: '32 B + 1,952 B',
    isHybrid: true,
  },
  {
    value: 'hybrid-secp256k1-mldsa87',
    label: 'Hybrid secp256k1 + ML-DSA-87 (NIST Level 5)',
    pkNote: '33 B + 2,592 B',
    isHybrid: true,
  },
  {
    value: 'hybrid-ed25519-mldsa87',
    label: 'Hybrid Ed25519 + ML-DSA-87 (NIST Level 5)',
    pkNote: '32 B + 2,592 B',
    isHybrid: true,
  },
  {
    value: 'mldsa-65',
    label: 'Pure PQ ML-DSA-65 (FIPS 204 Level 3)',
    pkNote: '0 B + 1,952 B',
    isHybrid: false,
  },
  {
    value: 'mldsa-87',
    label: 'Pure PQ ML-DSA-87 (FIPS 204 Level 5)',
    pkNote: '0 B + 2,592 B',
    isHybrid: false,
  },
];

const SAMPLE_SEED =
  '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';

type AttackKind = 'classical' | 'mldsa' | 'swap-pq-key' | 'downgrade';

function cloneEnvelope(env: HybridEnvelope): HybridEnvelope {
  return {
    ...env,
    payload: [...env.payload],
    classical_pk: [...env.classical_pk],
    pq_pk: [...env.pq_pk],
    classical_sig: [...env.classical_sig],
    pq_sig: [...env.pq_sig],
  };
}

export function HybridSignerTab() {
  const [scheme, setScheme] = useState<SignerChoice>('hybrid-secp256k1-mldsa65');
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
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [customOpen, setCustomOpen] = useState(false);
  const [customJson, setCustomJson] = useState('');
  const [customResult, setCustomResult] = useState<{
    ok: boolean;
    message: string;
    meta?: { scheme: string; domain: string; verifyMs: number };
  } | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const resetSignState = () => {
    setEnvelope(null);
    setTamperedEnvelope(null);
    setVerifyState(null);
    setSignMs(null);
    setVerifyMs(null);
    setCopied(false);
  };

  const handleGenerate = () => {
    setError(null);
    try {
      const kp = generateKeypair(scheme);
      setKeypair(kp);
      resetSignState();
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
      resetSignState();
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
      setCopied(false);
      setSignMs(t1 - t0);
      setVerifyMs(t2 - t1);
      setVerifyState({
        ok: valid,
        message: valid
          ? 'VERIFY PASSED — Envelope verified locally in WASM.'
          : 'VERIFY FAILED — Envelope rejected.',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const runAttack = (kind: AttackKind) => {
    if (!envelope) return;
    const clone = cloneEnvelope(envelope);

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
      reasonLabel = '1-bit flip in FIPS 204 ML-DSA signature';
    } else if (kind === 'swap-pq-key') {
      const attackerKp = generateKeypair(scheme);
      const attackerEnv = signEnvelope(attackerKp, domain, payload);
      clone.pq_pk = [...attackerEnv.pq_pk];
      if (clone.classical_pk.length > 0) {
        clone.pq_sig = [...attackerEnv.pq_sig];
        reasonLabel =
          'Cross-leg PQ key substitution (swapped pq_pk + matching pq_sig from a second keypair)';
      } else {
        reasonLabel = 'PQ public key substitution (swapped pq_pk from a second keypair)';
      }
    } else {
      const downgradeTarget: CryptoScheme =
        keypair?.scheme.includes('secp256k1') ? 'secp256k1-ecdsa' : 'ed25519';
      clone.scheme =
        downgradeTarget === 'secp256k1-ecdsa' ? 'Secp256k1Ecdsa' : 'Ed25519';
      clone.pq_sig = [];
      reasonLabel = `Scheme downgrade attempt to classical-only (${clone.scheme})`;
    }

    setTamperedEnvelope(clone);
    setCopied(false);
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
        : `VERIFY FAILED (${reasonLabel})${detail ? ` — ${detail}` : ' — Verifier rejected tampered/substituted envelope via pk-bound signing_preimage().'}`,
    });
  };

  const restoreValid = () => {
    if (!envelope) return;
    setTamperedEnvelope(null);
    setCopied(false);
    const t0 = performance.now();
    const ok = verifyEnvelope(envelope);
    const t1 = performance.now();
    setVerifyMs(t1 - t0);
    setVerifyState({
      ok,
      message: ok
        ? 'VERIFY PASSED — Restored valid signed HybridEnvelope.'
        : 'VERIFY FAILED',
    });
  };

  const handleCopyJson = async (env: HybridEnvelope) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(env, null, 2));
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Clipboard write failed');
    }
  };

  const handleVerifyCustom = () => {
    const trimmed = customJson.trim();
    if (!trimmed) {
      setCustomResult({ ok: false, message: 'Paste a HybridEnvelope JSON object first.' });
      return;
    }
    try {
      const parsed = JSON.parse(trimmed) as HybridEnvelope;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        setCustomResult({ ok: false, message: 'Input must be a JSON object.' });
        return;
      }
      const t0 = performance.now();
      const valid = verifyEnvelope(parsed);
      const t1 = performance.now();
      setCustomResult({
        ok: valid,
        message: valid
          ? 'VALID ENVELOPE — Signature verified in browser WASM.'
          : 'INVALID ENVELOPE — Signature verification returned false.',
        meta: {
          scheme: String(parsed.scheme ?? 'unknown'),
          domain: String(parsed.domain ?? ''),
          verifyMs: t1 - t0,
        },
      });
    } catch (e) {
      setCustomResult({
        ok: false,
        message: `Verification error: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  };

  const activeSchemeMeta = SCHEME_OPTIONS.find((s) => s.value === scheme);
  const displayedEnv = tamperedEnvelope ?? envelope;
  const hasClassicalLeg = (envelope?.classical_sig.length ?? 0) > 0;

  return (
    <div>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">1. Keypair Generation &amp; Deterministic Seed Derivation</h2>
            <p className="panel-desc">
              Generate pure-PQ FIPS 204 ML-DSA or dual-curve hybrid keys directly inside browser WASM.
            </p>
          </div>
        </div>

        <div className="grid-2">
          <div>
            <label htmlFor="scheme-select">PQ / Hybrid Signature Scheme</label>
            <select
              id="scheme-select"
              value={scheme}
              onChange={(e) => {
                setScheme(e.target.value as SignerChoice);
                setKeypair(null);
                resetSignState();
              }}
            >
              {SCHEME_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <div className="btn-row">
              <button type="button" className="btn primary" onClick={handleGenerate}>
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
              <button type="button" className="btn" onClick={handleDerive}>
                Derive from Seed
              </button>
              <button type="button" className="btn" onClick={() => setSeedHex(SAMPLE_SEED)}>
                Fill Sample Seed
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="banner fail" role="alert">
            {error}
          </div>
        )}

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
                {activeSchemeMeta?.pkNote} (
                {(keypair.classicalPkHex.length / 2 + keypair.pqPkHex.length / 2).toLocaleString()} B total)
              </div>
            </div>
            {keypair.classicalPkHex && (
              <div className="kv-box">
                <div className="kv-label">Classical PK (Hex)</div>
                <div className="kv-val">{keypair.classicalPkHex}</div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">2. Sign Payload &amp; Simulate Tamper / Downgrade Attacks</h2>
            <p className="panel-desc">
              Every <code>HybridEnvelope</code> binds domain separation and public keys into{' '}
              <code>signing_preimage()</code>.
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
          <button type="button" className="btn primary" disabled={!keypair} onClick={handleSign}>
            Sign HybridEnvelope
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={!envelope || !hasClassicalLeg}
            onClick={() => runAttack('classical')}
          >
            Test Attack: Flip Classical Bit
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={!envelope}
            onClick={() => runAttack('mldsa')}
          >
            Test Attack: Flip ML-DSA Bit
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={!envelope}
            onClick={() => runAttack('swap-pq-key')}
          >
            Test Attack: Swap PQ Key
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={!envelope}
            onClick={() => runAttack('downgrade')}
          >
            Test Attack: Attempt Downgrade
          </button>
          {tamperedEnvelope && (
            <button type="button" className="btn" onClick={restoreValid}>
              Restore Valid Envelope
            </button>
          )}
          {displayedEnv && (
            <button
              type="button"
              className="btn"
              onClick={() => void handleCopyJson(displayedEnv)}
            >
              {copied ? 'Copied' : 'Copy Envelope JSON'}
            </button>
          )}
        </div>

        {verifyState && (
          <div className={`banner ${verifyState.ok ? 'ok' : 'fail'}`} role="status">
            <strong>{verifyState.message}</strong>
            {signMs !== null && verifyMs !== null && (
              <div className="metric-row">
                <span className="metric-chip">sign: {signMs.toFixed(2)} ms</span>
                <span className="metric-chip">verify: {verifyMs.toFixed(2)} ms</span>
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

        <div className="subpanel">
          <button
            type="button"
            className="btn"
            aria-expanded={customOpen}
            aria-controls="custom-verify-section"
            onClick={() => setCustomOpen((prev) => !prev)}
          >
            {customOpen ? 'Hide Custom Envelope Verifier' : 'Verify Custom Envelope JSON'}
          </button>

          {customOpen && (
            <div id="custom-verify-section" style={{ marginTop: 12 }}>
              <label htmlFor="custom-envelope-json">
                Paste HybridEnvelope JSON
              </label>
              <textarea
                id="custom-envelope-json"
                rows={5}
                value={customJson}
                onChange={(e) => setCustomJson(e.target.value)}
                placeholder='{"version":1,"scheme":"HybridSecp256k1MlDsa65",...}'
              />
              <div className="btn-row">
                <button type="button" className="btn primary" onClick={handleVerifyCustom}>
                  Verify Custom JSON
                </button>
                {displayedEnv && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setCustomJson(JSON.stringify(displayedEnv, null, 2));
                      setCustomResult(null);
                    }}
                  >
                    Load Current Envelope
                  </button>
                )}
              </div>

              {customResult && (
                <div
                  className={`banner ${customResult.ok ? 'ok' : 'fail'}`}
                  role="status"
                >
                  <strong>{customResult.message}</strong>
                  {customResult.meta && (
                    <div className="metric-row">
                      <span className="metric-chip">scheme: {customResult.meta.scheme}</span>
                      <span className="metric-chip">domain: {customResult.meta.domain}</span>
                      <span className="metric-chip">
                        verify: {customResult.meta.verifyMs.toFixed(2)} ms
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
