// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ExternalLink,
  List,
  Moon,
  Search,
  Sun,
  X,
} from 'lucide-react';
import {
  DOC_CATEGORIES,
  DOC_GUIDES,
  GITHUB_REPO_URL,
  getAdjacentGuides,
  type DocGuide,
  type DocSlug,
} from '@/content/docs';
import { useAppShell } from '@/components/layout/AppProviders';
import { DocsSearch } from './DocsSearch';

interface DocsShellProps {
  activeSlug?: DocSlug;
  guide?: DocGuide;
  children: React.ReactNode;
}

export function DocsShell({
  activeSlug,
  guide,
  children,
}: DocsShellProps): React.ReactElement {
  const { theme, toggleTheme } = useAppShell();
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [activeSectionId, setActiveSectionId] = useState<string>(
    guide?.sections[0]?.id ?? ''
  );

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && mobileNavOpen) {
        event.preventDefault();
        setMobileNavOpen(false);
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }

      if (event.key === '/' && !searchOpen) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName.toLowerCase();
        const isEditable =
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          Boolean(target?.isContentEditable);
        if (!isEditable) {
          event.preventDefault();
          setSearchOpen(true);
        }
      }
    }

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [searchOpen, mobileNavOpen]);

  useEffect(() => {
    if (!guide || guide.sections.length === 0) return;
    setActiveSectionId(guide.sections[0]?.id ?? '');

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSectionId(entry.target.id);
            break;
          }
        }
      },
      { rootMargin: '-80px 0px -65% 0px', threshold: 0 }
    );

    for (const section of guide.sections) {
      const element = document.getElementById(section.id);
      if (element) observer.observe(element);
    }

    return () => observer.disconnect();
  }, [guide]);

  const adjacent = activeSlug ? getAdjacentGuides(activeSlug) : { prev: null, next: null };

  const sidebarContent = (
    <div className="space-y-6">
      <button
        type="button"
        onClick={() => {
          setMobileNavOpen(false);
          setSearchOpen(true);
        }}
        className="flex w-full items-center justify-between gap-2 rounded-sm border border-hairline bg-void px-3 py-2 text-left text-xs text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary"
      >
        <span className="inline-flex items-center gap-2">
          <Search className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
          <span>Search docs...</span>
        </span>
        <kbd className="rounded-xs border border-hairline bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
          ⌘K
        </kbd>
      </button>

      <div>
        <Link
          href="/docs"
          prefetch={false}
          onClick={() => setMobileNavOpen(false)}
          className={`flex items-center gap-2 rounded-xs px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
            !activeSlug
              ? 'bg-brand-primary-subtle text-brand-primary'
              : 'text-ink-secondary hover:bg-raised hover:text-ink-primary'
          }`}
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Documentation Overview</span>
        </Link>
      </div>

      {DOC_CATEGORIES.map((category) => {
        const items = DOC_GUIDES.filter((g) => g.category === category);
        return (
          <div key={category}>
            <h3 className="mb-2 px-2.5 text-xs font-semibold text-ink-muted">
              {category}
            </h3>
            <ul className="space-y-0.5">
              {items.map((item) => {
                const isActive = item.slug === activeSlug;
                return (
                  <li key={item.slug}>
                    <Link
                      href={`/docs/${item.slug}`}
                      prefetch={false}
                      onClick={() => setMobileNavOpen(false)}
                      className={`block rounded-xs border-l-2 px-2.5 py-1.5 text-sm transition-colors duration-150 ${
                        isActive
                          ? 'border-brand-primary bg-brand-primary-subtle font-medium text-brand-primary'
                          : 'border-transparent text-ink-secondary hover:bg-raised hover:text-ink-primary'
                      }`}
                    >
                      {item.shortTitle}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}

      <div className="border-t border-hairline pt-4">
        <Link
          href="/contribute"
          prefetch={false}
          onClick={() => setMobileNavOpen(false)}
          className="flex items-center justify-between rounded-xs px-2.5 py-1.5 text-xs font-medium text-ink-secondary hover:bg-raised hover:text-ink-primary"
        >
          <span>Contribution Hub</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 flex items-center justify-between rounded-xs px-2.5 py-1.5 text-xs font-medium text-ink-secondary hover:bg-raised hover:text-ink-primary"
        >
          <span>GitHub Repository</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
    </div>
  );

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-void">
      {/* Sub-header controls for docs reading mode & mobile navigation */}
      <div className="border-b border-hairline bg-surface">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 text-xs text-ink-secondary">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open documentation navigation"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xs border border-hairline bg-void text-ink-primary lg:hidden"
            >
              <List className="h-4 w-4" aria-hidden="true" />
            </button>
            <Link href="/docs" prefetch={false} className="font-mono hover:text-ink-primary">
              docs
            </Link>
            {guide ? (
              <>
                <span className="text-ink-muted">/</span>
                <span className="truncate font-mono text-ink-primary">
                  {guide.slug}
                </span>
              </>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex h-8 items-center gap-2 rounded-xs border border-hairline bg-void px-2.5 font-mono text-xs text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary lg:hidden"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Search</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === 'dark'
                  ? 'Switch reading mode to light'
                  : 'Switch reading mode to dark'
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-xs border border-hairline bg-void px-2.5 font-mono text-xs text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Light reader</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Dark reader</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      <div className="mx-auto flex max-w-7xl gap-8 px-4 py-8 sm:px-6 lg:gap-10">
        {/* Desktop left sidebar */}
        <aside
          aria-label="Documentation sidebar"
          className="hidden w-60 shrink-0 lg:block"
        >
          <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pr-2">
            {sidebarContent}
          </div>
        </aside>

        {/* Main reading column */}
        <article className="min-w-0 flex-1">
          {children}

          {guide ? (
            <div className="mt-12 space-y-6 border-t border-hairline pt-6">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-ink-secondary">
                <span className="font-mono">
                  Source reference:{' '}
                  <a
                    href={`${GITHUB_REPO_URL}/blob/main/${guide.sourcePath}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-brand-primary hover:underline"
                  >
                    <span>{guide.sourcePath}</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </span>
                <span className="font-mono text-ink-muted">{guide.readingTime}</span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {adjacent.prev ? (
                  <Link
                    href={`/docs/${adjacent.prev.slug}`}
                    prefetch={false}
                    className="group flex flex-col rounded-sm border border-hairline bg-surface px-4 py-3 transition-colors duration-150 hover:border-border-strong hover:bg-raised"
                  >
                    <span className="inline-flex items-center gap-1 font-mono text-xs text-ink-muted">
                      <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                      <span>Previous</span>
                    </span>
                    <span className="mt-1 text-sm font-semibold text-ink-primary group-hover:text-brand-primary">
                      {adjacent.prev.shortTitle}
                    </span>
                  </Link>
                ) : (
                  <div />
                )}

                {adjacent.next ? (
                  <Link
                    href={`/docs/${adjacent.next.slug}`}
                    prefetch={false}
                    className="group flex flex-col items-end rounded-sm border border-hairline bg-surface px-4 py-3 text-right transition-colors duration-150 hover:border-border-strong hover:bg-raised"
                  >
                    <span className="inline-flex items-center gap-1 font-mono text-xs text-ink-muted">
                      <span>Next</span>
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </span>
                    <span className="mt-1 text-sm font-semibold text-ink-primary group-hover:text-brand-primary">
                      {adjacent.next.shortTitle}
                    </span>
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </article>

        {/* Right table of contents */}
        {guide ? (
          <aside
            aria-label="On this page"
            className="hidden w-52 shrink-0 xl:block"
          >
            <div className="sticky top-24">
              <h3 className="mb-3 text-xs font-semibold text-ink-muted">
                On this page
              </h3>
              <ul className="space-y-2 border-l border-hairline">
                {guide.sections.map((section) => {
                  const isActive = activeSectionId === section.id;
                  return (
                    <li key={section.id}>
                      <a
                        href={`#${section.id}`}
                        className={`-ml-px block border-l-2 pl-3 text-xs leading-5 transition-colors duration-150 ${
                          isActive
                            ? 'border-brand-primary font-medium text-brand-primary'
                            : 'border-transparent text-ink-secondary hover:text-ink-primary'
                        }`}
                      >
                        {section.heading.replace(/`/g, '')}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>
        ) : null}
      </div>

      {/* Mobile navigation drawer */}
      {mobileNavOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Documentation menu"
        >
          <button
            type="button"
            aria-label="Close documentation menu backdrop"
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto border-r border-border-strong bg-surface p-4">
            <div className="mb-4 flex items-center justify-between border-b border-hairline pb-3">
              <span className="font-display text-sm font-semibold text-ink-primary">
                Zekko Docs
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close documentation menu"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xs border border-hairline bg-void text-ink-secondary hover:text-ink-primary"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {sidebarContent}
          </div>
        </div>
      ) : null}

      <DocsSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
