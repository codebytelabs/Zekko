// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import {
  deriveKeypairFromSeed,
  generateKeypair,
  initPqSdk,
  signEnvelope,
  verifyEnvelope,
  type CryptoScheme,
  type HybridEnvelope,
  type HybridKeypair,
} from '@zekko/pq-sdk';
import { DualSealBadge } from '@/components/layout/DualSealBadge';

type SignerChoice =
  | 'hybrid-secp256k1-mldsa65'
  | 'hybrid-ed25519-mldsa65'
  | 'hybrid-secp256k1-mldsa87'
  | 'hybrid-ed25519-mldsa87'
  | 'mldsa-65'
  | 'mldsa-87';

interface SchemeOption {
  value: SignerChoice;
  label: string;
  pkNote: string;
  isHybrid: boolean;
}

const SCHEME_OPTIONS: SchemeOption[] = [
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

export interface HybridSignerLabProps {
  sdkReady: boolean;
}

function isNumberArray(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === 'number' &&
        Number.isInteger(item) &&
        item >= 0 &&
        item <= 255
    )
  );
}

function isHybridEnvelope(value: unknown): value is HybridEnvelope {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.version === 'number' &&
    typeof rec.scheme === 'string' &&
    typeof rec.domain === 'string' &&
    isNumberArray(rec.payload) &&
    isNumberArray(rec.classical_pk) &&
    isNumberArray(rec.pq_pk) &&
    isNumberArray(rec.classical_sig) &&
    isNumberArray(rec.pq_sig)
  );
}

function extractEnvelopeFromInput(
  parsed: unknown
): HybridEnvelope | { error: string } {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { error: 'Input must be a JSON object.' };
  }
  if (isHybridEnvelope(parsed)) {
    return parsed;
  }
  const rec = parsed as Record<string, unknown>;
  if ('envelope' in rec && isHybridEnvelope(rec.envelope)) {
    return rec.envelope;
  }
  return {
    error:
      'JSON does not match HybridEnvelope schema (expected version, scheme, domain, payload, classical_pk, pq_pk, classical_sig, pq_sig).',
  };
}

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

function mapBadgeScheme(schemeName: string): string {
  switch (schemeName) {
    case 'HybridSecp256k1MlDsa65':
      return 'hybrid-secp256k1-mldsa65';
    case 'HybridEd25519MlDsa65':
      return 'hybrid-ed25519-mldsa65';
    case 'HybridSecp256k1MlDsa87':
      return 'hybrid-secp256k1-mldsa87';
    case 'HybridEd25519MlDsa87':
      return 'hybrid-ed25519-mldsa87';
    case 'MlDsa65':
      return 'mldsa-65';
    case 'MlDsa87':
      return 'mldsa-87';
    case 'MlDsa44':
      return 'mldsa-44';
    case 'Secp256k1Ecdsa':
      return 'secp256k1-ecdsa';
    case 'Ed25519':
      return 'ed25519';
    default:
      return schemeName;
  }
}

export function HybridSignerLab({
  sdkReady,
}: HybridSignerLabProps): React.ReactElement {
  const [scheme, setScheme] = useState<SignerChoice>(
    'hybrid-secp256k1-mldsa65'
  );
  const [seedHex, setSeedHex] = useState<string>('');
  const [keypair, setKeypair] = useState<HybridKeypair | null>(null);
  const [domain, setDomain] = useState<string>('zekko-custody-v1');
  const [payload, setPayload] = useState<string>(
    '{"action":"transfer","asset":"BTC","amount":"1.50","to":"zk1q..."}'
  );
  const [envelope, setEnvelope] = useState<HybridEnvelope | null>(null);
  const [tamperedEnvelope, setTamperedEnvelope] =
    useState<HybridEnvelope | null>(null);
  const [activeAttack, setActiveAttack] = useState<AttackKind | null>(null);
  const [signMs, setSignMs] = useState<number | null>(null);
  const [verifyMs, setVerifyMs] = useState<number | null>(null);
  const [verifyState, setVerifyState] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [customOpen, setCustomOpen] = useState<boolean>(false);
  const [customJson, setCustomJson] = useState<string>('');
  const [customResult, setCustomResult] = useState<{
    ok: boolean;
    message: string;
    meta?: {
      scheme: string;
      domain: string;
      verifyMs: number;
      classicalSigBytes: number;
      pqSigBytes: number;
    };
  } | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const resetSignState = (): void => {
    setEnvelope(null);
    setTamperedEnvelope(null);
    setActiveAttack(null);
    setVerifyState(null);
    setSignMs(null);
    setVerifyMs(null);
    setCopied(false);
  };

  const handleGenerate = async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      await initPqSdk();
      const kp = generateKeypair(scheme);
      setKeypair(kp);
      resetSignState();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDerive = async (): Promise<void> => {
    setError(null);
    const clean = seedHex.trim().replace(/^0x/, '');
    if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
      setError('Seed must be exactly 32 bytes (64 hex characters).');
      return;
    }
    setBusy(true);
    try {
      await initPqSdk();
      const kp = deriveKeypairFromSeed(scheme, clean);
      setKeypair(kp);
      resetSignState();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSign = async (): Promise<void> => {
    if (!keypair) return;
    setError(null);
    setBusy(true);
    try {
      await initPqSdk();
      const t0 = performance.now();
      const env = signEnvelope(keypair, domain, payload);
      const t1 = performance.now();
      const valid = verifyEnvelope(env);
      const t2 = performance.now();
      setEnvelope(env);
      setTamperedEnvelope(null);
      setActiveAttack(null);
      setCopied(false);
      setSignMs(t1 - t0);
      setVerifyMs(t2 - t1);
      setVerifyState({
        ok: valid,
        message: valid
          ? 'VERIFY PASSED: Envelope verified locally in browser WASM.'
          : 'VERIFY FAILED: Envelope rejected by verifier.',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const runAttack = async (kind: AttackKind): Promise<void> => {
    if (!envelope) return;
    setError(null);
    try {
      await initPqSdk();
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
          reasonLabel =
            'PQ public key substitution (swapped pq_pk from a second keypair)';
        }
      } else {
        const downgradeTarget: CryptoScheme = keypair?.scheme.includes(
          'secp256k1'
        )
          ? 'secp256k1-ecdsa'
          : 'ed25519';
        clone.scheme =
          downgradeTarget === 'secp256k1-ecdsa' ? 'Secp256k1Ecdsa' : 'Ed25519';
        clone.pq_sig = [];
        reasonLabel = `Scheme downgrade attempt to classical-only (${clone.scheme})`;
      }

      setTamperedEnvelope(clone);
      setActiveAttack(kind);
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
          : `VERIFY FAILED (${reasonLabel})${detail ? `: ${detail}` : '. Verifier rejected tampered envelope via pk-bound signing_preimage().'}`,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const restoreValid = async (): Promise<void> => {
    if (!envelope) return;
    try {
      await initPqSdk();
      setTamperedEnvelope(null);
      setActiveAttack(null);
      setCopied(false);
      const t0 = performance.now();
      const ok = verifyEnvelope(envelope);
      const t1 = performance.now();
      setVerifyMs(t1 - t0);
      setVerifyState({
        ok,
        message: ok
          ? 'VERIFY PASSED: Restored valid signed HybridEnvelope.'
          : 'VERIFY FAILED',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleCopyJson = async (env: HybridEnvelope): Promise<void> => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(env, null, 2));
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Clipboard write failed');
    }
  };

  const handleVerifyCustom = async (): Promise<void> => {
    const trimmed = customJson.trim();
    if (!trimmed) {
      setCustomResult({
        ok: false,
        message: 'Paste a HybridEnvelope JSON object first.',
      });
      return;
    }
    try {
      await initPqSdk();
      const parsed: unknown = JSON.parse(trimmed);
      const extracted = extractEnvelopeFromInput(parsed);
      if ('error' in extracted) {
        setCustomResult({ ok: false, message: extracted.error });
        return;
      }
      const t0 = performance.now();
      const valid = verifyEnvelope(extracted);
      const t1 = performance.now();
      setCustomResult({
        ok: valid,
        message: valid
          ? 'VALID ENVELOPE: Signature verified locally in browser WASM.'
          : 'INVALID ENVELOPE: Signature verification returned false.',
        meta: {
          scheme: extracted.scheme,
          domain: extracted.domain,
          verifyMs: t1 - t0,
          classicalSigBytes: extracted.classical_sig.length,
          pqSigBytes: extracted.pq_sig.length,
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
  const totalPkBytes = keypair
    ? keypair.classicalPkHex.length / 2 + keypair.pqPkHex.length / 2
    : 0;

  return (
    <div className="space-y-6">
      {/* Step 1: Keypair Generation & Seed Derivation */}
      <section className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline pb-4">
          <div>
            <div className="flex items-center gap-2">
              <KeyRound
                className="h-4 w-4 text-brand-primary"
                aria-hidden="true"
              />
              <h2 className="font-display text-lg font-semibold tracking-tight text-ink-primary">
                1. Keypair Generation &amp; Deterministic Seed Derivation
              </h2>
            </div>
            <p className="mt-1 text-sm text-ink-secondary">
              Generate pure-PQ FIPS 204 ML-DSA or dual-curve hybrid keys
              directly inside browser WebAssembly.
            </p>
          </div>
          {activeSchemeMeta && (
            <span className="rounded-sm border border-hairline bg-raised px-2.5 py-1 font-mono text-xs tabular-nums text-ink-secondary">
              {activeSchemeMeta.isHybrid ? 'Hybrid Dual-Curve' : 'Pure PQ'} |{' '}
              {activeSchemeMeta.pkNote}
            </span>
          )}
        </div>

        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div className="space-y-2.5">
            <label
              htmlFor="scheme-select"
              className="block font-mono text-xs font-medium text-ink-secondary"
            >
              PQ / Hybrid Signature Scheme
            </label>
            <select
              id="scheme-select"
              value={scheme}
              onChange={(e) => {
                setScheme(e.target.value as SignerChoice);
                setKeypair(null);
                resetSignState();
              }}
              className="w-full rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-sm text-ink-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
            >
              {SCHEME_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                disabled={!sdkReady || busy}
                onClick={() => void handleGenerate()}
                className="inline-flex items-center justify-center rounded-sm bg-brand-primary px-4 py-2 font-mono text-xs font-semibold text-ink-on-brand transition-colors hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                Generate Random Keypair
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            <label
              htmlFor="seed-input"
              className="block font-mono text-xs font-medium text-ink-secondary"
            >
              Or Derive from 32-Byte Hex Seed (64 hex chars)
            </label>
            <input
              id="seed-input"
              type="text"
              placeholder={SAMPLE_SEED}
              value={seedHex}
              onChange={(e) => setSeedHex(e.target.value)}
              spellCheck={false}
              className="w-full rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-sm tabular-nums text-ink-primary placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
            />
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                disabled={!sdkReady || busy}
                onClick={() => void handleDerive()}
                className="inline-flex items-center justify-center rounded-sm border border-hairline bg-raised px-3.5 py-2 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                Derive from Seed
              </button>
              <button
                type="button"
                onClick={() => setSeedHex(SAMPLE_SEED)}
                className="inline-flex items-center justify-center rounded-sm border border-hairline bg-void px-3.5 py-2 font-mono text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary"
              >
                Fill Sample Seed
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div
            className="mt-4 flex items-start gap-2.5 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3 text-sm text-semantic-danger"
            role="alert"
          >
            <ShieldAlert
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <span className="break-words">{error}</span>
          </div>
        )}

        {keypair && (
          <dl className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-sm border border-hairline bg-raised p-3">
              <dt className="font-mono text-xs text-ink-secondary">
                Key ID (BLAKE3)
              </dt>
              <dd className="mt-1 break-all font-mono text-xs tabular-nums text-ink-primary">
                {keypair.keyIdHex}
              </dd>
            </div>

            <div className="rounded-sm border border-hairline bg-raised p-3">
              <dt className="font-mono text-xs text-ink-secondary">
                Public Key Footprint
              </dt>
              <dd className="mt-1 font-mono text-xs tabular-nums text-ink-primary">
                {activeSchemeMeta?.pkNote} ({totalPkBytes.toLocaleString()} B
                total)
              </dd>
            </div>

            {keypair.ethAddress && (
              <div className="rounded-sm border border-hairline bg-raised p-3">
                <dt className="font-mono text-xs text-ink-secondary">
                  Derived EVM Address
                </dt>
                <dd className="mt-1 break-all font-mono text-xs tabular-nums text-ink-primary">
                  {keypair.ethAddress}
                </dd>
              </div>
            )}

            {keypair.classicalPkHex && (
              <div className="rounded-sm border border-hairline bg-raised p-3">
                <dt className="font-mono text-xs text-ink-secondary">
                  Classical PK (Hex)
                </dt>
                <dd className="mt-1 break-all font-mono text-xs tabular-nums text-ink-primary">
                  {keypair.classicalPkHex}
                </dd>
              </div>
            )}
          </dl>
        )}
      </section>

      {/* Step 2: Sign Payload & Simulate Attacks */}
      <section className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline pb-4">
          <div>
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-brand-primary" aria-hidden="true" />
              <h2 className="font-display text-lg font-semibold tracking-tight text-ink-primary">
                2. Sign Payload &amp; Simulate Tamper / Downgrade Attacks
              </h2>
            </div>
            <p className="mt-1 text-sm text-ink-secondary">
              Every{' '}
              <code className="rounded-xs bg-raised px-1 py-0.5 text-xs text-ink-primary">
                HybridEnvelope
              </code>{' '}
              binds domain separation and both public keys into{' '}
              <code className="rounded-xs bg-raised px-1 py-0.5 text-xs text-ink-primary">
                signing_preimage()
              </code>
              .
            </p>
          </div>
          {displayedEnv && verifyState && (
            <DualSealBadge
              key={`${displayedEnv.scheme}-${activeAttack ?? 'valid'}-${envelope?.payload.length ?? 0}`}
              scheme={mapBadgeScheme(displayedEnv.scheme)}
              envelope={displayedEnv}
              pqVerified={verifyState.ok}
            />
          )}
        </div>

        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <label
              htmlFor="domain-input"
              className="block font-mono text-xs font-medium text-ink-secondary"
            >
              Domain Separation Tag
            </label>
            <input
              id="domain-input"
              type="text"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              spellCheck={false}
              className="w-full rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-sm text-ink-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
            />
          </div>
          <div className="space-y-2">
            <label
              htmlFor="payload-input"
              className="block font-mono text-xs font-medium text-ink-secondary"
            >
              Payload (UTF-8)
            </label>
            <input
              id="payload-input"
              type="text"
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
              spellCheck={false}
              className="w-full rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-sm text-ink-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
            />
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={!keypair || !sdkReady || busy}
            onClick={() => void handleSign()}
            className="inline-flex items-center justify-center rounded-sm bg-brand-primary px-4 py-2 font-mono text-xs font-semibold text-ink-on-brand transition-colors hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
          >
            Sign HybridEnvelope
          </button>

          <button
            type="button"
            disabled={!envelope || !hasClassicalLeg}
            onClick={() => void runAttack('classical')}
            className={`inline-flex items-center justify-center rounded-sm border px-3.5 py-2 font-mono text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              activeAttack === 'classical'
                ? 'border-semantic-danger bg-semantic-danger-subtle text-semantic-danger'
                : 'border-semantic-danger/45 bg-void text-semantic-danger hover:bg-semantic-danger-subtle'
            }`}
          >
            Test Attack: Flip Classical Bit
          </button>

          <button
            type="button"
            disabled={!envelope}
            onClick={() => void runAttack('mldsa')}
            className={`inline-flex items-center justify-center rounded-sm border px-3.5 py-2 font-mono text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              activeAttack === 'mldsa'
                ? 'border-semantic-danger bg-semantic-danger-subtle text-semantic-danger'
                : 'border-semantic-danger/45 bg-void text-semantic-danger hover:bg-semantic-danger-subtle'
            }`}
          >
            Test Attack: Flip ML-DSA Bit
          </button>

          <button
            type="button"
            disabled={!envelope}
            onClick={() => void runAttack('downgrade')}
            className={`inline-flex items-center justify-center rounded-sm border px-3.5 py-2 font-mono text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              activeAttack === 'downgrade'
                ? 'border-semantic-danger bg-semantic-danger-subtle text-semantic-danger'
                : 'border-semantic-danger/45 bg-void text-semantic-danger hover:bg-semantic-danger-subtle'
            }`}
          >
            Test Attack: Attempt Downgrade
          </button>

          <button
            type="button"
            disabled={!envelope}
            onClick={() => void runAttack('swap-pq-key')}
            className={`inline-flex items-center justify-center rounded-sm border px-3.5 py-2 font-mono text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              activeAttack === 'swap-pq-key'
                ? 'border-semantic-danger bg-semantic-danger-subtle text-semantic-danger'
                : 'border-semantic-danger/45 bg-void text-semantic-danger hover:bg-semantic-danger-subtle'
            }`}
          >
            Test Attack: Swap PQ Key
          </button>

          {tamperedEnvelope && (
            <button
              type="button"
              onClick={() => void restoreValid()}
              className="inline-flex items-center gap-1.5 rounded-sm border border-semantic-ok/45 bg-semantic-ok-subtle px-3.5 py-2 font-mono text-xs font-medium text-semantic-ok transition-colors hover:border-semantic-ok"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Restore Valid Envelope</span>
            </button>
          )}

          {displayedEnv && (
            <button
              type="button"
              onClick={() => void handleCopyJson(displayedEnv)}
              className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-3.5 py-2 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary"
            >
              {copied ? (
                <Check
                  className="h-3.5 w-3.5 text-semantic-ok"
                  aria-hidden="true"
                />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copied ? 'Copied JSON' : 'Copy Envelope JSON'}</span>
            </button>
          )}
        </div>

        {verifyState && (
          <div
            role="status"
            className={`mt-5 rounded-sm border p-3.5 ${
              verifyState.ok
                ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                : 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {verifyState.ok ? (
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-semibold">
                  {verifyState.message}
                </p>
                {signMs !== null && verifyMs !== null && (
                  <div className="mt-2 flex flex-wrap gap-2 font-mono text-xs tabular-nums">
                    <span className="rounded-xs border border-current/25 bg-void/40 px-2 py-0.5">
                      sign: {signMs.toFixed(2)} ms
                    </span>
                    <span className="rounded-xs border border-current/25 bg-void/40 px-2 py-0.5">
                      verify: {verifyMs.toFixed(2)} ms
                    </span>
                    {displayedEnv && (
                      <>
                        <span className="rounded-xs border border-current/25 bg-void/40 px-2 py-0.5">
                          classical_sig: {displayedEnv.classical_sig.length} B
                        </span>
                        <span className="rounded-xs border border-current/25 bg-void/40 px-2 py-0.5">
                          pq_sig: {displayedEnv.pq_sig.length.toLocaleString()} B
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {displayedEnv && (
          <div className="mt-4 overflow-hidden rounded-sm border border-hairline bg-void">
            <div className="flex items-center justify-between border-b border-hairline bg-raised px-3.5 py-2">
              <span className="font-mono text-xs font-medium text-ink-secondary">
                Envelope Summary (ZEKKO_ENV_V{displayedEnv.version})
              </span>
              <span className="font-mono text-xs tabular-nums text-ink-secondary">
                {displayedEnv.scheme}
              </span>
            </div>
            <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed tabular-nums text-ink-primary">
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
          </div>
        )}

        {/* Collapsible Custom Envelope Verifier */}
        <div className="mt-6 border-t border-hairline pt-5">
          <button
            type="button"
            aria-expanded={customOpen}
            aria-controls="custom-verify-section"
            onClick={() => setCustomOpen((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-raised px-3.5 py-2 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary"
          >
            {customOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {customOpen
                ? 'Hide Custom Envelope Verifier'
                : 'Verify Custom Envelope JSON'}
            </span>
          </button>

          {customOpen && (
            <div id="custom-verify-section" className="mt-4 space-y-3">
              <label
                htmlFor="custom-envelope-json"
                className="block font-mono text-xs font-medium text-ink-secondary"
              >
                Paste Raw HybridEnvelope JSON or Explorer API Payload
              </label>
              <textarea
                id="custom-envelope-json"
                rows={6}
                value={customJson}
                onChange={(e) => setCustomJson(e.target.value)}
                spellCheck={false}
                placeholder='{"version":1,"scheme":"HybridSecp256k1MlDsa65",...} or {"envelope":{...}}'
                className="w-full rounded-sm border border-hairline bg-void px-3 py-2.5 font-mono text-xs tabular-nums text-ink-primary placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
              />
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={!sdkReady}
                  onClick={() => void handleVerifyCustom()}
                  className="inline-flex items-center justify-center rounded-sm bg-brand-primary px-4 py-2 font-mono text-xs font-semibold text-ink-on-brand transition-colors hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Verify Custom JSON
                </button>
                {displayedEnv && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomJson(JSON.stringify(displayedEnv, null, 2));
                      setCustomResult(null);
                    }}
                    className="inline-flex items-center justify-center rounded-sm border border-hairline bg-raised px-3.5 py-2 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary"
                  >
                    Load Current Envelope
                  </button>
                )}
              </div>

              {customResult && (
                <div
                  role="status"
                  className={`rounded-sm border p-3.5 ${
                    customResult.ok
                      ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                      : 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger'
                  }`}
                >
                  <p className="text-sm font-semibold">
                    {customResult.message}
                  </p>
                  {customResult.meta && (
                    <div className="mt-2 flex flex-wrap gap-2 font-mono text-xs tabular-nums">
                      <span className="rounded-xs border border-current/25 bg-void/40 px-2 py-0.5">
                        scheme: {customResult.meta.scheme}
                      </span>
                      <span className="rounded-xs border border-current/25 bg-void/40 px-2 py-0.5">
                        domain: {customResult.meta.domain}
                      </span>
                      <span className="rounded-xs border border-current/25 bg-void/40 px-2 py-0.5">
                        verify: {customResult.meta.verifyMs.toFixed(2)} ms
                      </span>
                      <span className="rounded-xs border border-current/25 bg-void/40 px-2 py-0.5">
                        classical_sig: {customResult.meta.classicalSigBytes} B
                      </span>
                      <span className="rounded-xs border border-current/25 bg-void/40 px-2 py-0.5">
                        pq_sig: {customResult.meta.pqSigBytes.toLocaleString()}{' '}
                        B
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
