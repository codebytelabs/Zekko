// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useCallback, useEffect, useState } from 'react';
import { styles } from './styles';

interface RecoveryWordsGridProps {
  words: readonly string[];
  defaultRevealed?: boolean;
  onCopy?: () => void;
}

export const RecoveryWordsGrid: React.FC<RecoveryWordsGridProps> = ({
  words,
  defaultRevealed = true,
  onCopy,
}) => {
  const [revealed, setRevealed] = useState(defaultRevealed);
  const [copied, setCopied] = useState(false);
  const [copyWarning, setCopyWarning] = useState(false);

  useEffect(() => {
    setRevealed(defaultRevealed);
    setCopied(false);
    setCopyWarning(false);
  }, [defaultRevealed, words]);

  const handleCopy = useCallback(async () => {
    if (words.length !== 24) return;
    try {
      await navigator.clipboard.writeText(words.join(' '));
      setCopied(true);
      setCopyWarning(true);
      onCopy?.();
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  }, [words, onCopy]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
        }}
      >
        <span
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: '11px',
            color: 'var(--ink-secondary)',
          }}
        >
          24 recovery words
        </span>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button
            type="button"
            onClick={() => setRevealed((prev) => !prev)}
            style={styles.refreshBtn}
          >
            {revealed ? 'Hide' : 'Reveal'}
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            style={{
              ...styles.refreshBtn,
              color: copied ? 'var(--semantic-ok)' : 'var(--ink-primary)',
            }}
          >
            {copied ? 'Copied' : 'Copy words'}
          </button>
        </div>
      </div>

      {copyWarning && (
        <div role="alert" style={styles.signalBox}>
          Copied to clipboard. Paste only somewhere offline and clear your clipboard
          right after saving.
        </div>
      )}

      <ol
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '5px',
          listStyle: 'none',
          backgroundColor: 'var(--bg-void)',
          border: '1px solid var(--border-hairline)',
          borderRadius: 'var(--radius-md)',
          padding: '8px',
          margin: 0,
        }}
      >
        {words.map((word, idx) => (
          <li
            key={`word-${idx + 1}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              borderRadius: 'var(--radius-sm)',
              padding: '4px 7px',
              fontFamily: 'var(--font-mono)',
              fontSize: '11px',
              minWidth: 0,
            }}
          >
            <span
              style={{
                width: '18px',
                flexShrink: 0,
                textAlign: 'right',
                fontVariantNumeric: 'tabular-nums',
                color: 'var(--ink-muted)',
                userSelect: 'none',
              }}
            >
              {idx + 1}.
            </span>
            <span
              style={{
                color: 'var(--ink-primary)',
                fontWeight: 500,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {revealed ? word : '••••••'}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
};
