// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
 ChevronDown,
 ChevronUp,
 Cpu,
 ExternalLink,
 RefreshCw,
 ShieldAlert,
 ShieldCheck,
} from 'lucide-react';
import { initPqSdk, verifyEnvelope } from '@zekko/pq-sdk';
import type { TxRecord } from '@zekko/provider';
import { useAppShell } from '@/components/layout/AppProviders';
import { DualSealBadge } from '@/components/layout/DualSealBadge';
import { CopyButton } from './ExplorerBadges';
import { computePublicKeyFingerprint, formatSchemeName } from './format';

interface LocalVerifyState {
 status: 'idle' | 'verifying' | 'passed' | 'failed' | 'error';
 latencyMs: number | null;
 detail: string | null;
}

export function ProofInspectorCard({ tx }: { tx: TxRecord }): React.ReactElement {
 const { markOnboardingStep } = useAppShell();
 const [fingerprint, setFingerprint] = useState<string | null>(null);
 const [jsonExpanded, setJsonExpanded] = useState<boolean>(false);
 const [verifyState, setVerifyState] = useState<LocalVerifyState>({
 status: 'idle',
 latencyMs: null,
 detail: null,
  });

 const envelopeJson = useMemo(() => {
 try {
 return JSON.stringify(tx.envelope, null, 2);
    } catch {
 return '{}';
    }
  }, [tx.envelope]);

 useEffect(() => {
 let cancelled = false;
 void computePublicKeyFingerprint(
 tx.envelope.classical_pk,
 tx.envelope.pq_pk
    ).then((digest) => {
 if (!cancelled) setFingerprint(digest);
    });
 return () => {
 cancelled = true;
    };
  }, [tx.envelope.classical_pk, tx.envelope.pq_pk]);

 const handleLocalVerify = useCallback(async (): Promise<void> => {
 setVerifyState({
 status: 'verifying',
 latencyMs: null,
 detail: null,
    });

 try {
 await initPqSdk();
 const start = performance.now();
 const isValid = verifyEnvelope(tx.envelope);
 const elapsed = performance.now() - start;
 const formattedMs = Number(elapsed.toFixed(2));

 if (isValid) {
 markOnboardingStep('verify');
 setVerifyState({
 status: 'passed',
 latencyMs: formattedMs,
 detail:
 'Both classical signature and NIST FIPS 204 ML-DSA lattice signature passed local WebAssembly verification.',
        });
      } else {
 setVerifyState({
 status: 'failed',
 latencyMs: formattedMs,
 detail:
 'Verification rejected: signature bytes, public key, domain tag, or payload do not match.',
        });
      }
    } catch (err) {
 setVerifyState({
 status: 'error',
 latencyMs: null,
 detail:
 err instanceof Error
            ? err.message
            : 'Unable to initialize @zekko/pq-sdk WebAssembly module.',
      });
    }
  }, [tx.envelope, markOnboardingStep]);

 const classicalSigBytes =
 tx.classical_sig_bytes > 0
      ? tx.classical_sig_bytes
      : tx.envelope.classical_sig.length;
 const pqSigBytes =
 tx.pq_sig_bytes > 0 ? tx.pq_sig_bytes : tx.envelope.pq_sig.length;
 const classicalPkBytes =
 tx.classical_pk_bytes > 0
      ? tx.classical_pk_bytes
      : tx.envelope.classical_pk.length;
 const pqPkBytes =
 tx.pq_pk_bytes > 0 ? tx.pq_pk_bytes : tx.envelope.pq_pk.length;

 return (
    <section
 aria-labelledby="proof-inspector-heading"
 className="rounded-md border border-hairline bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-4">
        <div>
          <div className="inline-flex items-center gap-2 font-mono text-xs text-brand-primary">
            <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Cryptographic Proof Inspector</span>
          </div>
          <h2
 id="proof-inspector-heading"
 className="mt-1 font-display text-lg font-semibold text-ink-primary"
          >
 NIST FIPS 204 HybridEnvelope Verification
          </h2>
        </div>

        <DualSealBadge
 scheme={tx.scheme}
 envelope={tx.envelope}
 classicalSigBytes={classicalSigBytes}
 pqSigBytes={pqSigBytes}
 pqVerified={tx.pq_verified}
        />
      </div>

      <div className="border-b border-hairline bg-void/40 px-5 py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-xl text-xs leading-relaxed text-ink-secondary">
 Don&apos;t trust the RPC node blindly. Execute Zekko&apos;s Rust-to-WASM verifier directly in your browser tab to verify both the classical and ML-DSA signatures over this exact envelope.
          </p>
          <button
 type="button"
 onClick={() => void handleLocalVerify()}
 disabled={verifyState.status === 'verifying'}
 className="inline-flex shrink-0 items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-60"
          >
            {verifyState.status === 'verifying' ? (
              <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {verifyState.status === 'verifying'
                ? 'Verifying in WASM...'
                : 'Re-Verify Signature Locally in Browser WASM'}
            </span>
          </button>
        </div>

        {verifyState.status !== 'idle' && verifyState.status !== 'verifying' && (
          <div
 role="status"
 aria-live="polite"
 className={`mt-4 rounded-sm border p-3.5 ${
 verifyState.status === 'passed'
                ? 'border-semantic-ok/50 bg-semantic-ok-subtle'
                : 'border-semantic-danger/50 bg-semantic-danger-subtle'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
 className={`inline-flex items-center gap-2 font-mono text-xs font-semibold ${
 verifyState.status === 'passed'
                    ? 'text-semantic-ok'
                    : 'text-semantic-danger'
                }`}
              >
                {verifyState.status === 'passed' ? (
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {verifyState.status === 'passed'
                    ? 'VERIFY PASSED'
                    : verifyState.status === 'failed'
                      ? 'VERIFY FAILED'
                      : 'VERIFICATION ERROR'}
                </span>
              </div>
              {verifyState.latencyMs !== null && (
                <span className="rounded-xs border border-hairline bg-surface px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-ink-primary">
 Local WASM Latency: {verifyState.latencyMs.toFixed(2)} ms
                </span>
              )}
            </div>
            {verifyState.detail && (
              <p className="mt-1.5 text-xs leading-relaxed text-ink-primary">
                {verifyState.detail}
              </p>
            )}
          </div>
        )}
      </div>

      <dl className="divide-y divide-hairline text-sm">
        <div className="grid grid-cols-1 gap-1 px-5 py-3 sm:grid-cols-3 sm:gap-4">
          <dt className="font-mono text-xs text-ink-secondary">
 Signature Scheme
          </dt>
          <dd className="font-mono text-xs font-semibold text-ink-primary sm:col-span-2">
            {formatSchemeName(tx.scheme)}
            <span className="ml-2 font-normal text-ink-secondary">({tx.scheme})</span>
          </dd>
        </div>

        <div className="grid grid-cols-1 gap-1 px-5 py-3 sm:grid-cols-3 sm:gap-4">
          <dt className="font-mono text-xs text-ink-secondary">
 Envelope Domain
          </dt>
          <dd className="flex flex-wrap items-center gap-2 font-mono text-xs text-ink-primary sm:col-span-2">
            <span>{tx.envelope.domain}</span>
            <span className="rounded-xs border border-hairline bg-raised px-1.5 py-0.5 text-ink-secondary">
 v{tx.envelope.version}
            </span>
          </dd>
        </div>

        <div className="grid grid-cols-1 gap-1 px-5 py-3 sm:grid-cols-3 sm:gap-4">
          <dt className="font-mono text-xs text-ink-secondary">
 Classical Signature Bytes
          </dt>
          <dd className="font-mono text-xs tabular-nums text-ink-primary sm:col-span-2">
            {classicalSigBytes.toLocaleString()} B
          </dd>
        </div>

        <div className="grid grid-cols-1 gap-1 px-5 py-3 sm:grid-cols-3 sm:gap-4">
          <dt className="font-mono text-xs text-ink-secondary">
 FIPS 204 ML-DSA Signature Bytes
          </dt>
          <dd className="font-mono text-xs font-semibold tabular-nums text-brand-primary sm:col-span-2">
            {pqSigBytes.toLocaleString()} B
          </dd>
        </div>

        <div className="grid grid-cols-1 gap-1 px-5 py-3 sm:grid-cols-3 sm:gap-4">
          <dt className="font-mono text-xs text-ink-secondary">
 Public Key Sizes
          </dt>
          <dd className="font-mono text-xs tabular-nums text-ink-primary sm:col-span-2">
 Classical: {classicalPkBytes.toLocaleString()} B
            <span className="mx-2 text-ink-secondary">|</span>
 ML-DSA: {pqPkBytes.toLocaleString()} B
          </dd>
        </div>

        <div className="grid grid-cols-1 gap-1 px-5 py-3 sm:grid-cols-3 sm:gap-4">
          <dt className="font-mono text-xs text-ink-secondary">
 Public Key Fingerprint (SHA-256)
          </dt>
          <dd className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <span className="break-all font-mono text-xs tabular-nums text-ink-primary">
              {fingerprint ?? 'Computing SHA-256 digest...'}
            </span>
            {fingerprint && (
              <CopyButton value={fingerprint} label="Copy public key fingerprint" />
            )}
          </dd>
        </div>
      </dl>

      <div className="border-t border-hairline px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
 type="button"
 onClick={() => setJsonExpanded((prev) => !prev)}
 aria-expanded={jsonExpanded}
 className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-raised px-3 py-1.5 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-border-strong"
          >
            {jsonExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {jsonExpanded ? 'Hide Raw HybridEnvelope JSON' : 'Show Raw HybridEnvelope JSON'}
            </span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <CopyButton
 value={envelopeJson}
 label="Copy raw HybridEnvelope JSON"
 text="Copy Envelope JSON"
            />
            <Link
 href="/playground"
 className="inline-flex items-center gap-1.5 rounded-xs border border-hairline bg-surface px-2.5 py-1 font-mono text-xs text-ink-secondary transition-colors hover:border-border-strong hover:text-brand-primary"
            >
              <span>Open in Playground</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {jsonExpanded && (
          <pre className="mt-3 max-h-96 overflow-auto rounded-sm border border-hairline bg-void p-4 font-mono text-xs leading-relaxed text-ink-primary">
            <code>{envelopeJson}</code>
          </pre>
        )}
      </div>
    </section>
  );
}
