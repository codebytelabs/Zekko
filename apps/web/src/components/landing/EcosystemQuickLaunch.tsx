// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import Link from 'next/link';
import {
  ArrowLeftRight,
  ArrowUpRight,
  BookOpen,
  Cpu,
  Droplets,
  KeyRound,
  Search,
} from 'lucide-react';

interface LaunchCard {
  href: string;
  step: string;
  title: string;
  description: string;
  cta: string;
  icon: React.ReactNode;
}

const LAUNCH_CARDS: readonly LaunchCard[] = [
  {
    href: '/wallet',
    step: '01',
    title: 'Web Wallet & Vault',
    description:
      'Create an AES-256-GCM hybrid wallet in browser WASM or pair the Chrome MV3 extension via window.zekko.',
    cta: 'Open Web Wallet',
    icon: <KeyRound className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    href: '/faucet',
    step: '02',
    title: 'Testnet Faucet',
    description:
      'Request 100 tZKO and 500 tUSDC directly to your zk1 address from the rate-limited faucet dispenser.',
    cta: 'Claim Testnet Coins',
    icon: <Droplets className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    href: '/swap',
    step: '03',
    title: 'AMM Swap Sandbox',
    description:
      'Trade tZKO, tUSDC, and tWBTC against on-chain constant-product liquidity pools with hybrid-signed SwapIntents.',
    cta: 'Open Swap DEX',
    icon: (
      <ArrowLeftRight
        className="h-4 w-4 text-brand-primary"
        aria-hidden="true"
      />
    ),
  },
  {
    href: '/explorer',
    step: '04',
    title: 'Live Block Explorer',
    description:
      'Stream finalized blocks over WebSocket and re-verify any transaction HybridEnvelope locally in browser WASM.',
    cta: 'Inspect Blocks',
    icon: <Search className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    href: '/playground',
    step: '05',
    title: 'PQ Attack & Benchmark Lab',
    description:
      'Run live tamper and key-swap attacks across 6 cryptographic schemes and benchmark browser WASM timings.',
    cta: 'Launch Attack Lab',
    icon: <Cpu className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    href: '/docs',
    step: '06',
    title: 'Protocol & SDK Docs',
    description:
      'Read the ZEKKO_ENV_V1 wire spec, JSON-RPC 2.0 reference, Rust zekko-crypto guide, and CBOM/SARIF CI setup.',
    cta: 'Read Docs',
    icon: <BookOpen className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
];

export function EcosystemQuickLaunch(): React.ReactElement {
  return (
    <section className="border-b border-hairline bg-surface py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
              Use the live PQ testnet
            </h2>
            <p className="mt-2 max-w-2xl text-base text-ink-secondary">
              Every route runs against the same zekko-testnet-1 node and local
              WebAssembly verification stack.
            </p>
          </div>
          <Link
            href="/status"
            prefetch={false}
            className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-brand-primary hover:underline"
          >
            <span>View Network Status</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {LAUNCH_CARDS.map((card) => (
            <Link
              key={card.href}
              href={card.href}
              prefetch={false}
              className="group flex flex-col justify-between rounded-md border border-hairline bg-void p-5 transition-colors duration-150 hover:border-brand-primary/60"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs tabular-nums text-ink-secondary">
                    Step {card.step}
                  </span>
                  {card.icon}
                </div>
                <h3 className="mt-3 font-display text-lg font-semibold text-ink-primary group-hover:text-brand-primary">
                  {card.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                  {card.description}
                </p>
              </div>
              <div className="mt-5 inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-brand-primary">
                <span>{card.cta}</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
