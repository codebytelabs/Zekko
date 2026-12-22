// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, CheckCircle2, FileJson, Terminal } from 'lucide-react';

export function PlainEnglishExplainer(): React.ReactElement {
  return (
    <section className="border-b border-hairline bg-void py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <h2 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
              How the offline scanner workflow works
            </h2>
            <p className="mt-3 text-base leading-relaxed text-ink-secondary">
              Inventory recognized classical and post-quantum signals in local
              repositories before changing signing code. No findings is not a
              clean bill of health, and the score is a heuristic rather than a
              readiness certification.
            </p>
          </div>
          <Link
            href="/docs/cbom-scanner"
            prefetch={false}
            className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-semibold text-brand-primary hover:underline"
          >
            <span>Scanner docs &amp; CI workflow</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-2">
          <article className="rounded-md border border-hairline bg-surface p-6">
            <div className="flex items-center justify-between gap-2 border-b border-hairline pb-4">
              <div className="flex items-center gap-2.5">
                <Terminal
                  className="h-5 w-5 text-brand-primary"
                  aria-hidden="true"
                />
                <h3 className="font-display text-xl font-semibold text-ink-primary">
                  1. Run Locally or in CI
                </h3>
              </div>
              <span className="rounded-xs border border-hairline bg-void px-2 py-0.5 font-mono text-xs text-ink-secondary">
                Exit 0 / 1 / 2
              </span>
            </div>

            <div className="mt-5 rounded-sm border border-hairline bg-void p-4 font-mono text-xs">
              <pre className="overflow-x-auto leading-relaxed text-ink-primary">
                <code>{`# Inspect a repository with zero network access
cargo run --locked -p zekko-scan -- repo ./fixture \\
  --format cbom --out cbom.json

cargo run --locked -p zekko-scan -- repo ./fixture \\
  --format sarif --out sarif.json`}</code>
              </pre>
            </div>

            <ul className="mt-5 space-y-2.5 text-sm text-ink-secondary">
              <li className="flex items-start gap-2">
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-semantic-ok"
                  aria-hidden="true"
                />
                <span>
                  Offline execution: zero telemetry, zero SaaS uploads, and zero
                  source transmission.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal"
                  aria-hidden="true"
                />
                <span>
                  Not yet published on crates.io; install today via prebuilt
                  binaries or verified Git tag{' '}
                  <code className="text-ink-primary">v0.1.1-scanner</code> (
                  <code className="text-ink-primary">352b3f72</code>, Rust
                  1.85+).
                </span>
              </li>
            </ul>
          </article>

          <article className="rounded-md border border-brand-primary/40 bg-surface p-6">
            <div className="flex items-center justify-between gap-2 border-b border-hairline pb-4">
              <div className="flex items-center gap-2.5">
                <FileJson
                  className="h-5 w-5 text-brand-primary"
                  aria-hidden="true"
                />
                <h3 className="font-display text-xl font-semibold text-ink-primary">
                  2. Review Expected Artifacts
                </h3>
              </div>
              <span className="rounded-xs border border-brand-primary/40 bg-brand-primary-subtle px-2 py-0.5 font-mono text-xs text-brand-primary">
                Review-Ready
              </span>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-sm border border-hairline bg-void p-4 font-mono text-xs">
                <div className="font-semibold text-brand-primary">cbom.json</div>
                <div className="mt-1 text-ink-secondary">
                  CycloneDX 1.6 format JSON
                </div>
                <p className="mt-2 font-sans text-xs leading-relaxed text-ink-secondary">
                  Lists detected cryptographic assets, rule IDs, and
                  source-relative references for inventory review.
                </p>
              </div>
              <div className="rounded-sm border border-hairline bg-void p-4 font-mono text-xs">
                <div className="font-semibold text-brand-primary">sarif.json</div>
                <div className="mt-1 text-ink-secondary">
                  SARIF 2.1.0 format JSON
                </div>
                <p className="mt-2 font-sans text-xs leading-relaxed text-ink-secondary">
                  Produces repo-relative locations suitable for CI artifacts and
                  opt-in code scanning review.
                </p>
              </div>
            </div>

            <ul className="mt-5 space-y-2.5 text-sm text-ink-secondary">
              <li className="flex items-start gap-2">
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-semantic-ok"
                  aria-hidden="true"
                />
                <span>
                  Deterministic exit codes: <code className="text-ink-primary">0</code> pass,{' '}
                  <code className="text-ink-primary">2</code> policy gate failure after writing output,{' '}
                  <code className="text-ink-primary">1</code> runtime/IO error.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal"
                  aria-hidden="true"
                />
                <span>
                  Owned-source inventory only in this preview; review report
                  paths before sharing artifacts externally.
                </span>
              </li>
            </ul>
          </article>
        </div>
      </div>
    </section>
  );
}
