// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Check, Copy, Terminal } from 'lucide-react';

type SnippetTab = 'scan' | 'rust' | 'wasm';

const SNIPPETS: Record<
  SnippetTab,
  { label: string; filename: string; code: string; note: string }
> = {
  scan: {
    label: 'zekko-scan (CLI)',
    filename: 'scan-repo.sh',
    code: `# Rust 1.85+ (or download prebuilt binaries at releases/tag/v0.1.2-scanner)
cargo install --locked --git https://github.com/codebytelabs/Zekko --tag v0.1.2-scanner zekko-scan

zekko-scan repo ./my-repo --format cbom --out cbom.json
zekko-scan repo ./my-repo --format sarif --out sarif.json`,
    note: 'Prebuilt binaries require zero Rust toolchain; source install supports Rust 1.85+ (verified on 1.85, 1.87, 1.100.1). Not yet on crates.io.',
  },
  rust: {
    label: 'zekko-crypto (Rust)',
    filename: 'hybrid_envelope.rs',
    code: `// Add zekko-types & zekko-crypto from git in Cargo.toml (not yet on crates.io)
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_types::CryptoScheme;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let kp = AgileKeypair::generate(CryptoScheme::HybridEd25519MlDsa65)?;
    let envelope = kp.sign_envelope("zekko-testnet-2:tx:v1", b"example-intent")?;
    verify_envelope(&envelope)?; // Signature verification only (both legs required)
    Ok(())
}`,
    note: 'Source preview from github.com/codebytelabs/Zekko. Audit pending.',
  },
  wasm: {
    label: '@zekko/pq-sdk (Source preview)',
    filename: 'verify-local.ts',
    code: `// Source preview — not yet published on npm. Build locally first:
//   git clone https://github.com/codebytelabs/Zekko.git
//   cd Zekko/packages/pq-sdk && npm ci && npm run build:wasm && npm run build
// Add in package.json: "@zekko/pq-sdk": "file:../Zekko/packages/pq-sdk"
import {
  initPqSdk,
  generateKeypair,
  signEnvelope,
  verifyEnvelope,
} from '@zekko/pq-sdk';

await initPqSdk();
const kp = generateKeypair('hybrid-ed25519-mldsa65');
const envelope = signEnvelope(kp, 'zekko-testnet-2:tx:v1', 'example-intent');
const verified = verifyEnvelope(envelope); // Signature verification only`,
    note: 'Source preview only — @zekko/pq-sdk and @zekko/provider are not published on npm.',
  },
};

export function DeveloperCta(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<SnippetTab>('scan');
  const [copied, setCopied] = useState<boolean>(false);

  const current = SNIPPETS[activeTab];

  const handleCopy = useCallback(async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(current.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }, [current.code]);

  return (
    <section className="border-b border-hairline bg-surface py-16 sm:py-20">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:items-center">
        <div className="min-w-0 lg:col-span-5">
          <div className="inline-flex items-center gap-2 rounded-xs border border-hairline bg-void px-2.5 py-1 font-mono text-xs text-brand-primary">
            <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Developer Preview</span>
          </div>
          <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
            Reproducible commands verified against this repository
          </h2>
          <p className="mt-3 text-base leading-relaxed text-ink-secondary">
            Start with <code className="text-ink-primary">zekko-scan</code> from
            source, inspect the hybrid signature envelope in pure Rust, or build{' '}
            <code className="text-ink-primary">@zekko/pq-sdk</code> locally for
            browser verification. No package is represented as live on crates.io
            or npm yet.
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/docs/cbom-scanner"
              prefetch={false}
              className="inline-flex items-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
            >
              <span>Run the scanner</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link
              href="/contribute"
              prefetch={false}
              className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-void px-4 py-2.5 font-mono text-xs font-semibold text-ink-primary hover:border-brand-primary/60"
            >
              <span>Source &amp; Contribute</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <div className="min-w-0 lg:col-span-7">
          <div className="min-w-0 overflow-hidden rounded-md border border-hairline bg-void shadow-panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-surface px-3 py-2">
              <div
                role="tablist"
                aria-label="Developer code examples"
                className="flex flex-wrap gap-1"
              >
                {(Object.keys(SNIPPETS) as SnippetTab[]).map((tabKey) => (
                  <button
                    key={tabKey}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tabKey}
                    onClick={() => setActiveTab(tabKey)}
                    className={`rounded-xs px-2.5 py-1.5 font-mono text-xs transition-colors duration-150 ${
                      activeTab === tabKey
                        ? 'bg-raised text-brand-primary'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    {SNIPPETS[tabKey].label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 rounded-xs border border-hairline bg-void px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
              >
                {copied ? (
                  <Check
                    className="h-3.5 w-3.5 text-semantic-ok"
                    aria-hidden="true"
                  />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="border-b border-hairline px-4 py-2 font-mono text-xs text-ink-secondary">
              {current.filename}
            </div>
            <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-ink-primary">
              <code>{current.code}</code>
            </pre>
            <div className="border-t border-hairline bg-surface px-4 py-2 text-xs text-ink-secondary">
              {current.note}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
