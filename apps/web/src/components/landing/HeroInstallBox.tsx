// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';

const INSTALL_CMD =
  'cargo install --locked --git https://github.com/codebytelabs/Zekko --tag v0.1.2-scanner zekko-scan';

const SCAN_CMD =
  'zekko-scan repo ./my-repo --format cbom --out cbom.json && zekko-scan repo ./my-repo --format sarif --out sarif.json';

export function HeroInstallBox(): React.ReactElement {
  const [copied, setCopied] = useState<'install' | 'scan' | null>(null);

  const handleCopy = useCallback(
    async (text: string, which: 'install' | 'scan'): Promise<void> => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(which);
        window.setTimeout(() => setCopied(null), 1800);
      } catch {
        // Ignore clipboard denial in restricted contexts
      }
    },
    []
  );

  return (
    <div className="mt-8 overflow-hidden rounded-md border border-hairline bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-raised px-4 py-2.5 font-mono text-xs text-ink-secondary">
        <span className="inline-flex items-center gap-1.5 text-ink-primary">
          <Terminal
            className="h-3.5 w-3.5 text-brand-primary"
            aria-hidden="true"
          />
          <span>Quickstart · zekko-scan v0.1.2-scanner (offline · zero telemetry)</span>
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <span>Rust 1.85+</span>
          <span aria-hidden="true">·</span>
          <a
            href="https://github.com/codebytelabs/Zekko/releases/tag/v0.1.2-scanner"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-brand-primary underline decoration-brand-primary/40 underline-offset-2 hover:decoration-brand-primary"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span>Prebuilt binaries (no Rust)</span>
          </a>
        </div>
      </div>

      <div className="divide-y divide-hairline">
        <div className="flex min-w-0 items-center justify-between gap-3 px-4 py-3">
          <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-ink-primary sm:text-[13px]">
            <span className="select-none text-brand-primary">$ </span>
            {INSTALL_CMD}
          </code>
          <button
            type="button"
            onClick={() => void handleCopy(INSTALL_CMD, 'install')}
            aria-label="Copy cargo install command"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-hairline bg-void px-2.5 py-1 font-mono text-xs text-ink-secondary transition-colors hover:border-brand-primary/60 hover:text-ink-primary"
          >
            {copied === 'install' ? (
              <>
                <Check className="h-3.5 w-3.5 text-semantic-ok" aria-hidden="true" />
                <span className="text-semantic-ok">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>

        <div className="flex min-w-0 items-center justify-between gap-3 bg-void/60 px-4 py-2.5">
          <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-ink-secondary">
            <span className="select-none text-brand-primary">$ </span>
            {SCAN_CMD}
          </code>
          <button
            type="button"
            onClick={() => void handleCopy(SCAN_CMD, 'scan')}
            aria-label="Copy scan command"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-hairline bg-surface px-2.5 py-1 font-mono text-xs text-ink-secondary transition-colors hover:border-brand-primary/60 hover:text-ink-primary"
          >
            {copied === 'scan' ? (
              <>
                <Check className="h-3.5 w-3.5 text-semantic-ok" aria-hidden="true" />
                <span className="text-semantic-ok">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline bg-void px-4 py-2 font-mono text-xs text-ink-secondary">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>Outputs:</span>
          <span className="text-brand-primary">cbom.json</span>
          <span>(CycloneDX 1.6)</span>
          <span className="text-brand-primary">sarif.json</span>
          <span>(SARIF 2.1.0)</span>
        </div>
        <span>5 prebuilt targets + SHA256SUMS.txt · MIT OR Apache-2.0</span>
      </div>
    </div>
  );
}
