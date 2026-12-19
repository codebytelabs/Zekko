// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { StatusClient } from '@/components/status/StatusClient';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildWebApplicationSchema,
} from '@/components/seo/JsonLd';

const PAGE_TITLE = 'Network Status, Telemetry & ZKO Tokenomics';
const PAGE_DESCRIPTION =
  'Inspect live zekko-testnet-1 telemetry, WebSocket health, faucet treasury runway, AMM pool reserves, and the Kani-verified 21T ZKO halving schedule.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: '/status' },
  openGraph: {
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    url: '/status',
    images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: 'Zekko Network Status and Tokenomics' }],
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
          name: 'Zekko Network Status & Tokenomics',
          description: PAGE_DESCRIPTION,
          pathname: '/status',
          applicationCategory: 'UtilitiesApplication',
        })}
      />
      <StatusClient />
    </>
  );
}
