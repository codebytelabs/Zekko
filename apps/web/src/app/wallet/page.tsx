// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import { WalletClient } from '@/components/wallet/WalletClient';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildWebApplicationSchema,
} from '@/components/seo/JsonLd';

const PAGE_TITLE = 'Post-Quantum Web Wallet & Local WASM Key Vault';
const PAGE_DESCRIPTION =
  'Create or import an Ed25519 or secp256k1 plus NIST FIPS 204 ML-DSA hybrid wallet locally in browser WASM and send dual-signed zekko-testnet-1 transfers.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: '/wallet' },
  openGraph: {
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    url: '/wallet',
    images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: 'Zekko Post-Quantum Web Wallet' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function WalletPage(): React.ReactElement {
  return (
    <>
      <JsonLd
        data={buildWebApplicationSchema({
          name: 'Zekko Post-Quantum Web Wallet',
          description: PAGE_DESCRIPTION,
          pathname: '/wallet',
          applicationCategory: 'FinanceApplication',
        })}
      />
      <WalletClient />
    </>
  );
}
