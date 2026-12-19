// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { ContributeHub } from '@/components/docs/ContributeHub';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildBreadcrumbListSchema,
} from '@/components/seo/JsonLd';

const PAGE_TITLE = 'Contribute — Zekko PQ Open Source Developer Hub';
const PAGE_DESCRIPTION =
  'Contribute to Zekko PQ and zekko-testnet-1: GitHub links, crate ownership matrix, CI verification gates, contribution tracks, and security disclosure.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: '/contribute' },
  openGraph: {
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    url: '/contribute',
    images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: 'Contribute to Zekko PQ' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function ContributePage(): React.ReactElement {
  return (
    <>
      <JsonLd
        data={buildBreadcrumbListSchema([
          { name: 'Home', pathname: '/' },
          { name: 'Contribute', pathname: '/contribute' },
        ])}
      />
      <ContributeHub />
    </>
  );
}
