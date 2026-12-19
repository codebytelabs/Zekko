// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Clock } from 'lucide-react';
import { DOC_SLUGS, getDocGuide } from '@/content/docs';
import { DocContentRenderer } from '@/components/docs/DocContentRenderer';
import { DocsShell } from '@/components/docs/DocsShell';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildBreadcrumbListSchema,
  buildTechArticleSchema,
} from '@/components/seo/JsonLd';

interface DocPageProps {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams(): Array<{ slug: string }> {
  return DOC_SLUGS.map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: DocPageProps): Promise<Metadata> {
  const { slug } = await params;
  const guide = getDocGuide(slug);
  if (!guide) {
    return {
      title: 'Documentation Not Found',
    };
  }
  const canonicalPath = `/docs/${guide.slug}`;
  return {
    title: guide.title,
    description: guide.summary,
    alternates: { canonical: canonicalPath },
    openGraph: {
      title: `${guide.title} | Zekko`,
      description: guide.summary,
      url: canonicalPath,
      type: 'article',
      images: [
        {
          url: DEFAULT_OG_IMAGE,
          width: 1200,
          height: 630,
          alt: guide.title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${guide.title} | Zekko`,
      description: guide.summary,
      images: [DEFAULT_OG_IMAGE],
    },
  };
}

export default async function DocGuidePage({
  params,
}: DocPageProps): Promise<React.ReactElement> {
  const { slug } = await params;
  const guide = getDocGuide(slug);
  if (!guide) {
    notFound();
  }

  const canonicalPath = `/docs/${guide.slug}`;

  return (
    <DocsShell activeSlug={guide.slug} guide={guide}>
      <JsonLd
        data={buildTechArticleSchema({
          headline: guide.title,
          description: guide.summary,
          pathname: canonicalPath,
          articleSection: guide.category,
          keywords: guide.keywords,
        })}
      />
      <JsonLd
        data={buildBreadcrumbListSchema([
          { name: 'Home', pathname: '/' },
          { name: 'Docs', pathname: '/docs' },
          { name: guide.shortTitle, pathname: canonicalPath },
        ])}
      />
      <header className="mb-10 border-b border-hairline pb-6">
        <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
          <span className="rounded-xs border border-hairline bg-surface px-2 py-0.5 text-brand-primary">
            {guide.category}
          </span>
          <span className="inline-flex items-center gap-1 text-ink-muted">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{guide.readingTime}</span>
          </span>
        </div>

        <h1 className="mt-4 font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
          {guide.title}
        </h1>
        <p className="mt-3 text-base leading-7 text-ink-secondary">
          {guide.summary}
        </p>
      </header>

      <DocContentRenderer sections={guide.sections} />
    </DocsShell>
  );
}
