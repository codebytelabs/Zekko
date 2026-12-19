// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  KeyRound,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { initPqSdk } from '@zekko/pq-sdk';
import { HybridSignerLab } from './HybridSignerLab';
import { WasmBenchmarkLab } from './WasmBenchmarkLab';
import { ExposureLab } from './ExposureLab';

type TabId = 'signer' | 'benchmark' | 'exposure';

interface TabDefinition {
  id: TabId;
  label: string;
  shortLabel: string;
  description: string;
  icon: 'signer' | 'benchmark' | 'exposure';
}

const TABS: TabDefinition[] = [
  {
    id: 'signer',
    label: 'Hybrid Signer & Attack Lab',
    shortLabel: 'Signer Lab',
    description: '6 PQ/hybrid schemes, bit-flip, downgrade & swap attacks',
    icon: 'signer',
  },
  {
    id: 'benchmark',
    label: 'WASM Benchmark',
    shortLabel: 'Benchmark',
    description: '7-scheme sequential latency measurement (25x each)',
    icon: 'benchmark',
  },
  {
    id: 'exposure',
    label: 'Quantum Exposure Check',
    shortLabel: 'Exposure',
    description: 'Client-side BTC, ETH, Solana, Cosmos & Zekko analysis',
    icon: 'exposure',
  },
];

function renderTabIcon(kind: TabDefinition['icon']): React.ReactElement {
  switch (kind) {
    case 'signer':
      return <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'benchmark':
      return <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'exposure':
      return <ScanSearch className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
}

export function PlaygroundShell(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<TabId>('signer');
  const [sdkStatus, setSdkStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading'
  );
  const [sdkError, setSdkError] = useState<string | null>(null);
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    signer: null,
    benchmark: null,
    exposure: null,
  });

  const bootstrapSdk = useCallback(async (): Promise<void> => {
    setSdkStatus('loading');
    setSdkError(null);
    try {
      await initPqSdk();
      setSdkStatus('ready');
    } catch (err) {
      setSdkStatus('error');
      setSdkError(
        err instanceof Error
          ? err.message
          : 'Failed to initialize @zekko/pq-sdk WebAssembly module.'
      );
    }
  }, []);

  useEffect(() => {
    void bootstrapSdk();
  }, [bootstrapSdk]);

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ): void => {
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const target = TABS[nextIndex];
    if (target) {
      setActiveTab(target.id);
      tabRefs.current[target.id]?.focus();
    }
  };

  const sdkReady = sdkStatus === 'ready';

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-12">
      <header className="border-b border-hairline pb-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-2.5 py-1 font-mono text-xs text-ink-secondary">
              <Cpu className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
              <span>ZEKKO_ENV_V1 Cryptographic Lab</span>
            </div>
            <h1 className="mt-4 font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
              Post-Quantum Playground &amp; Attack Lab
            </h1>
            <p className="mt-3 text-base leading-relaxed text-ink-secondary">
              Sign dual-curve hybrid envelopes, simulate bit-flip, downgrade,
              and cross-leg key-swap attacks, benchmark NIST FIPS 204 ML-DSA in
              WebAssembly, and check multi-chain address exposure. Keys never
              leave this browser tab.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {sdkStatus === 'ready' && (
              <span
                role="status"
                className="inline-flex items-center gap-2 rounded-sm border border-semantic-ok/40 bg-semantic-ok-subtle px-3 py-1.5 font-mono text-xs font-medium text-semantic-ok"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>WASM Engine Ready</span>
              </span>
            )}
            {sdkStatus === 'loading' && (
              <span
                role="status"
                className="inline-flex items-center gap-2 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-3 py-1.5 font-mono text-xs font-medium text-brand-signal"
              >
                <RefreshCw
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
                <span>Initializing WASM...</span>
              </span>
            )}
            {sdkStatus === 'error' && (
              <button
                type="button"
                onClick={() => void bootstrapSdk()}
                className="inline-flex items-center gap-2 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle px-3 py-1.5 font-mono text-xs font-medium text-semantic-danger hover:border-semantic-danger"
              >
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry WASM Init</span>
              </button>
            )}
          </div>
        </div>

        {sdkStatus === 'error' && sdkError && (
          <div
            role="alert"
            className="mt-4 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3.5 text-sm text-semantic-danger"
          >
            Unable to initialize browser WebAssembly module: {sdkError}
          </div>
        )}
      </header>

      {/* ARIA Tablist */}
      <div
        role="tablist"
        aria-label="Post-Quantum Playground Labs"
        className="mt-6 grid gap-2 sm:grid-cols-3"
      >
        {TABS.map((tab, index) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`panel-${tab.id}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={`flex flex-col items-start gap-1 rounded-md border px-4 py-3 text-left transition-colors ${
                isSelected
                  ? 'border-brand-primary bg-surface text-ink-primary'
                  : 'border-hairline bg-void text-ink-secondary hover:border-border-strong hover:bg-surface hover:text-ink-primary'
              }`}
            >
              <span className="inline-flex items-center gap-2 font-display text-sm font-semibold">
                <span
                  className={
                    isSelected ? 'text-brand-primary' : 'text-ink-secondary'
                  }
                >
                  {renderTabIcon(tab.icon)}
                </span>
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="sm:hidden">{tab.shortLabel}</span>
              </span>
              <span className="text-xs leading-snug text-ink-secondary">
                {tab.description}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tab Panels kept mounted via hidden attribute for full state preservation */}
      <div className="mt-6">
        <div
          id="panel-signer"
          role="tabpanel"
          aria-labelledby="tab-signer"
          hidden={activeTab !== 'signer'}
        >
          <HybridSignerLab sdkReady={sdkReady} />
        </div>

        <div
          id="panel-benchmark"
          role="tabpanel"
          aria-labelledby="tab-benchmark"
          hidden={activeTab !== 'benchmark'}
        >
          <WasmBenchmarkLab sdkReady={sdkReady} />
        </div>

        <div
          id="panel-exposure"
          role="tabpanel"
          aria-labelledby="tab-exposure"
          hidden={activeTab !== 'exposure'}
        >
          <ExposureLab />
        </div>
      </div>
    </div>
  );
}
