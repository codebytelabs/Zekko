// SPDX-License-Identifier: MIT OR Apache-2.0
import { CORE_DOC_GUIDES } from './guides-core';
import { HONESTY_DOC_GUIDES } from './guides-honesty';
import { OPS_DOC_GUIDES } from './guides-ops';
import type { DocCategory, DocGuide, DocSearchHit, DocSlug } from './types';

export * from './types';
export * from './contribute';

export const DOC_GUIDES: readonly DocGuide[] = [
  ...CORE_DOC_GUIDES.slice(0, 1),
  ...HONESTY_DOC_GUIDES,
  ...CORE_DOC_GUIDES.slice(1),
  ...OPS_DOC_GUIDES,
];

export const DOC_SLUGS: readonly DocSlug[] = DOC_GUIDES.map((g) => g.slug);

export const DOC_CATEGORIES: readonly DocCategory[] = [
  'Getting Started',
  'Core Protocol & APIs',
  'Tooling & Security',
];

export function getDocGuide(slug: string): DocGuide | undefined {
  return DOC_GUIDES.find((guide) => guide.slug === slug);
}

export function getAdjacentGuides(slug: DocSlug): {
  prev: DocGuide | null;
  next: DocGuide | null;
} {
  const index = DOC_GUIDES.findIndex((g) => g.slug === slug);
  if (index === -1) {
    return { prev: null, next: null };
  }
  return {
    prev: index > 0 ? DOC_GUIDES[index - 1] ?? null : null,
    next: index < DOC_GUIDES.length - 1 ? DOC_GUIDES[index + 1] ?? null : null,
  };
}

function flattenBlockText(guide: DocGuide, sectionIndex: number): string {
  const section = guide.sections[sectionIndex];
  if (!section) return '';
  const parts: string[] = [];
  for (const block of section.blocks) {
    if (block.type === 'paragraph') {
      parts.push(block.text);
    } else if (block.type === 'callout') {
      parts.push(`${block.title} ${block.text}`);
    } else if (block.type === 'list') {
      parts.push(block.items.join(' '));
    } else if (block.type === 'table') {
      parts.push(block.headers.join(' '));
      for (const row of block.rows) {
        parts.push(row.join(' '));
      }
    } else if (block.type === 'code') {
      parts.push(block.filename ?? '');
      parts.push(block.code);
    } else if (block.type === 'add-testnet-card') {
      parts.push('zekko-testnet-2 RPC URL WebSocket chain id ZKO');
    }
  }
  return parts.join(' ');
}

function makeSnippet(text: string, query: string): string {
  const clean = text
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const idx = clean.toLowerCase().indexOf(query);
  if (idx === -1) {
    return clean.slice(0, 128) + (clean.length > 128 ? '...' : '');
  }
  const start = Math.max(0, idx - 42);
  const end = Math.min(clean.length, idx + query.length + 86);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < clean.length ? '...' : '';
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

export function searchDocs(rawQuery: string, limit = 16): DocSearchHit[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return DOC_GUIDES.map((guide) => ({
      slug: guide.slug,
      guideTitle: guide.title,
      category: guide.category,
      snippet: guide.summary,
    }));
  }

  const terms = query.split(/\s+/).filter(Boolean);
  const hits: Array<DocSearchHit & { score: number }> = [];

  for (const guide of DOC_GUIDES) {
    const titleLower = guide.title.toLowerCase();
    const summaryLower = guide.summary.toLowerCase();
    const keywordsLower = guide.keywords.join(' ').toLowerCase();
    const guideHaystack = `${titleLower} ${summaryLower} ${keywordsLower}`;

    let guideMatched = false;
    if (terms.every((t) => guideHaystack.includes(t))) {
      guideMatched = true;
      const score = titleLower.includes(query)
        ? 100
        : keywordsLower.includes(query)
          ? 85
          : 70;
      hits.push({
        slug: guide.slug,
        guideTitle: guide.title,
        category: guide.category,
        snippet: guide.summary,
        score,
      });
    }

    for (let i = 0; i < guide.sections.length; i += 1) {
      const section = guide.sections[i];
      if (!section) continue;
      const headingLower = section.heading.toLowerCase();
      const bodyText = flattenBlockText(guide, i);
      const bodyLower = bodyText.toLowerCase();
      const combined = `${headingLower} ${bodyLower} ${titleLower}`;

      if (!terms.every((t) => combined.includes(t))) continue;

      const headingMatch = headingLower.includes(query);
      const score = headingMatch ? 90 : guideMatched ? 45 : 60;
      hits.push({
        slug: guide.slug,
        guideTitle: guide.title,
        category: guide.category,
        sectionId: section.id,
        sectionHeading: section.heading,
        snippet: makeSnippet(bodyText || guide.summary, terms[0] ?? query),
        score,
      });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit).map(({ score: _score, ...hit }) => hit);
}
