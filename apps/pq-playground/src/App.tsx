// SPDX-License-Identifier: MIT OR Apache-2.0
import { useEffect, useState } from 'react';
import { initPqSdk, supportedSchemes } from '@zekko/pq-sdk';
import { HybridSignerTab } from './components/HybridSignerTab';
import { BenchmarkTab } from './components/BenchmarkTab';
import { ExposureTab } from './components/ExposureTab';

type TabId = 'signer' | 'bench' | 'exposure';

export function App() {
  const [tab, setTab] = useState<TabId>('signer');
  const [ready, setReady] = useState(false);
  const [schemeCount, setSchemeCount] = useState<number>(0);
  const [initError, setInitError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    initPqSdk()
      .then(() => {
        if (cancelled) return;
        setSchemeCount(supportedSchemes().length);
        setReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setInitError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1 className="brand-title">Zekko PQ Playground</h1>
          <p className="brand-sub">
            Pure-Rust NIST FIPS 204 ML-DSA + Dual-Curve Hybrid Custody SDK (100% Client-Side WASM)
          </p>
        </div>
        <div className="status-row">
          <span className="pill">wasm: 246.4 KiB gz</span>
          {initError ? (
            <span className="pill err">WASM Error: {initError}</span>
          ) : ready ? (
            <span className="pill ok">WASM Ready · {schemeCount} schemes</span>
          ) : (
            <span className="pill">Initializing WASM…</span>
          )}
        </div>
      </header>

      <nav className="tabs" aria-label="Playground sections">
        <button
          className={`tab-btn ${tab === 'signer' ? 'active' : ''}`}
          onClick={() => setTab('signer')}
        >
          1. Dual-Curve Hybrid Signer
        </button>
        <button
          className={`tab-btn ${tab === 'bench' ? 'active' : ''}`}
          onClick={() => setTab('bench')}
        >
          2. Live Browser WASM Benchmark
        </button>
        <button
          className={`tab-btn ${tab === 'exposure' ? 'active' : ''}`}
          onClick={() => setTab('exposure')}
        >
          3. Quantum Exposure Quick Check
        </button>
      </nav>

      {initError ? (
        <div className="banner fail">
          Failed to initialize <code>@zekko/pq-sdk</code> WASM module: {initError}
        </div>
      ) : !ready && tab !== 'exposure' ? (
        <div className="panel">Loading WebAssembly cryptographic engine…</div>
      ) : (
        <>
          {tab === 'signer' && <HybridSignerTab />}
          {tab === 'bench' && <BenchmarkTab />}
          {tab === 'exposure' && <ExposureTab />}
        </>
      )}

      <footer className="footer">
        <span>Zero backend · Zero external API calls · All keys stay in browser memory</span>
        <span>@zekko/pq-sdk · fips204 0.5.1 · k256 0.14.0 · ed25519-dalek 2</span>
      </footer>
    </div>
  );
}
