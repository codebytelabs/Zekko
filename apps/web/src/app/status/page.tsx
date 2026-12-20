// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { StatusClient } from '@/components/status/StatusClient';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildWebApplicationSchema,
} from '@/components/seo/JsonLd';

const PAGE_TITLE = 'Testnet status';
const PAGE_DESCRIPTION =
  'Observed availability, last sample time, block height, confirmed demo transactions, and deployment identity for the zekko-testnet-1 public reference testnet. Audit pending.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: '/status' },
  openGraph: {
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    url: '/status',
    images: [
      {
        url: DEFAULT_OG_IMAGE,
        width: 1200,
        height: 630,
        alt: 'Zekko Testnet status and observed availability',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function StatusPage(): React.ReactElement {
  return (
    <>
      <JsonLd
        data={buildWebApplicationSchema({
          name: 'Zekko Testnet Status',
          description: PAGE_DESCRIPTION,
          pathname: '/status',
          applicationCategory: 'UtilitiesApplication',
        })}
      />
      <StatusClient />
    </>
  );
}
