// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import Link from 'next/link';
import { ArrowUpRight, Cpu, ShieldCheck, Zap } from 'lucide-react';
import { DualCurveDemoWidget } from './DualCurveDemoWidget';
import { HeroInstallBox } from './HeroInstallBox';

const HERO_PILLARS = [
  {
    icon: ShieldCheck,
    title: 'Dual-curve conjunction (AND) custody',
    detail:
      'Every envelope requires both classical (Ed25519 / secp256k1) and NIST FIPS 204 ML-DSA-65 signatures: breaking one leg never breaks custody.',
  },
  {
    icon: Zap,
    title: 'Measured sub-millisecond signature verification',
    detail:
      '114.63 µs native verification (~8,702 envelopes/sec on one M3 Pro core) and 162.00 µs inside a 246.36 KiB gzipped browser WASM runtime (signature verification only, not network TPS).',
  },
  {
    icon: Cpu,
    title: 'Full PQ migration stack, live today',
    detail:
      'Scan repos offline for vulnerable crypto (CBOM + SARIF), verify proofs in-browser, and exercise signed transfers & swaps on zekko-testnet-2.',
  },
] as const;

export function Hero(): React.ReactElement {
  return (
    <section className="zekko-architectural-grid border-b border-hairline bg-void">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:py-12">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
          <div className="min-w-0 lg:col-span-6">
            <div className="inline-flex flex-wrap items-center gap-2 rounded-sm border border-brand-primary/35 bg-brand-primary-subtle px-3 py-1 font-mono text-xs text-brand-primary">
              <span className="font-semibold">POST-QUANTUM INFRASTRUCTURE</span>
              <span aria-hidden="true" className="text-ink-secondary">
                ·
              </span>
              <span className="text-ink-primary">v0.1.2-scanner</span>
              <span aria-hidden="true" className="text-ink-secondary">
                ·
              </span>
              <span className="text-ink-secondary">Audit pending</span>
            </div>

            <h1 className="mt-5 font-display text-4xl font-bold tracking-tight text-ink-primary sm:text-5xl lg:text-[3.35rem] lg:leading-[1.06]">
              Post-quantum security for the{' '}
              <span className="text-brand-primary">chains and codebases</span>{' '}
              live today.
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-secondary sm:text-lg">
              Classical keys (<code className="text-ink-primary">Ed25519</code>,{' '}
              <code className="text-ink-primary">secp256k1</code>,{' '}
              <code className="text-ink-primary">ECDSA</code>) anchor crypto and
              production software today. Zekko gives teams an offline exposure
              scanner, pure-Rust{' '}
              <strong className="font-semibold text-ink-primary">
                ML-DSA-65 hybrid signatures
              </strong>{' '}
              (~8,702 signature verifications/sec/core, not network TPS), and a live WASM &amp; testnet
              sandbox to migrate before quantum breaks assumptions.
            </p>

            <ul className="mt-6 space-y-3">
              {HERO_PILLARS.map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <li key={pillar.title} className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-hairline bg-surface">
                      <Icon
                        className="h-3.5 w-3.5 text-brand-primary"
                        aria-hidden="true"
                      />
                    </span>
                    <div className="text-sm leading-relaxed">
                      <strong className="font-semibold text-ink-primary">
                        {pillar.title}:
                      </strong>{' '}
                      <span className="text-ink-secondary">{pillar.detail}</span>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="mt-7 flex flex-wrap items-center gap-2.5">
              <Link
                href="/docs/cbom-scanner"
                prefetch={false}
                className="inline-flex items-center gap-1.5 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
              >
                <span>Run the scanner</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Link>

              <Link
                href="/playground"
                prefetch={false}
                className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-4 py-2.5 font-mono text-sm font-semibold text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
              >
                <span>Browser verify</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Link>

              <Link
                href="/#testnet"
                prefetch={false}
                className="inline-flex items-center gap-1 px-2 py-2 font-mono text-xs font-medium text-ink-secondary underline decoration-hairline underline-offset-4 transition-colors hover:text-ink-primary hover:decoration-brand-primary"
              >
                <span>Live testnet</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-6">
            <DualCurveDemoWidget />
          </div>
        </div>

        <dl className="mt-8 grid grid-cols-2 gap-4 rounded-md border border-hairline bg-surface p-5 sm:grid-cols-4">
          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-ink-secondary">
              Hybrid Verify (Native)
            </dt>
            <dd className="mt-1 font-mono text-xl font-bold tabular-nums text-ink-primary">
              114.63 µs
            </dd>
            <p className="mt-0.5 font-mono text-xs text-brand-primary">
              ~8,702 / sec · 1 core
            </p>
          </div>

          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-ink-secondary">
              Browser / Node WASM
            </dt>
            <dd className="mt-1 font-mono text-xl font-bold tabular-nums text-ink-primary">
              162.00 µs
            </dd>
            <p className="mt-0.5 font-mono text-xs text-ink-secondary">
              246.36 KiB gzipped
            </p>
          </div>

          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-ink-secondary">
              Memory Safety
            </dt>
            <dd className="mt-1 font-mono text-xl font-bold tabular-nums text-ink-primary">
              0 unsafe
            </dd>
            <p className="mt-0.5 font-mono text-xs text-ink-secondary">
              #![deny(unsafe_code)]
            </p>
          </div>

          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-ink-secondary">
              What&apos;s Live Now
            </dt>
            <dd className="mt-1 font-mono text-xl font-bold text-ink-primary">
              5 binaries
            </dd>
            <p className="mt-0.5 font-mono text-xs text-ink-secondary">
              CBOM · SARIF · testnet
            </p>
          </div>
        </dl>

        <HeroInstallBox />

        <p className="mt-3 font-mono text-[11px] text-ink-secondary">
          Measured on Apple M3 Pro (11 cores, rustc 1.100.1, Criterion signature verification only, not network TPS). ML-DSA is standardized in NIST FIPS 204; Zekko is not represented as a FIPS-validated module. Independent third-party audit pending.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-ink-secondary">
          <Link
            href="/docs/what-zekko-is"
            prefetch={false}
            className="text-brand-primary underline decoration-brand-primary/40 underline-offset-4 hover:decoration-brand-primary"
          >
            What Zekko Is (and Is Not)
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            href="/docs/if-zekko-disappears"
            prefetch={false}
            className="text-brand-primary underline decoration-brand-primary/40 underline-offset-4 hover:decoration-brand-primary"
          >
            If zekko.network Goes Away
          </Link>
        </div>
      </div>
    </section>
  );
}
