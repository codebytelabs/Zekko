// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { TxDetailClient } from '@/components/explorer/TxDetailClient';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildBreadcrumbListSchema,
} from '@/components/seo/JsonLd';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ txid: string }>;
}): Promise<Metadata> {
  const { txid } = await params;
  const short = txid.length > 14 ? `${txid.slice(0, 8)}...${txid.slice(-6)}` : txid;
  const canonicalPath = `/explorer/tx/${encodeURIComponent(txid)}`;
  const title = `Transaction ${short} — Explorer`;
  const description =
    'Inspect transaction details and re-verify NIST FIPS 204 ML-DSA-65 hybrid signature locally in browser WebAssembly.';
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

export default async function TxDetailPage({
  params,
}: {
  params: Promise<{ txid: string }>;
}): Promise<React.ReactElement> {
  const { txid } = await params;
  const short = txid.length > 14 ? `${txid.slice(0, 8)}...${txid.slice(-6)}` : txid;
  return (
    <>
      <JsonLd
        data={buildBreadcrumbListSchema([
          { name: 'Home', pathname: '/' },
          { name: 'Explorer', pathname: '/explorer' },
          { name: `Tx ${short}`, pathname: `/explorer/tx/${encodeURIComponent(txid)}` },
        ])}
      />
      <TxDetailClient txidParam={txid} />
    </>
  );
}
