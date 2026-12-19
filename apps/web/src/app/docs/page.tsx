// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, BookOpen, Clock, ExternalLink, Terminal } from 'lucide-react';
import { DOC_CATEGORIES, DOC_GUIDES, GITHUB_REPO_URL } from '@/content/docs';
import { AddTestnetCard } from '@/components/docs/AddTestnetCard';
import { DocsShell } from '@/components/docs/DocsShell';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildBreadcrumbListSchema,
} from '@/components/seo/JsonLd';

const PAGE_TITLE = 'Developer Documentation & PQ Protocol Guides';
const PAGE_DESCRIPTION =
  'Technical guides for pure-Rust NIST FIPS 204 ML-DSA signing, ZEKKO_ENV_V1 envelopes, @zekko/pq-sdk, zekko-scan CBOM scanning, and zekko-testnet-1 RPC.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: '/docs' },
  openGraph: {
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    url: '/docs',
    images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: 'Zekko Technical Documentation' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function DocsIndexPage(): React.ReactElement {
  return (
    <DocsShell>
      <JsonLd
        data={buildBreadcrumbListSchema([
          { name: 'Home', pathname: '/' },
          { name: 'Docs', pathname: '/docs' },
        ])}
      />
      <header className="border-b border-hairline pb-8">
        <div className="inline-flex items-center gap-2 rounded-xs border border-hairline bg-surface px-2.5 py-1 text-xs font-medium text-brand-primary">
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Zekko Technical Documentation</span>
        </div>

        <h1 className="mt-4 font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
          Build with Post-Quantum Hybrid Cryptography
        </h1>
        <p className="mt-3 max-w-2xl text-base leading-7 text-ink-secondary">
          Complete guides covering pure-Rust NIST FIPS 204 ML-DSA signing, the{' '}
          <code className="rounded-xs border border-hairline bg-surface px-1.5 py-0.5 font-mono text-sm text-brand-primary">
            ZEKKO_ENV_V1
          </code>{' '}
          wire format, browser WASM SDK, offline CycloneDX 1.6 CBOM scanning, and live{' '}
          <code className="rounded-xs border border-hairline bg-surface px-1.5 py-0.5 font-mono text-sm text-brand-primary">
            zekko-testnet-1
          </code>{' '}
          endpoints. Press <kbd className="rounded-xs border border-hairline bg-surface px-1.5 py-0.5 font-mono text-xs text-ink-primary">⌘K</kbd> or{' '}
          <kbd className="rounded-xs border border-hairline bg-surface px-1.5 py-0.5 font-mono text-xs text-ink-primary">/</kbd> anytime to search.
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/docs/quickstart"
            prefetch={false}
            className="inline-flex items-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
          >
            <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Start 5-Minute Quickstart</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-4 py-2.5 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-border-strong hover:bg-raised"
          >
            <span>Source on GitHub</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </header>

      <div className="mt-10 space-y-10">
        {DOC_CATEGORIES.map((category) => {
          const guides = DOC_GUIDES.filter((guide) => guide.category === category);
          return (
            <section key={category} aria-labelledby={`cat-${category}`}>
              <h2
                id={`cat-${category}`}
                className="text-sm font-semibold text-ink-secondary"
              >
                {category}
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                {guides.map((guide) => (
                  <Link
                    key={guide.slug}
                    href={`/docs/${guide.slug}`}
                    prefetch={false}
                    className="group flex flex-col justify-between rounded-sm border border-hairline bg-surface p-5 transition-colors duration-150 hover:border-border-strong hover:bg-raised"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-brand-primary">
                          /docs/{guide.slug}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-muted">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          <span>{guide.readingTime}</span>
                        </span>
                      </div>
                      <h3 className="mt-2 font-display text-lg font-semibold text-ink-primary group-hover:text-brand-primary">
                        {guide.title}
                      </h3>
                      <p className="mt-2 text-sm leading-6 text-ink-secondary">
                        {guide.summary}
                      </p>
                    </div>
                    <span className="mt-4 inline-flex items-center gap-1 font-mono text-xs font-medium text-ink-primary group-hover:text-brand-primary">
                      <span>Read guide</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      <section className="mt-12 border-t border-hairline pt-8" aria-labelledby="testnet-card-heading">
        <h2
          id="testnet-card-heading"
          className="font-display text-xl font-semibold text-ink-primary"
        >
          Public Testnet Connection Details
        </h2>
        <p className="mt-1 text-sm text-ink-secondary">
          One-click copy configuration for wallets, RPC clients, and local development nodes.
        </p>
        <AddTestnetCard />
      </section>
    </DocsShell>
  );
}
