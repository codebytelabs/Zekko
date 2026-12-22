// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import React from 'react';
import { Hero } from '@/components/landing/Hero';
import { PlainEnglishExplainer } from '@/components/landing/PlainEnglishExplainer';
import { LiveTestnetTicker } from '@/components/landing/LiveTestnetTicker';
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

const HOME_TITLE =
  'Zekko — Post-Quantum Security, ML-DSA-65 Hybrid Signatures & CBOM Scanner';
const HOME_DESCRIPTION =
  'Post-quantum infrastructure in pure Rust: offline cryptography inventory (CycloneDX 1.6 CBOM & SARIF 2.1.0), NIST FIPS 204 ML-DSA-65 hybrid verification (~8,702/sec/core, 114.63 µs native, 246 KiB gz WASM), and live testnet sandbox.';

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
        alt: 'Zekko Scan offline cryptography inventory and browser verification preview',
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
    question: 'What does Zekko Scan do in the developer preview?',
    answer:
      'zekko-scan runs offline with no network uploads or telemetry to inventory recognized cryptographic patterns and dependencies in supported source files and manifests. It outputs Markdown, JSON, CycloneDX 1.6 CBOM, and SARIF 2.1.0 reports. No finding does not mean a codebase is free of cryptographic risk.',
  },
  {
    question: 'Are zekko-scan or @zekko/pq-sdk published on crates.io or npm yet?',
    answer:
      'Not yet — zekko-scan, zekko-types, zekko-crypto, and zekko-wasm are not published on crates.io, and @zekko/pq-sdk, @zekko/provider, and @zekko/design-tokens are not published on npm. However, zekko-scan ships prebuilt binaries (no Rust required) and verified Git tag v0.1.1-scanner (Rust 1.85+): cargo install --locked --git https://github.com/codebytelabs/Zekko --tag v0.1.1-scanner zekko-scan.',
  },
  {
    question: 'Is Zekko FIPS-validated or independently audited?',
    answer:
      'No. ML-DSA is standardized in NIST FIPS 204; Zekko is not represented as a FIPS-validated module. Independent third-party cryptographic audit is pending. Use Zekko for evaluation, R&D, and non-production fixtures only.',
  },
  {
    question: 'Do the docs or browser verification playground require a wallet or live RPC?',
    answer:
      'No. Both /docs and /playground run without connecting a wallet, creating an account, or reaching a testnet RPC endpoint. Browser verification runs locally in WebAssembly and verifies signatures only — not consensus, finality, or audit status.',
  },
  {
    question: 'How fast is pure-Rust ML-DSA-65 hybrid signature verification?',
    answer:
      'In Criterion benchmarks on Apple M3 Pro (11 cores, 18 GiB RAM, macOS 15.6.1, rustc 1.100.1), HybridEd25519MlDsa65 keygen measured 125.88 µs, signing 314.34 µs, and signature verification 114.63 µs natively (~8,701.7 envelopes/sec sequentially on one core), or 162.00 µs verify in Node.js v22.20.0 WebAssembly (246.36 KiB gzipped).',
  },
  {
    question: 'What is zekko-testnet-1?',
    answer:
      'zekko-testnet-1 is an optional public reference testnet for exercising signature envelopes and integration flows. Test assets have no monetary value, the service may reset, and independent audit is pending.',
  },
];

export default function HomePage(): React.ReactElement {
  return (
    <>
      <JsonLd data={buildOrganizationSchema()} />
      <JsonLd data={buildSoftwareApplicationSchema()} />
      <JsonLd data={buildFaqPageSchema(HOME_FAQS)} />
      <Hero />
      <PlainEnglishExplainer />
      <DeveloperCta />
      <LiveTestnetTicker />
      <EcosystemQuickLaunch />
      <LaunchVideoSection hasLaunchVideo={false} />
      <ComparisonMatrix />
      <SecurityGuarantees />
    </>
  );
}
