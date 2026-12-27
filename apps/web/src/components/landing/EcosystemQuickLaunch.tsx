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
  group: string;
  title: string;
  description: string;
  cta: string;
  notice?: string;
  icon: React.ReactNode;
}

const TESTNET_NOTICE =
  'Public reference testnet · test assets have no monetary value · service may reset · independent audit pending';

const LAUNCH_CARDS: readonly LaunchCard[] = [
  {
    href: '/docs/cbom-scanner',
    group: 'Local / No wallet',
    title: 'Zekko Scan Quickstart',
    description:
      'Run offline cryptography inventory and emit CycloneDX 1.6 CBOM and SARIF 2.1.0 artifacts for review.',
    cta: 'Run the scanner',
    icon: <BookOpen className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    href: '/playground',
    group: 'Local / No wallet',
    title: 'Browser Verification Lab',
    description:
      'Test local WASM hybrid signature verification and tamper rejection with zero wallet or RPC connection.',
    cta: 'Try browser verification',
    icon: <Cpu className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    href: '/wallet',
    group: 'Testnet demo',
    title: 'Zekko Wallet (this browser)',
    description:
      'Create a local wallet encrypted with your wallet password and backed up by 24 recovery words for testing signatures on zekko-testnet-2. Do not use seeds holding real assets.',
    cta: 'Open Zekko Wallet',
    notice: TESTNET_NOTICE,
    icon: <KeyRound className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    href: '/faucet',
    group: 'Testnet demo',
    title: 'Testnet Faucet',
    description:
      'Request rate-limited 1,000,000 ZKO and 5,000 USDC test assets to exercise envelope submission and polling.',
    cta: 'Open Faucet',
    notice: TESTNET_NOTICE,
    icon: <Droplets className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
  {
    href: '/swap',
    group: 'Testnet demo',
    title: 'AMM Swap Sandbox',
    description:
      'Exercise locally signed swap intents against constant-product test pools using live RPC quotes.',
    cta: 'Open Swap Sandbox',
    notice: TESTNET_NOTICE,
    icon: (
      <ArrowLeftRight
        className="h-4 w-4 text-brand-primary"
        aria-hidden="true"
      />
    ),
  },
  {
    href: '/explorer',
    group: 'Testnet demo',
    title: 'Reference Block Explorer',
    description:
      'Inspect testnet blocks and transactions and re-verify individual signature envelopes in browser WASM.',
    cta: 'Open Explorer',
    notice: TESTNET_NOTICE,
    icon: <Search className="h-4 w-4 text-brand-primary" aria-hidden="true" />,
  },
];

export function EcosystemQuickLaunch(): React.ReactElement {
  return (
    <section
      id="testnet"
      className="border-b border-hairline bg-void py-16 sm:py-20"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
              Developer tools &amp; optional reference testnet
            </h2>
            <p className="mt-2 max-w-2xl text-base text-ink-secondary">
              Docs and browser verification require no wallet or RPC. Live demo
              routes connect to the optional{' '}
              <code className="text-ink-primary">zekko-testnet-2</code>{' '}
              reference node.
            </p>
          </div>
          <Link
            href="/status"
            prefetch={false}
            className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-brand-primary hover:underline"
          >
            <span>Testnet status</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-5 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-4 py-2.5 text-xs leading-relaxed text-ink-primary">
          <p>{TESTNET_NOTICE}</p>
          <p className="mt-1">
            Single-node reference testnet operated by Zekko for evaluation only (centralized block sealer; no external validator set or decentralized consensus).{' '}
            <Link
              href="/docs/what-zekko-is"
              prefetch={false}
              className="font-mono font-semibold text-brand-primary underline decoration-brand-primary/40 underline-offset-2 hover:decoration-brand-primary"
            >
              What Zekko Is (and Is Not)
            </Link>
            {' · '}
            <Link
              href="/docs/if-zekko-disappears"
              prefetch={false}
              className="font-mono font-semibold text-brand-primary underline decoration-brand-primary/40 underline-offset-2 hover:decoration-brand-primary"
            >
              If zekko.network Goes Away
            </Link>
          </p>
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {LAUNCH_CARDS.map((card) => (
            <Link
              key={card.href}
              href={card.href}
              prefetch={false}
              className="group flex flex-col justify-between rounded-md border border-hairline bg-surface p-5 transition-colors duration-150 hover:border-brand-primary/60"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-ink-secondary">
                    {card.group}
                  </span>
                  {card.icon}
                </div>
                <h3 className="mt-3 font-display text-lg font-semibold text-ink-primary group-hover:text-brand-primary">
                  {card.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                  {card.description}
                </p>
                {card.notice ? (
                  <p className="mt-3 border-t border-hairline pt-2.5 text-[11px] leading-relaxed text-ink-secondary">
                    {card.notice}
                  </p>
                ) : null}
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
