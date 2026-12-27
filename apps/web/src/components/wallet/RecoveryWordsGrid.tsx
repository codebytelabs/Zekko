// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Eye, EyeOff } from 'lucide-react';

export interface RecoveryWordsGridProps {
  words: readonly string[];
  defaultRevealed?: boolean;
  onCopy?: () => void;
  testId?: string;
}

export function RecoveryWordsGrid({
  words,
  defaultRevealed = true,
  onCopy,
  testId = 'recovery-words-grid',
}: RecoveryWordsGridProps): React.ReactElement {
  const [revealed, setRevealed] = useState<boolean>(defaultRevealed);
  const [copied, setCopied] = useState<boolean>(false);
  const [copyWarning, setCopyWarning] = useState<boolean>(false);

  useEffect(() => {
    setRevealed(defaultRevealed);
    setCopied(false);
    setCopyWarning(false);
  }, [defaultRevealed, words]);

  const handleCopy = useCallback(async (): Promise<void> => {
    if (words.length !== 24) return;
    try {
      await navigator.clipboard.writeText(words.join(' '));
      setCopied(true);
      setCopyWarning(true);
      onCopy?.();
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  }, [words, onCopy]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-xs text-ink-secondary">
          24 Recovery Words
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRevealed((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
          >
            {revealed ? (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{revealed ? 'Hide' : 'Reveal'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-primary hover:border-brand-primary/60"
          >
            {copied ? (
              <Check
                className="h-3.5 w-3.5 text-semantic-ok"
                aria-hidden="true"
              />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{copied ? 'Copied' : 'Copy words'}</span>
          </button>
        </div>
      </div>

      {copyWarning && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-sm border border-brand-signal/50 bg-brand-signal-subtle p-2.5 text-xs leading-relaxed text-ink-primary"
        >
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-signal"
            aria-hidden="true"
          />
          <span>
            Copied to clipboard. Paste only somewhere offline and clear your
            clipboard right after saving.
          </span>
        </div>
      )}

      <ol
        data-testid={testId}
        className="grid grid-cols-2 gap-1.5 rounded-md border border-hairline bg-void p-3 sm:grid-cols-3"
      >
        {words.map((word, idx) => (
          <li
            key={`${idx + 1}`}
            data-testid={`recovery-word-${idx + 1}`}
            className="flex items-center gap-2 rounded-xs border border-hairline bg-surface px-2.5 py-1.5 font-mono text-xs"
          >
            <span className="w-5 shrink-0 select-none text-right tabular-nums text-ink-muted">
              {idx + 1}.
            </span>
            <span
              data-word-value={revealed ? word : undefined}
              className="truncate font-medium text-ink-primary"
            >
              {revealed ? word : '••••••'}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
