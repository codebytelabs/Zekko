// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React from 'react';
import { AlertTriangle, CheckCircle2, Info, Link2 } from 'lucide-react';
import type { CalloutTone, DocBlock, DocSection } from '@/content/docs/types';
import { AddTestnetCard } from './AddTestnetCard';
import { CodeCopyBlock } from './CodeCopyBlock';

function isSafeDocHref(href: string): boolean {
  return (
    href.startsWith('https://') ||
    href.startsWith('http://') ||
    href.startsWith('/') ||
    href.startsWith('#')
  );
}

function renderInlineText(text: string): React.ReactNode[] {
  const parts = text.split(/(\[[^\]]+\]\([^)\s]+\)|`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (linkMatch) {
      const label = linkMatch[1] ?? '';
      const href = linkMatch[2] ?? '';
      if (isSafeDocHref(href)) {
        const isExternal = href.startsWith('https://') || href.startsWith('http://');
        return (
          <a
            key={idx}
            href={href}
            {...(isExternal ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            className="text-brand-primary underline decoration-brand-primary/40 underline-offset-2 transition-colors hover:decoration-brand-primary"
          >
            {renderInlineText(label)}
          </a>
        );
      }
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded-xs border border-hairline bg-surface px-1.5 py-0.5 font-mono text-[0.85em] text-brand-primary [overflow-wrap:anywhere]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-ink-primary">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function CalloutIcon({ tone }: { tone: CalloutTone }): React.ReactElement {
  if (tone === 'warning') {
    return (
      <AlertTriangle
        className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal"
        aria-hidden="true"
      />
    );
  }
  if (tone === 'ok') {
    return (
      <CheckCircle2
        className="mt-0.5 h-4 w-4 shrink-0 text-semantic-ok"
        aria-hidden="true"
      />
    );
  }
  return (
    <Info
      className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
      aria-hidden="true"
    />
  );
}

function calloutClasses(tone: CalloutTone): string {
  if (tone === 'warning') {
    return 'border-brand-signal/40 bg-brand-signal-subtle';
  }
  if (tone === 'ok') {
    return 'border-semantic-ok/40 bg-semantic-ok-subtle';
  }
  return 'border-brand-primary/40 bg-brand-primary-subtle';
}

function renderBlock(block: DocBlock, idx: number): React.ReactElement {
  switch (block.type) {
    case 'paragraph':
      return (
        <p key={idx} className="my-4 text-[15px] leading-7 text-ink-secondary">
          {renderInlineText(block.text)}
        </p>
      );
    case 'code':
      return (
        <CodeCopyBlock
          key={idx}
          code={block.code}
          language={block.language}
          filename={block.filename}
        />
      );
    case 'callout':
      return (
        <aside
          key={idx}
          className={`my-5 flex items-start gap-3 rounded-sm border px-4 py-3.5 ${calloutClasses(block.tone)}`}
        >
          <CalloutIcon tone={block.tone} />
          <div className="min-w-0">
            <h4 className="font-display text-sm font-semibold text-ink-primary">
              {block.title}
            </h4>
            <p className="mt-1 text-sm leading-6 text-ink-secondary">
              {renderInlineText(block.text)}
            </p>
          </div>
        </aside>
      );
    case 'list':
      if (block.ordered) {
        return (
          <ol
            key={idx}
            className="my-4 list-decimal space-y-2 pl-5 text-[15px] leading-7 text-ink-secondary"
          >
            {block.items.map((item, itemIdx) => (
              <li key={itemIdx}>{renderInlineText(item)}</li>
            ))}
          </ol>
        );
      }
      return (
        <ul
          key={idx}
          className="my-4 list-disc space-y-2 pl-5 text-[15px] leading-7 text-ink-secondary marker:text-brand-primary"
        >
          {block.items.map((item, itemIdx) => (
            <li key={itemIdx}>{renderInlineText(item)}</li>
          ))}
        </ul>
      );
    case 'table':
      return (
        <div
          key={idx}
          className="my-5 overflow-x-auto rounded-sm border border-hairline bg-surface"
        >
          <table className="w-full min-w-[540px] border-collapse text-left text-sm">
            {block.caption ? (
              <caption className="border-b border-hairline bg-raised px-4 py-2 text-left font-mono text-xs text-ink-secondary">
                {block.caption}
              </caption>
            ) : null}
            <thead>
              <tr className="border-b border-hairline bg-raised/60">
                {block.headers.map((header) => (
                  <th
                    key={header}
                    scope="col"
                    className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink-secondary"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {block.rows.map((row, rowIdx) => (
                <tr key={rowIdx} className="hover:bg-raised/40">
                  {row.map((cell, cellIdx) => (
                    <td
                      key={cellIdx}
                      className={`px-4 py-2.5 align-top leading-6 ${
                        cellIdx === 0
                          ? 'font-mono text-xs font-medium text-ink-primary'
                          : 'text-[13px] text-ink-secondary tabular-nums'
                      }`}
                    >
                      {renderInlineText(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'add-testnet-card':
      return <AddTestnetCard key={idx} />;
  }
}

export function DocContentRenderer({
  sections,
}: {
  sections: readonly DocSection[];
}): React.ReactElement {
  return (
    <div className="space-y-10">
      {sections.map((section) => (
        <section key={section.id} id={section.id} className="scroll-mt-24">
          <div className="group flex items-center gap-2 border-b border-hairline pb-2.5">
            <h2 className="font-display text-xl font-semibold tracking-tight text-ink-primary sm:text-2xl">
              {renderInlineText(section.heading)}
            </h2>
            <a
              href={`#${section.id}`}
              aria-label={`Link to section ${section.heading}`}
              className="rounded-xs p-1 text-ink-muted opacity-0 transition-opacity duration-150 hover:text-brand-primary focus:opacity-100 group-hover:opacity-100"
            >
              <Link2 className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
          <div className="pt-1">
            {section.blocks.map((block, idx) => renderBlock(block, idx))}
          </div>
        </section>
      ))}
    </div>
  );
}
