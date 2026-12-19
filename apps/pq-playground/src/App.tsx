// SPDX-License-Identifier: MIT OR Apache-2.0
import { useEffect, useState } from 'react';
import { initPqSdk, supportedSchemes } from '@zekko/pq-sdk';
import { HybridSignerTab } from './components/HybridSignerTab';
import { BenchmarkTab } from './components/BenchmarkTab';
import { ExposureTab } from './components/ExposureTab';

type TabId = 'signer' | 'bench' | 'exposure';

const TABS: { id: TabId; label: string }[] = [
  { id: 'signer', label: '1. Dual-Curve Hybrid Signer' },
  { id: 'bench', label: '2. Live Browser WASM Benchmark' },
  { id: 'exposure', label: '3. Quantum Exposure Quick Check' },
];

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
          <span className="pill">Client-Side WASM</span>
          {initError ? (
            <span className="pill err">WASM Error: {initError}</span>
          ) : ready ? (
            <>
              <span className="pill ok">WASM Ready</span>
              <span className="pill">{schemeCount} schemes</span>
            </>
          ) : (
            <span className="pill">Initializing WASM…</span>
          )}
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="Playground sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            className={`tab-btn ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {initError ? (
        <div className="banner fail" role="alert">
          Failed to initialize <code>@zekko/pq-sdk</code> WASM module: {initError}
        </div>
      ) : !ready && tab !== 'exposure' ? (
        <div className="panel">Loading WebAssembly cryptographic engine…</div>
      ) : (
        <>
          <div id="panel-signer" role="tabpanel" aria-labelledby="tab-signer" hidden={tab !== 'signer'}>
            {ready && <HybridSignerTab />}
          </div>
          <div id="panel-bench" role="tabpanel" aria-labelledby="tab-bench" hidden={tab !== 'bench'}>
            {ready && <BenchmarkTab />}
          </div>
          <div id="panel-exposure" role="tabpanel" aria-labelledby="tab-exposure" hidden={tab !== 'exposure'}>
            <ExposureTab />
          </div>
        </>
      )}

      <footer className="footer">
        <div className="footer-group">
          <span className="footer-item">Zero backend</span>
          <span className="footer-item">Zero external API calls</span>
          <span className="footer-item">All keys stay in browser memory</span>
        </div>
        <div className="footer-group">
          <span className="footer-item">@zekko/pq-sdk</span>
          <span className="footer-item">fips204 0.5.1</span>
          <span className="footer-item">k256 0.14.0</span>
          <span className="footer-item">ed25519-dalek 2</span>
        </div>
      </footer>
    </div>
  );
}
