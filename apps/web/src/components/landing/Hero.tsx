// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import Link from 'next/link';
import { ArrowUpRight, FileJson, Terminal } from 'lucide-react';
import { DualCurveDemoWidget } from './DualCurveDemoWidget';

export function Hero(): React.ReactElement {
  return (
    <section className="zekko-architectural-grid border-b border-hairline bg-void">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:items-start lg:py-20">
        <div className="lg:col-span-6">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-sm border border-hairline bg-surface px-3 py-1 font-mono text-xs text-ink-secondary">
            <Terminal
              className="h-3.5 w-3.5 text-brand-primary"
              aria-hidden="true"
            />
            <span>Zekko Scan Developer Preview</span>
            <span aria-hidden="true">/</span>
            <span>Audit pending</span>
          </div>

          <h1 className="mt-5 font-display text-4xl font-bold tracking-tight text-ink-primary sm:text-5xl">
            Inventory cryptography in your codebase.
          </h1>

          <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-secondary sm:text-lg">
            Run Zekko Scan locally or in CI. Export CycloneDX CBOM and SARIF for
            review. No wallet, account, or live RPC is required for scanning or
            browser signature verification.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/docs/cbom-scanner"
              prefetch={false}
              className="inline-flex items-center gap-2 rounded-sm bg-brand-primary px-5 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
            >
              <span>Run the scanner</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>

            <Link
              href="/playground"
              prefetch={false}
              className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-5 py-3 font-mono text-sm font-semibold text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
            >
              <span>Try browser verification</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="mt-8 overflow-hidden rounded-md border border-hairline bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-raised px-4 py-2 font-mono text-xs text-ink-secondary">
              <span className="inline-flex items-center gap-1.5 text-ink-primary">
                <FileJson
                  className="h-3.5 w-3.5 text-brand-primary"
                  aria-hidden="true"
                />
                <span>Install &amp; run offline (v0.1.1-scanner)</span>
              </span>
              <span>Rust 1.85+ · or prebuilt</span>
            </div>
            <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-ink-primary">
              <code>{`# Source install (Rust 1.85+; zero warnings) — or download prebuilt binaries below
cargo install --locked --git https://github.com/codebytelabs/Zekko --tag v0.1.1-scanner zekko-scan
zekko-scan repo ./my-repo --format cbom --out cbom.json
zekko-scan repo ./my-repo --format sarif --out sarif.json`}</code>
            </pre>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-hairline bg-void px-4 py-2.5 font-mono text-xs text-ink-secondary">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>Outputs:</span>
                <span className="text-brand-primary">cbom.json</span>
                <span>(CycloneDX 1.6)</span>
                <span className="text-brand-primary">sarif.json</span>
                <span>(SARIF 2.1.0)</span>
              </div>
              <a
                href="https://github.com/codebytelabs/Zekko/releases/tag/v0.1.1-scanner"
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand-primary underline decoration-brand-primary/40 underline-offset-2 hover:decoration-brand-primary"
              >
                Prebuilt binaries (no Rust) →
              </a>
            </div>
          </div>

          <dl className="mt-8 grid grid-cols-3 gap-4 border-t border-hairline pt-6">
            <div>
              <dt className="text-xs text-ink-secondary">Artifacts</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-ink-primary">
                CBOM + SARIF
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-secondary">WASM Payload</dt>
              <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink-primary">
                246.36 KiB gz
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-secondary">Unsafe Rust</dt>
              <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink-primary">
                0 blocks
              </dd>
            </div>
          </dl>
        </div>

        <div className="lg:col-span-6">
          <DualCurveDemoWidget />
        </div>
      </div>
    </section>
  );
}
