// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, BookOpen, Search, X } from 'lucide-react';
import { searchDocs } from '@/content/docs';

interface DocsSearchProps {
  open: boolean;
  onClose: () => void;
}

export function DocsSearch({
  open,
  onClose,
}: DocsSearchProps): React.ReactElement | null {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);

  const hits = useMemo(() => searchDocs(query, 14), [query]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((prev) => (hits.length === 0 ? 0 : (prev + 1) % hits.length));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((prev) =>
          hits.length === 0 ? 0 : (prev - 1 + hits.length) % hits.length
        );
      } else if (event.key === 'Enter' && hits[activeIndex]) {
        event.preventDefault();
        const hit = hits[activeIndex];
        const href = hit.sectionId
          ? `/docs/${hit.slug}#${hit.sectionId}`
          : `/docs/${hit.slug}`;
        onClose();
        setQuery('');
        router.push(href);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, hits, activeIndex, onClose, router]);

  if (!open) return null;

  function navigateToHit(slug: string, sectionId?: string): void {
    const href = sectionId ? `/docs/${slug}#${sectionId}` : `/docs/${slug}`;
    onClose();
    setQuery('');
    router.push(href);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-16 sm:pt-24"
      role="dialog"
      aria-modal="true"
      aria-label="Search documentation"
    >
      <button
        type="button"
        aria-label="Close search backdrop"
        onClick={onClose}
        className="fixed inset-0 bg-black/65"
      />
      <div className="relative z-10 w-full max-w-2xl overflow-hidden rounded-sm border border-border-strong bg-surface shadow-panel">
        <div className="flex items-center gap-3 border-b border-hairline px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-brand-primary" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder="Search guides, APIs, RPC endpoints, FIPS 204, Kani..."
            className="w-full rounded-xs bg-transparent px-1 py-0.5 text-sm text-ink-primary placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
            aria-label="Search documentation query"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xs border border-hairline bg-void text-ink-secondary hover:text-ink-primary"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {hits.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-sm font-medium text-ink-primary">
                No matching documentation sections
              </p>
              <p className="mt-1 text-xs text-ink-secondary">
                Try keywords like <code className="font-mono text-brand-primary">HybridEnvelope</code>,{' '}
                <code className="font-mono text-brand-primary">zekko-scan</code>, or{' '}
                <code className="font-mono text-brand-primary">faucet</code>.
              </p>
            </div>
          ) : (
            <ul className="space-y-1" role="listbox" aria-label="Search results">
              {hits.map((hit, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <li key={`${hit.slug}-${hit.sectionId ?? 'root'}`}>
                    <button
                      type="button"
                      onClick={() => navigateToHit(hit.slug, hit.sectionId)}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className={`flex w-full items-start justify-between gap-3 rounded-xs border px-3 py-2.5 text-left transition-colors duration-100 ${
                        isSelected
                          ? 'border-brand-primary bg-brand-primary-subtle'
                          : 'border-transparent hover:bg-raised'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <BookOpen
                            className="h-3.5 w-3.5 shrink-0 text-brand-primary"
                            aria-hidden="true"
                          />
                          <span className="text-xs font-semibold text-ink-primary">
                            {hit.sectionHeading ?? hit.guideTitle}
                          </span>
                          <span className="rounded-xs border border-hairline bg-void px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                            {hit.sectionHeading ? hit.guideTitle : hit.category}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs text-ink-secondary">
                          {hit.snippet}
                        </p>
                      </div>
                      <ArrowRight
                        className="mt-1 h-3.5 w-3.5 shrink-0 text-ink-muted"
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-hairline bg-void px-4 py-2 font-mono text-[11px] text-ink-secondary">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="rounded-xs border border-hairline bg-surface px-1 py-0.5">↑↓</kbd> navigate
            </span>
            <span>
              <kbd className="rounded-xs border border-hairline bg-surface px-1 py-0.5">↵</kbd> open
            </span>
            <span>
              <kbd className="rounded-xs border border-hairline bg-surface px-1 py-0.5">esc</kbd> close
            </span>
          </div>
          <span className="tabular-nums">{hits.length} results</span>
        </div>
      </div>
    </div>
  );
}
