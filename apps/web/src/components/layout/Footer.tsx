// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React from 'react';
import Link from 'next/link';

export function Footer(): React.ReactElement {
  return (
    <footer className="border-t border-hairline bg-surface">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
        <div className="grid gap-10 md:grid-cols-4">
          <div className="md:col-span-2">
            <Link
              href="/"
              aria-label="Zekko home"
              className="inline-flex items-center"
            >
              <img
                src="/zekko-lockup-dark.svg"
                alt="Zekko"
                width={144}
                height={32}
                loading="eager"
                decoding="sync"
                className="zekko-logo-dark h-8 w-auto"
              />
              <img
                src="/zekko-lockup-light.svg"
                alt="Zekko"
                width={144}
                height={32}
                loading="eager"
                decoding="sync"
                className="zekko-logo-light h-8 w-auto"
              />
            </Link>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-ink-secondary">
              Offline cryptography inventory CLI (CycloneDX 1.6 CBOM &amp; SARIF
              2.1.0), browser WASM hybrid signature verification, and an
              optional reference testnet. ML-DSA is standardized in NIST FIPS
              204; Zekko is not represented as a FIPS-validated module.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-ink-secondary">
                zekko-scan
              </span>
              <span className="rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-ink-secondary">
                zekko-crypto
              </span>
              <span className="rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-ink-secondary">
                @zekko/pq-sdk
              </span>
              <span className="rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-ink-secondary">
                @zekko/provider
              </span>
            </div>
          </div>

          <div>
            <h2 className="font-display text-sm font-semibold text-ink-primary">
              Scanner &amp; Testnet
            </h2>
            <ul className="mt-3 space-y-2 text-sm text-ink-secondary">
              <li>
                <Link href="/docs/cbom-scanner" prefetch={false} className="hover:text-brand-primary">
                  Zekko Scan Quickstart
                </Link>
              </li>
              <li>
                <Link href="/playground" prefetch={false} className="hover:text-brand-primary">
                  Browser Verification Lab
                </Link>
              </li>
              <li>
                <Link href="/wallet" prefetch={false} className="hover:text-brand-primary">
                  Web Wallet (testnet)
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
                  Testnet status
                </Link>
              </li>
              <li>
                <Link href="/docs/tokenomics" prefetch={false} className="hover:text-brand-primary">
                  Testnet issuance (not a token plan)
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-3 border-t border-hairline pt-6 text-xs text-ink-secondary sm:flex-row sm:items-center sm:justify-between">
          <p>
            Public reference testnet · test assets have no monetary value ·
            service may reset · independent audit pending.{' '}
            <a
              href="https://github.com/codebytelabs/Zekko/blob/main/SECURITY.md"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-brand-primary"
            >
              SECURITY.md
            </a>
          </p>
          <p className="font-mono">MIT OR Apache-2.0</p>
        </div>
      </div>
    </footer>
  );
}
