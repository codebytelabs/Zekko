// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  generateKeypair,
  initPqSdk,
  signEnvelope,
  verifyEnvelope,
  type CryptoScheme,
  type HybridEnvelope,
  type HybridKeypair,
} from '@zekko/pq-sdk';
import { DualSealBadge } from '@/components/layout/DualSealBadge';

type DemoScheme = 'hybrid-ed25519-mldsa65' | 'hybrid-secp256k1-mldsa65';

interface DemoResult {
  keypair: HybridKeypair;
  originalEnvelope: HybridEnvelope;
  activeEnvelope: HybridEnvelope;
  tampered: boolean;
  verified: boolean;
  keygenMs: number;
  signMs: number;
  verifyMs: number;
}

const SAMPLE_PAYLOAD = JSON.stringify({
  chain_id: 'zekko-testnet-2',
  action: 'transfer',
  asset: 'ZKO',
  amount: '25.0000',
  nonce: 0,
});

function tamperEnvelopePqSig(envelope: HybridEnvelope): HybridEnvelope {
  const clonedPqSig = [...envelope.pq_sig];
  if (clonedPqSig.length > 0) {
    const firstByte = clonedPqSig[0] ?? 0;
    clonedPqSig[0] = firstByte ^ 0xff;
  }
  return {
    ...envelope,
    pq_sig: clonedPqSig,
  };
}

export function DualCurveDemoWidget(): React.ReactElement {
  const [scheme, setScheme] = useState<DemoScheme>('hybrid-ed25519-mldsa65');
  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DemoResult | null>(null);

  const runLiveProof = useCallback(
    async (selectedScheme: DemoScheme): Promise<void> => {
      setRunning(true);
      setError(null);
      try {
        await initPqSdk();

        const t0 = performance.now();
        const keypair = generateKeypair(selectedScheme as CryptoScheme);
        const keygenMs = Number((performance.now() - t0).toFixed(2));

        const t1 = performance.now();
        const envelope = signEnvelope(
          keypair,
          'zekko-testnet-2:tx:v1',
          SAMPLE_PAYLOAD
        );
        const signMs = Number((performance.now() - t1).toFixed(2));

        const t2 = performance.now();
        const verified = verifyEnvelope(envelope);
        const verifyMs = Number((performance.now() - t2).toFixed(2));

        setResult({
          keypair,
          originalEnvelope: envelope,
          activeEnvelope: envelope,
          tampered: false,
          verified,
          keygenMs,
          signMs,
          verifyMs,
        });
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to initialize browser WebAssembly module.'
        );
      } finally {
        setRunning(false);
      }
    },
    []
  );

  const handleToggleTamper = useCallback((): void => {
    if (!result) return;
    const nextTampered = !result.tampered;
    const candidate = nextTampered
      ? tamperEnvelopePqSig(result.originalEnvelope)
      : result.originalEnvelope;

    const t0 = performance.now();
    const verified = verifyEnvelope(candidate);
    const verifyMs = Number((performance.now() - t0).toFixed(2));

    setResult({
      ...result,
      activeEnvelope: candidate,
      tampered: nextTampered,
      verified,
      verifyMs,
    });
  }, [result]);

  return (
    <div className="rounded-md border border-hairline bg-surface p-5 shadow-panel sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-4">
        <div>
          <h2 className="font-display text-base font-semibold text-ink-primary">
            Interactive Browser WASM Signature Verification
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Signature verification only (no wallet or RPC), not consensus, finality, network TPS, or audit evidence
          </p>
        </div>
        <span className="rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-brand-primary">
          @zekko/pq-sdk
        </span>
      </div>

      <div className="mt-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setScheme('hybrid-ed25519-mldsa65')}
            className={`rounded-xs border px-3 py-1.5 font-mono text-xs transition-colors duration-150 ${
              scheme === 'hybrid-ed25519-mldsa65'
                ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Ed25519 + ML-DSA-65
          </button>
          <button
            type="button"
            onClick={() => setScheme('hybrid-secp256k1-mldsa65')}
            className={`rounded-xs border px-3 py-1.5 font-mono text-xs transition-colors duration-150 ${
              scheme === 'hybrid-secp256k1-mldsa65'
                ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
            }`}
          >
            secp256k1 + ML-DSA-65
          </button>
        </div>

        <div className="mt-4 rounded-sm border border-hairline bg-void p-3 font-mono text-xs text-ink-secondary">
          <div className="flex items-center justify-between gap-2 text-ink-primary">
            <span>Payload (zekko-testnet-2:tx:v1)</span>
            <span className="tabular-nums text-ink-secondary">
              {SAMPLE_PAYLOAD.length} B
            </span>
          </div>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all text-xs leading-relaxed text-ink-secondary">
            {SAMPLE_PAYLOAD}
          </pre>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={running}
            onClick={() => void runLiveProof(scheme)}
            className="inline-flex items-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
          >
            {running ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {running
                ? 'Signing in WASM...'
                : result
                  ? 'Generate New Keypair and Sign'
                  : 'Generate Keypair, Sign and Verify'}
            </span>
          </button>

          {result && (
            <button
              type="button"
              onClick={handleToggleTamper}
              className={`inline-flex items-center gap-1.5 rounded-sm border px-3 py-2.5 font-mono text-xs font-medium transition-colors duration-150 ${
                result.tampered
                  ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                  : 'border-brand-signal/50 bg-brand-signal-subtle text-brand-signal'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {result.tampered
                  ? 'Restore Valid PQ Signature'
                  : 'Tamper PQ Sig (1 Byte)'}
              </span>
            </button>
          )}
        </div>

        {error && (
          <p role="alert" className="mt-3 text-xs text-semantic-danger">
            {error}
          </p>
        )}

        {result ? (
          <div className="mt-4 space-y-3 border-t border-hairline pt-4">
            <div
              className={`flex items-start gap-2.5 rounded-sm border p-3 text-xs ${
                result.verified
                  ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                  : 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger'
              }`}
            >
              {result.verified ? (
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div>
                <div className="font-mono font-semibold">
                  {result.verified
                    ? 'Dual-Curve Envelope Verified (Classical + ML-DSA-65)'
                    : 'Envelope Rejected: Post-Quantum Signature Tampered'}
                </div>
                <p className="mt-0.5 text-ink-primary">
                  {result.verified
                    ? 'Both signature legs passed verification against the domain-separated payload (signature check only).'
                    : 'Classical signature remained untouched, yet modifying 1 byte of ML-DSA-65 caused rejection.'}
                </p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
              <div className="rounded-xs border border-hairline bg-void p-2.5">
                <dt className="text-ink-secondary">Classical Sig</dt>
                <dd className="mt-1 font-mono font-semibold tabular-nums text-ink-primary">
                  {result.activeEnvelope.classical_sig.length} B
                </dd>
              </div>
              <div className="rounded-xs border border-hairline bg-void p-2.5">
                <dt className="text-ink-secondary">ML-DSA-65 Sig</dt>
                <dd className="mt-1 font-mono font-semibold tabular-nums text-ink-primary">
                  {result.activeEnvelope.pq_sig.length.toLocaleString()} B
                </dd>
              </div>
              <div className="rounded-xs border border-hairline bg-void p-2.5">
                <dt className="text-ink-secondary">Sign Time</dt>
                <dd className="mt-1 font-mono font-semibold tabular-nums text-ink-primary">
                  {result.signMs} ms
                </dd>
              </div>
              <div className="rounded-xs border border-hairline bg-void p-2.5">
                <dt className="text-ink-secondary">Verify Time</dt>
                <dd className="mt-1 font-mono font-semibold tabular-nums text-ink-primary">
                  {result.verifyMs} ms
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="font-mono text-xs tabular-nums text-ink-secondary">
                Key ID: {result.keypair.keyIdHex.slice(0, 16)}...
              </span>
              <DualSealBadge
                scheme={result.activeEnvelope.scheme}
                envelope={result.activeEnvelope}
                pqVerified={result.verified}
              />
            </div>
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-2 rounded-sm border border-hairline bg-void px-3 py-2.5 text-xs text-ink-secondary">
            <CheckCircle2
              className="h-4 w-4 shrink-0 text-brand-primary"
              aria-hidden="true"
            />
            <span>
              Click above to execute local keygen, hybrid signing, and signature
              verification in WebAssembly (no wallet or RPC required).
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
