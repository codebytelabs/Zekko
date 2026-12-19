// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React from 'react';
import Link from 'next/link';
import { useAppShell } from './AppProviders';

export function Footer(): React.ReactElement {
  const { theme } = useAppShell();
  const lockupSrc =
    theme === 'light' ? '/zekko-lockup-light.svg' : '/zekko-lockup-dark.svg';

  return (
    <footer className="border-t border-hairline bg-surface">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
        <div className="grid gap-10 md:grid-cols-4">
          <div className="md:col-span-2">
            <Link href="/" className="inline-flex items-center">
              <img
                src={lockupSrc}
                alt="Zekko"
                width={136}
                height={30}
                className="h-7 w-auto"
              />
            </Link>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-ink-secondary">
              Post-quantum hybrid custody and reference testnet powered by
              pure-Rust NIST FIPS 204 ML-DSA-65, dual-curve Ed25519 and
              secp256k1 envelopes, and client-side WebAssembly verification.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-ink-secondary">
                zekko-crypto
              </span>
              <span className="rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-ink-secondary">
                @zekko/pq-sdk
              </span>
              <span className="rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-ink-secondary">
                @zekko/provider
              </span>
              <span className="rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-ink-secondary">
                zekko-scan
              </span>
            </div>
          </div>

          <div>
            <h2 className="font-display text-sm font-semibold text-ink-primary">
              Testnet Ecosystem
            </h2>
            <ul className="mt-3 space-y-2 text-sm text-ink-secondary">
              <li>
                <Link href="/wallet" prefetch={false} className="hover:text-brand-primary">
                  Web Wallet
                </Link>
              </li>
              <li>
                <Link href="/faucet" prefetch={false} className="hover:text-brand-primary">
                  Testnet Faucet
                </Link>
              </li>
              <li>
                <Link href="/swap" prefetch={false} className="hover:text-brand-primary">
                  AMM Swap Sandbox
                </Link>
              </li>
              <li>
                <Link href="/explorer" prefetch={false} className="hover:text-brand-primary">
                  Block Explorer
                </Link>
              </li>
              <li>
                <Link href="/playground" prefetch={false} className="hover:text-brand-primary">
                  PQ Attack Lab
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="font-display text-sm font-semibold text-ink-primary">
              Developers &amp; Network
            </h2>
            <ul className="mt-3 space-y-2 text-sm text-ink-secondary">
              <li>
                <Link href="/docs" prefetch={false} className="hover:text-brand-primary">
                  Technical Documentation
                </Link>
              </li>
              <li>
                <Link href="/contribute" prefetch={false} className="hover:text-brand-primary">
                  Contribute &amp; Crates
                </Link>
              </li>
              <li>
                <Link href="/status" prefetch={false} className="hover:text-brand-primary">
                  Network Status &amp; Supply
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-3 border-t border-hairline pt-6 text-xs text-ink-secondary sm:flex-row sm:items-center sm:justify-between">
          <p>
            Public reference testnet (zekko-testnet-1). Independent 3rd-party
            cryptographic audit pending prior to mainnet.
          </p>
          <p className="font-mono">MIT OR Apache-2.0</p>
        </div>
      </div>
    </footer>
  );
}
