// SPDX-License-Identifier: MIT OR Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import type { Metadata } from 'next';
import React from 'react';
import { Hero } from '@/components/landing/Hero';
import { LiveTestnetTicker } from '@/components/landing/LiveTestnetTicker';
import { PlainEnglishExplainer } from '@/components/landing/PlainEnglishExplainer';
import { EcosystemQuickLaunch } from '@/components/landing/EcosystemQuickLaunch';
import { LaunchVideoSection } from '@/components/landing/LaunchVideoSection';
import { ComparisonMatrix } from '@/components/landing/ComparisonMatrix';
import { SecurityGuarantees } from '@/components/landing/SecurityGuarantees';
import { DeveloperCta } from '@/components/landing/DeveloperCta';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildFaqPageSchema,
  buildOrganizationSchema,
  buildSoftwareApplicationSchema,
  type FaqItem,
} from '@/components/seo/JsonLd';

const HOME_TITLE = 'Zekko — Post-Quantum Hybrid Custody & Public Testnet';
const HOME_DESCRIPTION =
  'Pure-Rust dual-curve custody pairing Ed25519/secp256k1 with NIST FIPS 204 ML-DSA-65 on the live zekko-testnet-1 network with browser WASM verification.';

export const metadata: Metadata = {
  title: {
    absolute: HOME_TITLE,
  },
  description: HOME_DESCRIPTION,
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    url: '/',
    images: [
      {
        url: DEFAULT_OG_IMAGE,
        width: 1200,
        height: 630,
        alt: 'Zekko Post-Quantum Hybrid Custody and Live PQ Testnet',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

const HOME_FAQS: readonly FaqItem[] = [
  {
    question: 'What makes classical crypto wallets vulnerable to quantum computers?',
    answer:
      'Bitcoin, Ethereum, and Solana rely on secp256k1 or Ed25519 elliptic-curve signatures. Once an address spends funds and exposes its public key on-chain, a sufficiently large quantum computer running Shor\'s algorithm can derive the private key and forge spends.',
  },
  {
    question: 'How does Zekko\'s dual-curve hybrid envelope protect transactions?',
    answer:
      'Zekko binds a classical signature (Ed25519 or secp256k1, 64 bytes) and a post-quantum lattice signature (NIST FIPS 204 ML-DSA-65, 3,309 bytes) inside a domain-separated ZEKKO_ENV_V1 envelope. Both legs must verify, so security never drops below classical curves today while resisting quantum attacks.',
  },
  {
    question: 'How fast is pure-Rust ML-DSA-65 hybrid signing and verification?',
    answer:
      'On Apple M3 Pro using Criterion benchmarks (rustc 1.100.1, zero C-FFI), HybridEd25519MlDsa65 keygen takes 125.88 µs, signing takes 314.34 µs, and verification takes 114.63 µs natively (~8,701.7 envelopes/sec sequentially on one core), or 162 µs verify in browser WebAssembly (246.36 KiB gzipped).',
  },
  {
    question: 'Do private keys ever leave the browser when using the Zekko Web Wallet?',
    answer:
      'No. Private keys are generated and encrypted locally in browser WebAssembly using PBKDF2-600k and AES-256-GCM. Only signed ZEKKO_ENV_V1 envelopes are broadcast to zekko-testnet-1 RPC endpoints.',
  },
  {
    question: 'How can engineering teams audit quantum exposure with zekko-scan?',
    answer:
      'zekko-scan runs completely offline with zero telemetry against repositories or exported wallet key lists, outputting Markdown, JSON, CycloneDX 1.6 CBOM, and SARIF 2.1.0 reports with deterministic CI policy gates (--fail-on and --fail-under).',
  },
];

export default function HomePage(): React.ReactElement {
  const launchVideoPath = path.join(
    process.cwd(),
    'public',
    'media',
    'zekko-launch.mp4'
  );
  const hasLaunchVideo = fs.existsSync(launchVideoPath);

  return (
    <>
      <JsonLd data={buildOrganizationSchema()} />
      <JsonLd data={buildSoftwareApplicationSchema()} />
      <JsonLd data={buildFaqPageSchema(HOME_FAQS)} />
      <Hero />
      <LiveTestnetTicker />
      <PlainEnglishExplainer />
      <EcosystemQuickLaunch />
      <LaunchVideoSection hasLaunchVideo={hasLaunchVideo} />
      <ComparisonMatrix />
      <SecurityGuarantees />
      <DeveloperCta />
    </>
  );
}
