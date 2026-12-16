// SPDX-License-Identifier: MIT OR Apache-2.0
import { useState } from 'react';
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
  const [error, setError] = useState<string | null>(null);

  const runBench = () => {
    setError(null);
    setRunning(true);
    // Yield to browser paint before synchronous WASM loop
    setTimeout(() => {
      try {
        benchmarkScheme('ed25519', 3); // brief warmup
        const out: BenchmarkResult[] = [];
        for (const scheme of BENCH_SCHEMES) {
          out.push(benchmarkScheme(scheme, ITERATIONS));
        }
        setResults(out);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setRunning(false);
      }
    }, 16);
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
          <button className="btn primary" disabled={running} onClick={runBench}>
            {running ? 'Running 25x Benchmark…' : `Run ${ITERATIONS}x Browser Benchmark`}
          </button>
          <button className="btn" disabled={results.length === 0} onClick={exportJson}>
            Export JSON
          </button>
        </div>
      </div>

      {error && <div className="banner fail">{error}</div>}

      {results.length === 0 ? (
        <div className="banner warn">
          Click <strong>Run {ITERATIONS}x Browser Benchmark</strong> to measure live keygen, sign, and verify latency across all 7 classical, FIPS 204 ML-DSA, and hybrid schemes.
        </div>
      ) : (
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
      )}
    </div>
  );
}
