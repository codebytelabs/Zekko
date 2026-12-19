// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { SwapClient } from '@/components/swap/SwapClient';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildWebApplicationSchema,
} from '@/components/seo/JsonLd';

const PAGE_TITLE = 'Testnet AMM DEX Swap — Dual-Signed Execution';
const PAGE_DESCRIPTION =
  'Swap testnet tZKO, tUSDC, and tWBTC in constant-product AMM pools (x * y = k) using locally signed NIST FIPS 204 ML-DSA-65 hybrid signature envelopes.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: '/swap' },
  openGraph: {
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    url: '/swap',
    images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: 'Zekko Testnet AMM DEX Swap' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function SwapPage(): React.ReactElement {
  return (
    <>
      <JsonLd
        data={buildWebApplicationSchema({
          name: 'Zekko Testnet AMM DEX Swap',
          description: PAGE_DESCRIPTION,
          pathname: '/swap',
          applicationCategory: 'FinanceApplication',
        })}
      />
      <SwapClient />
    </>
  );
}
