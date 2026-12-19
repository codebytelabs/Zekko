// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { BlockDetailClient } from '@/components/explorer/BlockDetailClient';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildBreadcrumbListSchema,
} from '@/components/seo/JsonLd';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ height: string }>;
}): Promise<Metadata> {
  const { height } = await params;
  const canonicalPath = `/explorer/block/${encodeURIComponent(height)}`;
  const title = `Block #${height} — Explorer`;
  const description = `Inspect block #${height} state root, reward, and post-quantum hybrid transactions on zekko-testnet-1.`;
  return {
    title,
    description,
    alternates: { canonical: canonicalPath },
    openGraph: {
      title: `${title} | Zekko`,
      description,
      url: canonicalPath,
      images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | Zekko`,
      description,
      images: [DEFAULT_OG_IMAGE],
    },
  };
}

export default async function BlockDetailPage({
  params,
}: {
  params: Promise<{ height: string }>;
}): Promise<React.ReactElement> {
  const { height } = await params;
  return (
    <>
      <JsonLd
        data={buildBreadcrumbListSchema([
          { name: 'Home', pathname: '/' },
          { name: 'Explorer', pathname: '/explorer' },
          { name: `Block #${height}`, pathname: `/explorer/block/${encodeURIComponent(height)}` },
        ])}
      />
      <BlockDetailClient heightParam={height} />
    </>
  );
}
