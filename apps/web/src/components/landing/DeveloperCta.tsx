// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Check, Copy, Terminal } from 'lucide-react';

type SnippetTab = 'provider' | 'rust' | 'scan';

const SNIPPETS: Record<
  SnippetTab,
  { label: string; filename: string; code: string }
> = {
  provider: {
    label: '@zekko/provider (TypeScript)',
    filename: 'connect-and-sign.ts',
    code: `import { ZekkoRpcClient, detectZekkoExtension } from '@zekko/provider';

const provider = detectZekkoExtension();
const accounts = await provider.request({ method: 'zekko_requestAccounts' });

const envelope = await provider.request({
  method: 'zekko_signEnvelope',
  params: {
    domain: 'zekko-testnet-1:tx:v1',
    payloadUtf8: JSON.stringify({ to: 'zk1...', amount: '1000000000000000000' }),
  },
});

const rpc = new ZekkoRpcClient('https://zekko-testnet-node-production.up.railway.app');
const receipt = await rpc.submitTransfer(envelope);`,
  },
  rust: {
    label: 'zekko-crypto (Rust)',
    filename: 'hybrid_envelope.rs',
    code: `use zekko_crypto::agility::{HybridKeypair, Scheme, sign_envelope, verify_envelope};

let kp = HybridKeypair::generate(Scheme::HybridEd25519MlDsa65)?;
let envelope = sign_envelope(&kp, "zekko-testnet-1:tx:v1", b"transfer-intent")?;
verify_envelope(&envelope)?; // Checks BOTH Ed25519 and FIPS 204 ML-DSA-65`,
  },
  scan: {
    label: 'zekko-scan (CBOM / SARIF)',
    filename: 'ci-pq-audit.sh',
    code: `# Scan codebase for quantum-vulnerable RSA/ECDSA/Ed25519 call sites
cargo run -p zekko-scan -- scan ./src \\
  --format sarif \\
  --cbom-out target/zekko-cbom.json`,
  },
};

export function DeveloperCta(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<SnippetTab>('provider');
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
    <section className="bg-surface py-16 sm:py-20">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-5">
          <div className="inline-flex items-center gap-2 rounded-xs border border-hairline bg-void px-2.5 py-1 font-mono text-xs text-brand-primary">
            <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>For Developers and Custodians</span>
          </div>
          <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
            Integrate hybrid signatures or scan your stack for quantum risk
          </h2>
          <p className="mt-3 text-base leading-relaxed text-ink-secondary">
            Drop in the browser wallet connector, call pure-Rust{' '}
            <code className="text-ink-primary">zekko-crypto</code> in custody
            services, or run{' '}
            <code className="text-ink-primary">zekko-scan</code> in CI to
            emit CycloneDX CBOM and GitHub SARIF reports.
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/docs"
              prefetch={false}
              className="inline-flex items-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
            >
              <span>Read Protocol Docs</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link
              href="/contribute"
              prefetch={false}
              className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-void px-4 py-2.5 font-mono text-xs font-semibold text-ink-primary hover:border-brand-primary/60"
            >
              <span>Explore Crates &amp; Contribute</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <div className="lg:col-span-7">
          <div className="overflow-hidden rounded-md border border-hairline bg-void shadow-panel">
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
          </div>
        </div>
      </div>
    </section>
  );
}
