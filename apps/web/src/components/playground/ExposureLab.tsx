// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { classifyAddressOrKey, type ExposureTier } from './quantumCheck';

const SAMPLES: { label: string; value: string }[] = [
  { label: 'BTC Legacy (1...)', value: '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa' },
  {
    label: 'BTC SegWit (bc1q...)',
    value: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
  },
  {
    label: 'BTC Taproot (bc1p...)',
    value: 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
  },
  {
    label: 'Raw Pubkey (04...)',
    value:
      '0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8',
  },
  {
    label: 'ETH Address (0x...)',
    value: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
  },
  {
    label: 'Solana (Ed25519)',
    value: 'So11111111111111111111111111111111111111112',
  },
  {
    label: 'Cosmos (cosmos1...)',
    value: 'cosmos1fl48vsnmsdzcv85q5d2q4z5ajdha8yu34mf0eh',
  },
  {
    label: 'Zekko PQ (zk1...)',
    value: 'zk1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu',
  },
];

const CLI_COMMANDS: { id: string; label: string; command: string }[] = [
  {
    id: 'cbom',
    label: 'CycloneDX 1.6 CBOM Export',
    command: 'cargo run -p zekko-scan -- repo . --format cbom --out cbom.json',
  },
  {
    id: 'sarif',
    label: 'SARIF CI Gate (Fail Under 80)',
    command:
      'cargo run -p zekko-scan -- repo . --format sarif --fail-under 80',
  },
];

function getTierBadgeClasses(tier: ExposureTier): string {
  switch (tier) {
    case 'CRITICAL':
      return 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger';
    case 'HIGH':
    case 'MEDIUM':
      return 'border-brand-signal/50 bg-brand-signal-subtle text-brand-signal';
    case 'LOW':
      return 'border-semantic-ok/45 bg-semantic-ok-subtle text-semantic-ok';
  }
}

export function ExposureLab(): React.ReactElement {
  const [input, setInput] = useState<string>(SAMPLES[2]?.value ?? '');
  const [copiedCmdId, setCopiedCmdId] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const result = classifyAddressOrKey(input);

  const exportAssessmentJson = (): void => {
    if ('error' in result) return;
    const payload = {
      generatedAt: new Date().toISOString(),
      ...result,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'zekko-quantum-exposure.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyCommand = async (
    id: string,
    command: string
  ): Promise<void> => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedCmdId(id);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedCmdId(null), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-hairline pb-4">
          <div>
            <div className="flex items-center gap-2">
              <ScanSearch
                className="h-4 w-4 text-brand-primary"
                aria-hidden="true"
              />
              <h2 className="font-display text-lg font-semibold tracking-tight text-ink-primary">
                Multi-Chain Quantum Exposure Check
              </h2>
            </div>
            <p className="mt-1 text-sm text-ink-secondary">
              Inspect Bitcoin, Ethereum, Solana, Cosmos, raw secp256k1, or Zekko
              addresses 100% locally in your browser with zero network requests.
            </p>
          </div>
          <button
            type="button"
            disabled={'error' in result}
            onClick={exportAssessmentJson}
            className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-3.5 py-2 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Assessment JSON</span>
          </button>
        </div>

        <div className="mt-5 space-y-2">
          <label
            htmlFor="exposure-input"
            className="block font-mono text-xs font-medium text-ink-secondary"
          >
            Address or Raw Hex Public Key
          </label>
          <input
            id="exposure-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            spellCheck={false}
            placeholder="Paste 1..., 3..., bc1q..., bc1p..., 04..., 0x..., Solana Base58, cosmos1..., or zk1..."
            className="w-full rounded-sm border border-hairline bg-raised px-3 py-2.5 font-mono text-sm tabular-nums text-ink-primary placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
          />
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {SAMPLES.map((sample) => {
            const active = input.trim() === sample.value;
            return (
              <button
                key={sample.label}
                type="button"
                onClick={() => setInput(sample.value)}
                className={`rounded-sm border px-2.5 py-1.5 font-mono text-xs transition-colors ${
                  active
                    ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                    : 'border-hairline bg-void text-ink-secondary hover:border-border-strong hover:text-ink-primary'
                }`}
              >
                {sample.label}
              </button>
            );
          })}
        </div>

        {'error' in result ? (
          <div
            role="status"
            className="mt-5 rounded-sm border border-brand-signal/45 bg-brand-signal-subtle p-3.5 text-sm text-brand-signal"
          >
            {result.error}
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-sm border border-hairline bg-raised p-3.5">
                <dt className="font-mono text-xs text-ink-secondary">
                  Exposure Tier
                </dt>
                <dd className="mt-2">
                  <span
                    className={`inline-flex items-center rounded-sm border px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${getTierBadgeClasses(result.tier)}`}
                  >
                    {result.tier}
                  </span>
                </dd>
              </div>

              <div className="rounded-sm border border-hairline bg-raised p-3.5">
                <dt className="font-mono text-xs text-ink-secondary">
                  Chain
                </dt>
                <dd className="mt-2 font-mono text-xs font-medium text-ink-primary">
                  {result.chain}
                </dd>
              </div>

              <div className="rounded-sm border border-hairline bg-raised p-3.5">
                <dt className="font-mono text-xs text-ink-secondary">
                  Format
                </dt>
                <dd className="mt-2 font-mono text-xs font-medium text-ink-primary">
                  {result.format}
                </dd>
              </div>

              <div className="rounded-sm border border-hairline bg-raised p-3.5">
                <dt className="font-mono text-xs text-ink-secondary">
                  Pubkey Exposed on Funding
                </dt>
                <dd className="mt-2 font-mono text-xs font-semibold text-ink-primary">
                  {result.pubkeyExposedOnFunding
                    ? 'YES (Immediate)'
                    : 'No (Hash-shielded until spend)'}
                </dd>
              </div>
            </dl>

            <div
              className={`flex items-start gap-2.5 rounded-sm border p-3.5 text-sm ${
                result.tier === 'LOW'
                  ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                  : result.tier === 'CRITICAL'
                    ? 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger'
                    : 'border-brand-signal/45 bg-brand-signal-subtle text-brand-signal'
              }`}
            >
              {result.tier === 'LOW' ? (
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              )}
              <p className="leading-relaxed">
                <strong>Assessment:</strong> {result.summary}
              </p>
            </div>

            <div className="rounded-sm border border-semantic-ok/35 bg-semantic-ok-subtle p-3.5 text-sm text-semantic-ok">
              <p className="leading-relaxed">
                <strong>Recommended Migration:</strong> {result.remediation}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* zekko-scan CLI section */}
      <section className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-brand-primary" aria-hidden="true" />
          <h3 className="font-display text-base font-semibold tracking-tight text-ink-primary">
            Repository &amp; CI Cryptographic Scanning
          </h3>
        </div>
        <p className="mt-1 text-sm text-ink-secondary">
          Scan dependencies, source trees, CycloneDX 1.6 CBOM manifests, and
          enforce SARIF gates in CI using{' '}
          <code className="rounded-xs bg-raised px-1 py-0.5 text-xs text-ink-primary">
            zekko-scan
          </code>
          .
        </p>

        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {CLI_COMMANDS.map((item) => {
            const isCopied = copiedCmdId === item.id;
            return (
              <div
                key={item.id}
                className="flex flex-col justify-between rounded-sm border border-hairline bg-void p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium text-ink-secondary">
                    {item.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyCommand(item.id, item.command)}
                    aria-label={`Copy ${item.label} command`}
                    className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2 py-1 font-mono text-xs text-ink-secondary transition-colors hover:border-brand-primary hover:text-brand-primary"
                  >
                    {isCopied ? (
                      <Check
                        className="h-3 w-3 text-semantic-ok"
                        aria-hidden="true"
                      />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{isCopied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="mt-2.5 overflow-x-auto font-mono text-xs text-ink-primary">
                  <code>{item.command}</code>
                </pre>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
