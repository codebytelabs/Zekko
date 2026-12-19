// SPDX-License-Identifier: MIT OR Apache-2.0
import { useEffect, useRef, useState } from 'react';
import { benchmarkScheme, type BenchmarkResult, type CryptoScheme } from '@zekko/pq-sdk';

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

export function BenchmarkTab() {
  const [results, setResults] = useState<BenchmarkResult[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ index: number; scheme: CryptoScheme } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const runBench = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setError(null);
    setResults([]);
    setRunning(true);
    setProgress({ index: 1, scheme: BENCH_SCHEMES[0] ?? 'ed25519' });

    const step = (idx: number, warmupDone: boolean) => {
      if (!mountedRef.current) return;
      const scheme = BENCH_SCHEMES[idx];
      if (!scheme) {
        setRunning(false);
        setProgress(null);
        return;
      }

      setProgress({ index: idx + 1, scheme });

      timerRef.current = setTimeout(() => {
        if (!mountedRef.current) return;
        try {
          if (!warmupDone) {
            benchmarkScheme('ed25519', 3);
          }
          const res = benchmarkScheme(scheme, ITERATIONS);
          setResults((prev) => [...prev, res]);
          if (idx + 1 < BENCH_SCHEMES.length) {
            step(idx + 1, true);
          } else {
            setRunning(false);
            setProgress(null);
          }
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          setRunning(false);
          setProgress(null);
        }
      }, 16);
    };

    step(0, false);
  };

  const exportJson = () => {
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

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Live Browser WASM Benchmark</h2>
          <p className="panel-desc">
            Runs <code>benchmarkScheme(scheme, {ITERATIONS})</code> inside your browser’s WebAssembly engine.
          </p>
        </div>
        <div className="btn-row" style={{ marginTop: 0 }}>
          <button type="button" className="btn primary" disabled={running} onClick={runBench}>
            {running ? 'Running Benchmark…' : `Run ${ITERATIONS}x Browser Benchmark`}
          </button>
          <button
            type="button"
            className="btn"
            disabled={running || results.length === 0}
            onClick={exportJson}
          >
            Export JSON
          </button>
        </div>
      </div>

      {error && (
        <div className="banner fail" role="alert">
          {error}
        </div>
      )}

      {running && progress && (
        <div className="banner warn" role="status" aria-live="polite">
          Benchmarking {progress.index} / {BENCH_SCHEMES.length}: <code>{progress.scheme}</code>…
        </div>
      )}

      {results.length === 0 && !running ? (
        <div className="banner warn">
          Click <strong>Run {ITERATIONS}x Browser Benchmark</strong> to measure live keygen, sign, and verify latency across all {BENCH_SCHEMES.length} classical, FIPS 204 ML-DSA, and hybrid schemes.
        </div>
      ) : (
        results.length > 0 && (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table className="bench-table">
                <thead>
                  <tr>
                    <th>Scheme</th>
                    <th>Keygen (ms/op)</th>
                    <th>Sign (ms/op)</th>
                    <th>Verify (ms/op)</th>
                    <th>Public Key (B)</th>
                    <th>Signature (B)</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.scheme}>
                      <td>{r.scheme}</td>
                      <td>{(r.keygenMs / r.iterations).toFixed(2)}</td>
                      <td>{(r.signMs / r.iterations).toFixed(2)}</td>
                      <td>{(r.verifyMs / r.iterations).toFixed(2)}</td>
                      <td>{r.pkBytes.toLocaleString()}</td>
                      <td>{r.sigBytes.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bench-bars" aria-label="Verify latency comparison">
              <div className="bench-bars-title">Verify Latency Comparison (ms/op)</div>
              <div className="bench-bar-list">
                {results.map((r) => {
                  const verifyPerOp = r.verifyMs / r.iterations;
                  const ratio = Math.min(1, Math.max(0.02, verifyPerOp / maxVerifyMsPerOp));
                  return (
                    <div key={r.scheme} className="bench-bar-row">
                      <span className="bench-bar-label">{r.scheme}</span>
                      <div className="bench-bar-track" aria-hidden="true">
                        <div
                          className="bench-bar-fill"
                          style={{ transform: `scaleX(${ratio.toFixed(3)})` }}
                        />
                      </div>
                      <span className="bench-bar-val">{verifyPerOp.toFixed(2)} ms</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
}
