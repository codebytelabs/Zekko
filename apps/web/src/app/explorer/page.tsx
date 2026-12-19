// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { ExplorerHomeClient } from '@/components/explorer/ExplorerHomeClient';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildWebApplicationSchema,
} from '@/components/seo/JsonLd';

const PAGE_TITLE = 'Block Explorer — Live PQ Testnet Transactions';
const PAGE_DESCRIPTION =
  'Explore live blocks, transfers, faucet drips, and AMM swaps on zekko-testnet-1 with local browser WebAssembly verification of FIPS 204 hybrid signatures.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: '/explorer' },
  openGraph: {
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    url: '/explorer',
    images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: 'Zekko Block Explorer' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function ExplorerPage(): React.ReactElement {
  return (
    <>
      <JsonLd
        data={buildWebApplicationSchema({
          name: 'Zekko Block Explorer',
          description: PAGE_DESCRIPTION,
          pathname: '/explorer',
          applicationCategory: 'UtilitiesApplication',
        })}
      />
      <ExplorerHomeClient />
    </>
  );
}
