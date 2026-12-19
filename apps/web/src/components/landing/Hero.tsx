// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import Link from 'next/link';
import { ArrowUpRight, Lock } from 'lucide-react';
import { DualCurveDemoWidget } from './DualCurveDemoWidget';

export function Hero(): React.ReactElement {
  return (
    <section className="zekko-architectural-grid border-b border-hairline bg-void">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:items-start lg:py-20">
        <div className="lg:col-span-6">
          <div className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-3 py-1 font-mono text-xs text-ink-secondary">
            <Lock className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
            <span>NIST FIPS 204 ML-DSA-65</span>
            <span aria-hidden="true">/</span>
            <span>zekko-testnet-1</span>
          </div>

          <h1 className="mt-5 font-display text-4xl font-bold tracking-tight text-ink-primary sm:text-5xl">
            Post-quantum custody and a live hybrid testnet built for today&apos;s keys.
          </h1>

          <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-secondary sm:text-lg">
            Bitcoin, Ethereum, and Solana wallets rely on classical elliptic
            curves that a fault-tolerant quantum computer can break from exposed
            public keys. Zekko dual-signs every transaction with both classical
            curves and NIST FIPS 204 ML-DSA-65 lattices so funds stay protected
            before and after quantum hardware arrives.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/wallet"
              prefetch={false}
              className="inline-flex items-center gap-2 rounded-sm bg-brand-primary px-5 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
            >
              <span>Launch PQ Testnet</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>

            <Link
              href="/playground"
              prefetch={false}
              className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-5 py-3 font-mono text-sm font-semibold text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
            >
              <span>Try Live Attack Demo</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <dl className="mt-10 grid grid-cols-3 gap-4 border-t border-hairline pt-6">
            <div>
              <dt className="text-xs text-ink-secondary">Hybrid Standard</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-ink-primary">
                ZEKKO_ENV_V1
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-secondary">WASM Payload</dt>
              <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink-primary">
                246 KiB gz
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
