// SPDX-License-Identifier: MIT OR Apache-2.0
import type { MetadataRoute } from 'next';
import { DOC_SLUGS } from '@/content/docs';
import { CONTENT_LAST_MODIFIED, absoluteUrl } from '@/components/seo/JsonLd';

interface StaticRouteConfig {
  readonly path: string;
  readonly changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
  readonly priority: number;
}

const STATIC_ROUTES: readonly StaticRouteConfig[] = [
  { path: '/', changeFrequency: 'weekly', priority: 1.0 },
  { path: '/wallet', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/playground', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/explorer', changeFrequency: 'hourly', priority: 0.85 },
  { path: '/swap', changeFrequency: 'daily', priority: 0.8 },
  { path: '/faucet', changeFrequency: 'daily', priority: 0.8 },
  { path: '/status', changeFrequency: 'hourly', priority: 0.8 },
  { path: '/docs', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/contribute', changeFrequency: 'monthly', priority: 0.7 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date(`${CONTENT_LAST_MODIFIED}T00:00:00Z`);

  const staticEntries: MetadataRoute.Sitemap = STATIC_ROUTES.map((route) => ({
    url: absoluteUrl(route.path),
    lastModified,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));

  const docEntries: MetadataRoute.Sitemap = DOC_SLUGS.map((slug) => ({
    url: absoluteUrl(`/docs/${slug}`),
    lastModified,
    changeFrequency: 'weekly',
    priority: 0.75,
  }));

  return [...staticEntries, ...docEntries];
}
