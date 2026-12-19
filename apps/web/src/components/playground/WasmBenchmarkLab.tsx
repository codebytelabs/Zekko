// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Activity, Download, Play, ShieldAlert } from 'lucide-react';
import {
  benchmarkScheme,
  initPqSdk,
  type BenchmarkResult,
  type CryptoScheme,
} from '@zekko/pq-sdk';

const BENCH_SCHEMES: CryptoScheme[] = [
  'ed25519',
  'secp256k1-ecdsa',
  'mldsa-44',
  'mldsa-65',
  'mldsa-87',
  'hybrid-ed25519-mldsa65',
  'hybrid-secp256k1-mldsa65',
];

const ITERATIONS = 25;

export interface WasmBenchmarkLabProps {
  sdkReady: boolean;
}

function getSchemeBarTone(scheme: CryptoScheme): string {
  if (scheme.startsWith('hybrid-')) return 'bg-brand-primary';
  if (scheme.startsWith('mldsa-')) return 'bg-semantic-ok';
  return 'bg-brand-signal';
}

function getSchemeCategory(scheme: CryptoScheme): string {
  if (scheme.startsWith('hybrid-')) return 'Hybrid';
  if (scheme.startsWith('mldsa-')) return 'Pure PQ';
  return 'Classical';
}

export function WasmBenchmarkLab({
  sdkReady,
}: WasmBenchmarkLabProps): React.ReactElement {
  const [results, setResults] = useState<BenchmarkResult[]>([]);
  const [running, setRunning] = useState<boolean>(false);
  const [progress, setProgress] = useState<{
    index: number;
    scheme: CryptoScheme;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const runBench = async (): Promise<void> => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setError(null);
    setResults([]);
    setRunning(true);
    setProgress({ index: 1, scheme: BENCH_SCHEMES[0] ?? 'ed25519' });

    try {
      await initPqSdk();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRunning(false);
      setProgress(null);
      return;
    }

    const scheduleStep = (idx: number, warmupDone: boolean): void => {
      if (!mountedRef.current) return;
      const scheme = BENCH_SCHEMES[idx];
      if (!scheme) {
        setRunning(false);
        setProgress(null);
        return;
      }

      setProgress({ index: idx + 1, scheme });

      const execute = (): void => {
        timerRef.current = setTimeout(() => {
          if (!mountedRef.current) return;
          try {
            if (!warmupDone) {
              benchmarkScheme('ed25519', 3);
            }
            const res = benchmarkScheme(scheme, ITERATIONS);
            setResults((prev) => [...prev, res]);
            if (idx + 1 < BENCH_SCHEMES.length) {
              scheduleStep(idx + 1, true);
            } else {
              setRunning(false);
              setProgress(null);
            }
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setRunning(false);
            setProgress(null);
          }
        }, 0);
      };

      if (typeof window !== 'undefined' && 'requestAnimationFrame' in window) {
        window.requestAnimationFrame(execute);
      } else {
        execute();
      }
    };

    scheduleStep(0, false);
  };

  const exportJson = (): void => {
    if (results.length === 0) return;
    const payload = {
      generatedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      iterationsPerScheme: ITERATIONS,
      results: results.map((r) => ({
        ...r,
        keygenMsPerOp: Number((r.keygenMs / r.iterations).toFixed(3)),
        signMsPerOp: Number((r.signMs / r.iterations).toFixed(3)),
        verifyMsPerOp: Number((r.verifyMs / r.iterations).toFixed(3)),
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'zekko-wasm-benchmark.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const maxVerifyMsPerOp = results.reduce((max, r) => {
    const val = r.verifyMs / r.iterations;
    return val > max ? val : max;
  }, 0.01);

  const completedCount = results.length;
  const progressPercent = Math.round(
    (completedCount / BENCH_SCHEMES.length) * 100
  );

  return (
    <section className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-hairline pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Activity
              className="h-4 w-4 text-brand-primary"
              aria-hidden="true"
            />
            <h2 className="font-display text-lg font-semibold tracking-tight text-ink-primary">
              Live Browser WASM Benchmark
            </h2>
          </div>
          <p className="mt-1 text-sm text-ink-secondary">
            Runs{' '}
            <code className="rounded-xs bg-raised px-1 py-0.5 text-xs text-ink-primary">
              benchmarkScheme(scheme, {ITERATIONS})
            </code>{' '}
            sequentially across all {BENCH_SCHEMES.length} schemes inside your
            WebAssembly runtime.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={!sdkReady || running}
            onClick={() => void runBench()}
            className="inline-flex items-center gap-1.5 rounded-sm bg-brand-primary px-4 py-2 font-mono text-xs font-semibold text-ink-on-brand transition-colors hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {running
                ? 'Running Benchmark...'
                : `Run ${ITERATIONS}x Browser Benchmark`}
            </span>
          </button>
          <button
            type="button"
            disabled={running || results.length === 0}
            onClick={exportJson}
            className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-3.5 py-2 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export JSON</span>
          </button>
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
          <span>{error}</span>
        </div>
      )}

      {running && progress && (
        <div
          className="mt-4 space-y-2 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle p-3.5"
          role="status"
          aria-live="polite"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums text-brand-signal">
            <span>
              Benchmarking {progress.index} / {BENCH_SCHEMES.length}:{' '}
              <strong className="text-ink-primary">{progress.scheme}</strong>
            </span>
            <span>{progressPercent}% complete</span>
          </div>
          <div
            role="progressbar"
            aria-valuenow={completedCount}
            aria-valuemin={0}
            aria-valuemax={BENCH_SCHEMES.length}
            aria-label="Benchmark progress"
            className="h-1.5 w-full overflow-hidden rounded-full bg-void"
          >
            <div
              className="h-full origin-left bg-brand-primary transition-transform duration-200"
              style={{
                transform: `scaleX(${Math.max(0.04, completedCount / BENCH_SCHEMES.length).toFixed(3)})`,
              }}
            />
          </div>
        </div>
      )}

      {results.length === 0 && !running ? (
        <div className="mt-5 rounded-sm border border-hairline bg-raised p-4 text-sm text-ink-secondary">
          Click{' '}
          <strong className="font-mono text-xs text-ink-primary">
            Run {ITERATIONS}x Browser Benchmark
          </strong>{' '}
          to measure live keygen, sign, and verify latency across Ed25519,
          secp256k1, FIPS 204 ML-DSA-44/65/87, and both dual-curve hybrid
          schemes on this device.
        </div>
      ) : (
        results.length > 0 && (
          <div className="mt-5 space-y-6">
            <div className="overflow-x-auto rounded-sm border border-hairline">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-hairline bg-raised font-mono text-ink-secondary">
                    <th className="px-3.5 py-2.5 font-medium">Scheme</th>
                    <th className="px-3.5 py-2.5 font-medium">Class</th>
                    <th className="px-3.5 py-2.5 text-right font-medium">
                      Keygen ms
                    </th>
                    <th className="px-3.5 py-2.5 text-right font-medium">
                      Sign ms
                    </th>
                    <th className="px-3.5 py-2.5 text-right font-medium">
                      Verify ms
                    </th>
                    <th className="px-3.5 py-2.5 text-right font-medium">
                      PK bytes
                    </th>
                    <th className="px-3.5 py-2.5 text-right font-medium">
                      Sig bytes
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline bg-void font-mono tabular-nums text-ink-primary">
                  {results.map((r) => (
                    <tr key={r.scheme} className="hover:bg-raised/60">
                      <td className="px-3.5 py-2.5 font-medium">{r.scheme}</td>
                      <td className="px-3.5 py-2.5 text-ink-secondary">
                        {getSchemeCategory(r.scheme)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {(r.keygenMs / r.iterations).toFixed(2)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {(r.signMs / r.iterations).toFixed(2)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-semibold text-brand-primary">
                        {(r.verifyMs / r.iterations).toFixed(2)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {r.pkBytes.toLocaleString()}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {r.sigBytes.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div
              className="rounded-sm border border-hairline bg-raised p-4"
              aria-label="Verify latency comparison"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-mono text-xs font-semibold text-ink-primary">
                  Verify Latency Comparison (ms / op)
                </h3>
                <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-ink-secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-xs bg-brand-signal"
                      aria-hidden="true"
                    />
                    Classical
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-xs bg-semantic-ok"
                      aria-hidden="true"
                    />
                    Pure PQ
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-xs bg-brand-primary"
                      aria-hidden="true"
                    />
                    Hybrid
                  </span>
                </div>
              </div>

              <div className="space-y-2.5">
                {results.map((r) => {
                  const verifyPerOp = r.verifyMs / r.iterations;
                  const ratio = Math.min(
                    1,
                    Math.max(0.02, verifyPerOp / maxVerifyMsPerOp)
                  );
                  return (
                    <div
                      key={r.scheme}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[200px_minmax(0,1fr)_84px]"
                    >
                      <span className="truncate font-mono text-xs text-ink-primary">
                        {r.scheme}
                      </span>
                      <div
                        className="order-3 col-span-2 h-2.5 w-full overflow-hidden rounded-xs border border-hairline bg-void sm:order-2 sm:col-span-1"
                        aria-hidden="true"
                      >
                        <div
                          className={`h-full w-full origin-left ${getSchemeBarTone(r.scheme)}`}
                          style={{ transform: `scaleX(${ratio.toFixed(3)})` }}
                        />
                      </div>
                      <span className="order-2 text-right font-mono text-xs tabular-nums text-ink-secondary sm:order-3">
                        {verifyPerOp.toFixed(2)} ms
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )
      )}
    </section>
  );
}
