// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Binary,
  FileCheck2,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';

interface EngineeringControlItem {
  title: string;
  spec: string;
  detail: string;
  icon: React.ReactNode;
}

const GITHUB_SECURITY_URL =
  'https://github.com/codebytelabs/Zekko/blob/main/SECURITY.md';

const ENGINEERING_CONTROLS: readonly EngineeringControlItem[] = [
  {
    title: 'Memory-Safe Pure Rust',
    spec: '#![deny(unsafe_code)]',
    detail:
      'Zero C-FFI wrappers and zero unsafe blocks enforced across zekko-types, zekko-crypto, zekko-ledger, zekko-scan, zekko-wasm, and zekko-testnet-node.',
    icon: (
      <ShieldCheck className="h-4 w-4 text-brand-primary" aria-hidden="true" />
    ),
  },
  {
    title: 'Bounded Ledger Arithmetic',
    spec: 'zekko-ledger + Kani',
    detail:
      'Kani bounded model checking verifies checked arithmetic for the supply-cap helper (not a full protocol or consensus audit).',
    icon: (
      <FileCheck2 className="h-4 w-4 text-brand-primary" aria-hidden="true" />
    ),
  },
  {
    title: 'Standardized ML-DSA Parameter Sets',
    spec: 'fips204 = "0.5.2"',
    detail:
      'ML-DSA is standardized in NIST FIPS 204; Zekko is not represented as a FIPS-validated module. Paired with Ed25519 and secp256k1 in domain-separated envelopes.',
    icon: <Binary className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    title: 'Zekko Wallet (this browser)',
    spec: 'PBKDF2-600k + AES-256-GCM',
    detail:
      'Keys are generated locally, encrypted with your wallet password on this device only, and backed up with 24 recovery words (never sent to testnet RPC endpoints). Do not use seeds holding real assets.',
    icon: (
      <KeyRound className="h-4 w-4 text-brand-primary" aria-hidden="true" />
    ),
  },
];

export function SecurityGuarantees(): React.ReactElement {
  return (
    <section className="border-b border-hairline bg-void py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
            Engineering controls &amp; audit status
          </h2>
          <p className="mt-3 text-base text-ink-secondary">
            Evidence-linked engineering checks only, with no compliance certification
            or audit sign-off claimed. No privacy features, not EVM-compatible, and
            single-operator consensus today.
          </p>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ENGINEERING_CONTROLS.map((item) => (
            <article
              key={item.title}
              className="rounded-md border border-hairline bg-surface p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-brand-primary">
                  {item.spec}
                </span>
                {item.icon}
              </div>
              <h3 className="mt-3 font-display text-base font-semibold text-ink-primary">
                {item.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                {item.detail}
              </p>
            </article>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-3 rounded-md border border-brand-signal/40 bg-brand-signal-subtle p-4 text-sm text-ink-primary sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal"
              aria-hidden="true"
            />
            <div>
              <span className="font-semibold">Audit pending:</span>{' '}
              <span className="text-ink-secondary">
                Public reference testnet · test assets have no monetary value ·
                service may reset · independent audit pending. ML-DSA is
                standardized in NIST FIPS 204; Zekko is not represented as a
                FIPS-validated module.
              </span>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-3 font-mono text-xs">
            <Link
              href="/docs/what-zekko-is"
              prefetch={false}
              className="inline-flex items-center gap-1 font-semibold text-brand-primary hover:underline"
            >
              <span>What Zekko Is</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link
              href="/docs/if-zekko-disappears"
              prefetch={false}
              className="inline-flex items-center gap-1 font-semibold text-brand-primary hover:underline"
            >
              <span>If zekko.network Goes Away</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <a
              href={GITHUB_SECURITY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-brand-primary hover:underline"
            >
              <span>SECURITY.md</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            <Link
              href="/docs/security-and-audit"
              prefetch={false}
              className="inline-flex items-center gap-1 font-semibold text-brand-primary hover:underline"
            >
              <span>Security &amp; Audit</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
