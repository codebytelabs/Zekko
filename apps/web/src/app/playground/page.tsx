// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata } from 'next';
import React from 'react';
import { PlaygroundShell } from '@/components/playground/PlaygroundShell';
import {
  DEFAULT_OG_IMAGE,
  JsonLd,
  buildWebApplicationSchema,
} from '@/components/seo/JsonLd';

const PAGE_TITLE = 'PQ Cryptographic Playground & Live Attack Lab';
const PAGE_DESCRIPTION =
  'Test six post-quantum and dual-curve hybrid schemes, simulate bit-flip, downgrade, and key-swap attacks, and benchmark browser WASM performance locally.';

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: '/playground' },
  openGraph: {
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    url: '/playground',
    images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: 'Zekko PQ Playground and Attack Lab' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${PAGE_TITLE} | Zekko`,
    description: PAGE_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function PlaygroundPage(): React.ReactElement {
  return (
    <>
      <JsonLd
        data={buildWebApplicationSchema({
          name: 'Zekko PQ Cryptographic Playground',
          description: PAGE_DESCRIPTION,
          pathname: '/playground',
          applicationCategory: 'SecurityApplication',
        })}
      />
      <PlaygroundShell />
    </>
  );
}
