// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  initPqSdk,
  verifyEnvelope,
  type HybridEnvelope,
} from '@zekko/pq-sdk';

export interface DualSealBadgeProps {
  scheme?: string;
  envelope?: HybridEnvelope;
  classicalSigBytes?: number;
  pqSigBytes?: number;
  pqVerified?: boolean;
  compact?: boolean;
  label?: string;
}

interface VerificationState {
  status: 'idle' | 'verifying' | 'passed' | 'failed' | 'error';
  latencyMs: number | null;
  message: string | null;
}

function formatSchemeTitle(scheme: string): string {
  switch (scheme) {
    case 'hybrid-ed25519-mldsa65':
      return 'Ed25519 + ML-DSA-65';
    case 'hybrid-secp256k1-mldsa65':
      return 'secp256k1 + ML-DSA-65';
    case 'hybrid-ed25519-mldsa87':
      return 'Ed25519 + ML-DSA-87';
    case 'hybrid-secp256k1-mldsa87':
      return 'secp256k1 + ML-DSA-87';
    case 'mldsa-65':
      return 'ML-DSA-65';
    case 'mldsa-87':
      return 'ML-DSA-87';
    case 'mldsa-44':
      return 'ML-DSA-44';
    case 'ed25519':
      return 'Ed25519';
    case 'secp256k1-ecdsa':
      return 'secp256k1 ECDSA';
    default:
      return scheme;
  }
}

function splitSchemeLegs(scheme: string): {
  classicalLabel: string;
  pqLabel: string;
} {
  if (scheme.includes('secp256k1')) {
    return {
      classicalLabel: 'secp256k1 ECDSA',
      pqLabel: scheme.includes('87') ? 'ML-DSA-87 (FIPS 204)' : 'ML-DSA-65 (FIPS 204)',
    };
  }
  if (scheme.includes('ed25519')) {
    return {
      classicalLabel: 'Ed25519',
      pqLabel: scheme.includes('87') ? 'ML-DSA-87 (FIPS 204)' : 'ML-DSA-65 (FIPS 204)',
    };
  }
  return {
    classicalLabel: 'None (Single-Leg)',
    pqLabel: formatSchemeTitle(scheme),
  };
}

function bytesToHexPreview(bytes: readonly number[], maxBytes = 16): string {
  const slice = bytes.slice(0, maxBytes);
  const hex = slice.map((b) => b.toString(16).padStart(2, '0')).join('');
  return bytes.length > maxBytes ? `0x${hex}...` : `0x${hex}`;
}

export function DualSealBadge({
  scheme = 'hybrid-ed25519-mldsa65',
  envelope,
  classicalSigBytes,
  pqSigBytes,
  pqVerified = true,
  compact = false,
  label,
}: DualSealBadgeProps): React.ReactElement {
  const [expanded, setExpanded] = useState<boolean>(false);
  const [copiedDomain, setCopiedDomain] = useState<boolean>(false);
  const [verification, setVerification] = useState<VerificationState>({
    status: 'idle',
    latencyMs: null,
    message: null,
  });

  const activeScheme = envelope?.scheme || scheme;
  const resolvedClassicalBytes =
    classicalSigBytes ?? envelope?.classical_sig.length ?? 64;
  const resolvedPqBytes =
    pqSigBytes ??
    envelope?.pq_sig.length ??
    (activeScheme.includes('87') ? 4627 : 3309);
  const { classicalLabel, pqLabel } = splitSchemeLegs(activeScheme);

  const effectivePassed =
    verification.status === 'passed'
      ? true
      : verification.status === 'failed'
        ? false
        : pqVerified;

  const handleReverify = useCallback(async (): Promise<void> => {
    if (!envelope) {
      setVerification({
        status: 'error',
        latencyMs: null,
        message: 'Envelope payload is not attached to this summary record.',
      });
      return;
    }

    setVerification({
      status: 'verifying',
      latencyMs: null,
      message: null,
    });

    try {
      await initPqSdk();
      const start = performance.now();
      const valid = verifyEnvelope(envelope);
      const elapsed = performance.now() - start;
      setVerification({
        status: valid ? 'passed' : 'failed',
        latencyMs: Number(elapsed.toFixed(2)),
        message: valid
          ? 'Both classical and NIST FIPS 204 ML-DSA signatures verified locally in browser WASM.'
          : 'Signature verification failed. Payload or signature bytes were altered.',
      });
    } catch (err) {
      setVerification({
        status: 'error',
        latencyMs: null,
        message:
          err instanceof Error
            ? err.message
            : 'Unable to run local WASM verification.',
      });
    }
  }, [envelope]);

  const handleCopyPayloadHex = useCallback(async (): Promise<void> => {
    if (!envelope) return;
    const hex = envelope.payload
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    try {
      await navigator.clipboard.writeText(hex);
      setCopiedDomain(true);
      window.setTimeout(() => setCopiedDomain(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  }, [envelope]);

  const toneClasses = effectivePassed
    ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
    : 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger';

  return (
    <div className="inline-block max-w-full align-top">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className={`inline-flex items-center gap-2 rounded-sm border px-2.5 py-1 font-mono text-xs font-medium transition-colors duration-150 ${toneClasses}`}
      >
        {effectivePassed ? (
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">
          {label ?? formatSchemeTitle(activeScheme)}
        </span>
        {!compact && (
          <span className="tabular-nums opacity-85">
            {effectivePassed ? 'Verified' : 'Rejected'}
          </span>
        )}
        {expanded ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div className="mt-2 w-full min-w-[280px] max-w-md rounded-md border border-hairline bg-surface p-3.5 text-left text-xs text-ink-primary shadow-panel">
          <div className="flex items-center justify-between gap-2 border-b border-hairline pb-2">
            <span className="font-mono font-semibold text-ink-primary">
              ZEKKO_ENV_V1 Dual Seal
            </span>
            <span
              className={`font-mono font-medium tabular-nums ${
                effectivePassed ? 'text-semantic-ok' : 'text-semantic-danger'
              }`}
            >
              {effectivePassed ? 'VALID SEAL' : 'REJECTED SEAL'}
            </span>
          </div>

          <dl className="mt-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-secondary">Classical Leg</dt>
              <dd className="font-mono tabular-nums text-ink-primary">
                {classicalLabel} ({resolvedClassicalBytes.toLocaleString()} B)
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-secondary">PQ Lattice Leg</dt>
              <dd className="font-mono tabular-nums text-ink-primary">
                {pqLabel} ({resolvedPqBytes.toLocaleString()} B)
              </dd>
            </div>
            {envelope && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-secondary">Domain</dt>
                  <dd className="truncate font-mono text-ink-primary">
                    {envelope.domain}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-secondary">Payload Bytes</dt>
                  <dd className="flex items-center gap-1.5 font-mono tabular-nums text-ink-primary">
                    <span>{bytesToHexPreview(envelope.payload, 8)}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyPayloadHex()}
                      aria-label="Copy envelope payload hex"
                      className="rounded-xs border border-hairline bg-raised p-1 text-ink-secondary hover:text-ink-primary"
                    >
                      {copiedDomain ? (
                        <Check className="h-3 w-3 text-semantic-ok" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3 w-3" aria-hidden="true" />
                      )}
                    </button>
                  </dd>
                </div>
              </>
            )}
          </dl>

          <div className="mt-3 border-t border-hairline pt-2.5">
            <button
              type="button"
              onClick={() => void handleReverify()}
              disabled={verification.status === 'verifying' || !envelope}
              className="inline-flex w-full items-center justify-center gap-2 rounded-sm border border-brand-primary/40 bg-brand-primary-subtle px-3 py-1.5 font-mono text-xs font-medium text-brand-primary transition-colors duration-150 hover:bg-brand-primary hover:text-ink-on-brand disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  verification.status === 'verifying' ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
              <span>
                {verification.status === 'verifying'
                  ? 'Verifying in WASM...'
                  : 'Re-Verify Locally in WASM'}
              </span>
            </button>

            {verification.message && (
              <p
                className={`mt-2 text-xs leading-relaxed ${
                  verification.status === 'passed'
                    ? 'text-semantic-ok'
                    : verification.status === 'failed' ||
                        verification.status === 'error'
                      ? 'text-semantic-danger'
                      : 'text-ink-secondary'
                }`}
              >
                {verification.message}
                {verification.latencyMs !== null && (
                  <span className="ml-1.5 font-mono font-semibold tabular-nums">
                    ({verification.latencyMs} ms)
                  </span>
                )}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
