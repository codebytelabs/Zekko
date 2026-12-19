// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { CodeLanguage } from '@/content/docs/types';

interface CodeCopyBlockProps {
  code: string;
  language?: CodeLanguage;
  filename?: string;
}

type TokenKind = 'plain' | 'comment' | 'string' | 'keyword' | 'flag' | 'number';

interface Token {
  kind: TokenKind;
  text: string;
}

const KEYWORD_SET = new Set([
  'use',
  'fn',
  'let',
  'mut',
  'pub',
  'if',
  'else',
  'return',
  'const',
  'import',
  'from',
  'export',
  'async',
  'await',
  'new',
  'throw',
  'type',
  'interface',
  'trait',
  'impl',
  'struct',
  'true',
  'false',
  'Result',
  'Ok',
  'Err',
  'Box',
  'Send',
  'Sync',
  'for',
  'in',
  'run',
  'uses',
  'with',
  'name',
  'on',
  'jobs',
  'steps',
  'cargo',
  'npm',
  'curl',
  'cd',
  'node',
  'zekko-scan',
]);

function tokenizeLine(line: string, language: CodeLanguage): Token[] {
  if (language === 'text') {
    return [{ kind: 'plain', text: line }];
  }

  const trimmed = line.trimStart();
  if (
    (language === 'bash' || language === 'yaml' || language === 'toml') &&
    trimmed.startsWith('#')
  ) {
    return [{ kind: 'comment', text: line }];
  }
  if (
    (language === 'rust' || language === 'typescript') &&
    trimmed.startsWith('//')
  ) {
    return [{ kind: 'comment', text: line }];
  }

  const tokens: Token[] = [];
  const pattern =
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|--[a-zA-Z0-9-]+|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_-]*\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null = pattern.exec(line);
  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        kind: 'plain',
        text: line.slice(lastIndex, match.index),
      });
    }
    const word = match[0];
    let kind: TokenKind = 'plain';
    if (word.startsWith('"') || word.startsWith("'")) {
      kind = 'string';
    } else if (word.startsWith('--')) {
      kind = 'flag';
    } else if (/^\d/.test(word)) {
      kind = 'number';
    } else if (KEYWORD_SET.has(word)) {
      kind = 'keyword';
    }
    tokens.push({ kind, text: word });
    lastIndex = match.index + word.length;
    match = pattern.exec(line);
  }

  if (lastIndex < line.length) {
    tokens.push({ kind: 'plain', text: line.slice(lastIndex) });
  }

  return tokens;
}

function tokenClassName(kind: TokenKind): string {
  switch (kind) {
    case 'comment':
      return 'text-ink-muted italic';
    case 'string':
      return 'text-semantic-ok';
    case 'keyword':
      return 'text-brand-primary font-medium';
    case 'flag':
      return 'text-brand-signal';
    case 'number':
      return 'text-brand-signal';
    default:
      return 'text-ink-primary';
  }
}

export function CodeCopyBlock({
  code,
  language = 'text',
  filename,
}: CodeCopyBlockProps): React.ReactElement {
  const [copied, setCopied] = useState<boolean>(false);

  const lines = useMemo(() => {
    return code.split('\n').map((line) => tokenizeLine(line, language));
  }, [code, language]);

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const headerLabel = filename ?? language.toUpperCase();

  return (
    <div className="my-5 overflow-hidden rounded-sm border border-hairline bg-void">
      <div className="flex items-center justify-between border-b border-hairline bg-surface px-3.5 py-2">
        <div className="flex items-center gap-2 font-mono text-xs text-ink-secondary">
          <span className="truncate">{headerLabel}</span>
          {filename ? (
            <span className="rounded-xs border border-hairline bg-raised px-1.5 py-0.5 text-[11px] text-ink-muted">
              {language}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => {
            void handleCopy();
          }}
          aria-label={`Copy ${headerLabel} code`}
          className="inline-flex items-center gap-1.5 rounded-xs border border-hairline bg-void px-2 py-1 font-mono text-xs text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary"
        >
          {copied ? (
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

      <div className="overflow-x-auto p-4">
        <pre className="font-mono text-[13px] leading-relaxed">
          <code>
            {lines.map((lineTokens, lineIdx) => (
              <span key={lineIdx} className="block min-h-[1.25rem]">
                {lineTokens.length === 0
                  ? '\u00A0'
                  : lineTokens.map((tok, tokIdx) => (
                      <span
                        key={`${lineIdx}-${tokIdx}`}
                        className={tokenClassName(tok.kind)}
                      >
                        {tok.text}
                      </span>
                    ))}
              </span>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
