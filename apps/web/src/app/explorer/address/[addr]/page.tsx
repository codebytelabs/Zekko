// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { AddressDetailClient } from '@/components/explorer/AddressDetailClient';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildBreadcrumbListSchema,
} from '@/components/seo/JsonLd';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ addr: string }>;
}): Promise<Metadata> {
  const { addr } = await params;
  const decoded = decodeURIComponent(addr);
  const short = decoded.length > 16 ? `${decoded.slice(0, 10)}...${decoded.slice(-6)}` : decoded;
  const canonicalPath = `/explorer/address/${encodeURIComponent(decoded)}`;
  const title = `Address ${short} — Explorer`;
  const description = `Balances, nonce, quantum exposure tier, and hybrid transaction history for ${decoded} on zekko-testnet-1.`;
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

export default async function AddressDetailPage({
  params,
}: {
  params: Promise<{ addr: string }>;
}): Promise<React.ReactElement> {
  const { addr } = await params;
  const decoded = decodeURIComponent(addr);
  const short = decoded.length > 16 ? `${decoded.slice(0, 10)}...${decoded.slice(-6)}` : decoded;
  return (
    <>
      <JsonLd
        data={buildBreadcrumbListSchema([
          { name: 'Home', pathname: '/' },
          { name: 'Explorer', pathname: '/explorer' },
          { name: `Address ${short}`, pathname: `/explorer/address/${encodeURIComponent(decoded)}` },
        ])}
      />
      <AddressDetailClient addressParam={addr} />
    </>
  );
}
