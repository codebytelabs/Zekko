// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import {
  AlertTriangle,
  Binary,
  FileCheck2,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';

interface GuaranteeItem {
  title: string;
  spec: string;
  detail: string;
  icon: React.ReactNode;
}

const GUARANTEES: readonly GuaranteeItem[] = [
  {
    title: 'Memory-Safe Pure Rust',
    spec: '#![deny(unsafe_code)]',
    detail:
      'Zero C-FFI wrappers and zero unsafe blocks across zekko-types, zekko-crypto, zekko-ledger, zekko-scan, zekko-wasm, and zekko-testnet-node.',
    icon: (
      <ShieldCheck className="h-4 w-4 text-brand-primary" aria-hidden="true" />
    ),
  },
  {
    title: 'Kani-Verified Ledger Arithmetic',
    spec: 'zekko-ledger + redb',
    detail:
      'Supply conservation (21T ZKO cap), UTXO transition checks, and Sparse Merkle Tree roots verified with checked arithmetic.',
    icon: (
      <FileCheck2 className="h-4 w-4 text-brand-primary" aria-hidden="true" />
    ),
  },
  {
    title: 'NIST FIPS 204 Pure-Rust Crypto',
    spec: 'fips204 = "0.5.1"',
    detail:
      'Standardized ML-DSA-44, ML-DSA-65, and ML-DSA-87 paired with Ed25519 (ed25519-dalek) and secp256k1 (k256) in domain-separated envelopes.',
    icon: <Binary className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    title: 'Client-Only Private Keys',
    spec: 'PBKDF2-600k + AES-256-GCM',
    detail:
      'Private keys are generated and encrypted inside your browser or MV3 extension and never transmitted to testnet RPC endpoints.',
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
            Engineering guarantees and transparent audit status
          </h2>
          <p className="mt-3 text-base text-ink-secondary">
            Built for verifiable cryptographic custody without unsubstantiated
            security theater.
          </p>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {GUARANTEES.map((item) => (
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

        <div className="mt-6 flex items-start gap-3 rounded-md border border-brand-signal/40 bg-brand-signal-subtle p-4 text-sm text-ink-primary">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal"
            aria-hidden="true"
          />
          <div>
            <span className="font-semibold">Audit Disclosure:</span>{' '}
            <span className="text-ink-secondary">
              zekko-testnet-1 is a public post-quantum reference testnet for
              testing and integration. Independent 3rd-party cryptographic audit
              is pending prior to mainnet launch.
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
