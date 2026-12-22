// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';

/** Canonical origin for metadata, robots.txt, sitemap.xml, and JSON-LD. */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || 'https://zekko.network'
).replace(/\/+$/, '');

/** Canonical GitHub repository URL. */
export const GITHUB_REPO_URL = 'https://github.com/codebytelabs/Zekko';

/** Default OpenGraph / Twitter preview card path. */
export const DEFAULT_OG_IMAGE = '/og-card-1200x630.png';

/** Static release date matching the latest verified content update. */
export const CONTENT_LAST_MODIFIED = '2026-12-20';

/** Resolve a site-relative path to an absolute canonical URL. */
export function absoluteUrl(pathname: string): string {
  const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return normalized === '/' ? SITE_URL : `${SITE_URL}${normalized}`;
}

export type JsonLdData = Readonly<Record<string, unknown>>;

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

export interface BreadcrumbItem {
  readonly name: string;
  readonly pathname: string;
}

export interface WebApplicationSchemaInput {
  readonly name: string;
  readonly description: string;
  readonly pathname: string;
  readonly applicationCategory?: string;
}

export interface TechArticleSchemaInput {
  readonly headline: string;
  readonly description: string;
  readonly pathname: string;
  readonly articleSection?: string;
  readonly keywords?: readonly string[];
  readonly dateModified?: string;
}

/** Build Schema.org `Organization` JSON-LD for Zekko. */
export function buildOrganizationSchema(): JsonLdData {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: 'Zekko',
    url: SITE_URL,
    logo: {
      '@type': 'ImageObject',
      url: absoluteUrl('/icon-512.png'),
      width: 512,
      height: 512,
    },
    description:
      'Open-source offline cryptography inventory CLI (CycloneDX 1.6 CBOM & SARIF 2.1.0), browser WASM hybrid signature verification, and an optional public reference testnet built on pure-Rust NIST FIPS 204 ML-DSA.',
    parentOrganization: {
      '@type': 'Organization',
      name: 'Codebyte Labs',
      url: 'https://codebytelabs.com',
    },
    sameAs: [GITHUB_REPO_URL],
  };
}

/** Build Schema.org `SoftwareApplication` JSON-LD for Zekko PQ. */
export function buildSoftwareApplicationSchema(): JsonLdData {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    '@id': `${SITE_URL}/#software`,
    name: 'Zekko PQ',
    applicationCategory: 'SecurityApplication',
    operatingSystem: 'Linux, macOS, Windows, WebAssembly (Browser)',
    url: SITE_URL,
    codeRepository: GITHUB_REPO_URL,
    license: 'https://opensource.org/licenses/MIT',
    description:
      'Offline CycloneDX 1.6 CBOM & SARIF 2.1.0 repository scanner, pure-Rust NIST FIPS 204 ML-DSA-44/65/87 and dual-curve hybrid signature SDK (source preview), and zekko-testnet-1 public reference network. Independent audit pending.',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    publisher: {
      '@id': `${SITE_URL}/#organization`,
    },
  };
}

/** Build Schema.org `FAQPage` JSON-LD from factual question/answer pairs. */
export function buildFaqPageSchema(items: readonly FaqItem[]): JsonLdData {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}

/** Build Schema.org `WebApplication` JSON-LD for interactive testnet apps. */
export function buildWebApplicationSchema({
  name,
  description,
  pathname,
  applicationCategory = 'DeveloperApplication',
}: WebApplicationSchemaInput): JsonLdData {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name,
    description,
    url: absoluteUrl(pathname),
    applicationCategory,
    operatingSystem: 'Any (Modern Browser with WebAssembly)',
    browserRequirements: 'Requires WebAssembly and JavaScript support.',
    isAccessibleForFree: true,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    publisher: {
      '@id': `${SITE_URL}/#organization`,
    },
  };
}

/** Build Schema.org `TechArticle` JSON-LD for documentation guides. */
export function buildTechArticleSchema({
  headline,
  description,
  pathname,
  articleSection,
  keywords,
  dateModified = CONTENT_LAST_MODIFIED,
}: TechArticleSchemaInput): JsonLdData {
  const canonicalUrl = absoluteUrl(pathname);
  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline,
    description,
    url: canonicalUrl,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonicalUrl,
    },
    image: absoluteUrl(DEFAULT_OG_IMAGE),
    datePublished: CONTENT_LAST_MODIFIED,
    dateModified,
    ...(articleSection ? { articleSection } : {}),
    ...(keywords && keywords.length > 0 ? { keywords: keywords.join(', ') } : {}),
    author: {
      '@id': `${SITE_URL}/#organization`,
    },
    publisher: {
      '@id': `${SITE_URL}/#organization`,
    },
  };
}

/** Build Schema.org `BreadcrumbList` JSON-LD for hierarchical navigation. */
export function buildBreadcrumbListSchema(
  items: readonly BreadcrumbItem[]
): JsonLdData {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.pathname),
    })),
  };
}

interface JsonLdProps {
  /** Static, server-owned Schema.org JSON-LD payload. */
  data: JsonLdData;
}

/**
 * Safely renders a Schema.org JSON-LD `<script type="application/ld+json">` tag.
 * Escapes `<` characters to `\u003c` to prevent script-tag breakout.
 */
export function JsonLd({ data }: JsonLdProps): React.ReactElement {
  const serialized = JSON.stringify(data).replace(/</g, '\\u003c');
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serialized }}
    />
  );
}
