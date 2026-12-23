// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { FaucetClient } from '@/components/faucet/FaucetClient';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildWebApplicationSchema,
} from '@/components/seo/JsonLd';

const PAGE_TITLE = 'Testnet Faucet — Claim ZKO & USDC Tokens';
const PAGE_DESCRIPTION =
  'Claim 1,000,000 ZKO and 5,000 USDC on zekko-testnet-1 to test NIST FIPS 204 ML-DSA-65 hybrid transfers, AMM swaps, and client-side WebAssembly verification.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: '/faucet' },
  openGraph: {
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    url: '/faucet',
    images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: 'Zekko Testnet Faucet' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function FaucetPage(): React.ReactElement {
  return (
    <>
      <JsonLd
        data={buildWebApplicationSchema({
          name: 'Zekko Testnet Faucet',
          description: PAGE_DESCRIPTION,
          pathname: '/faucet',
          applicationCategory: 'DeveloperApplication',
        })}
      />
      <FaucetClient />
    </>
  );
}
