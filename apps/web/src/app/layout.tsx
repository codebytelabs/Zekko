// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Metadata, Viewport } from 'next';
import {
  IBM_Plex_Mono,
  IBM_Plex_Sans,
  Space_Grotesk,
} from 'next/font/google';
import '@zekko/design-tokens/tokens.css';
import './globals.css';
import { AppProviders } from '@/components/layout/AppProviders';
import { Navbar } from '@/components/layout/Navbar';
import { OnboardingRail } from '@/components/layout/OnboardingRail';
import { Footer } from '@/components/layout/Footer';
import { WalletDrawer } from '@/components/layout/WalletDrawer';
import { DEFAULT_OG_IMAGE, SITE_URL } from '@/components/seo/JsonLd';

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-next-display',
  display: 'swap',
});

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-next-sans',
  display: 'swap',
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-next-mono',
  display: 'swap',
});

const DEFAULT_TITLE = 'Zekko — Post-Quantum Hybrid Custody & Public Testnet';
const DEFAULT_DESCRIPTION =
  'Pure-Rust dual-curve custody pairing Ed25519/secp256k1 with NIST FIPS 204 ML-DSA-65 on the live zekko-testnet-1 network with browser WASM verification.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: DEFAULT_TITLE,
    template: '%s | Zekko',
  },
  description: DEFAULT_DESCRIPTION,
  alternates: {
    canonical: '/',
  },
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icon-192.png', sizes: '192x192', type: 'image/png' }],
  },
  openGraph: {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    url: '/',
    siteName: 'Zekko',
    locale: 'en_US',
    images: [
      {
        url: DEFAULT_OG_IMAGE,
        width: 1200,
        height: 630,
        alt: 'Zekko Post-Quantum Hybrid Custody and Live PQ Testnet',
      },
    ],
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#06080B',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>): React.ReactElement {
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${spaceGrotesk.variable} ${ibmPlexSans.variable} ${ibmPlexMono.variable}`}
      suppressHydrationWarning
    >
      <body className="flex min-h-screen flex-col bg-void text-ink-primary antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-sm focus:bg-brand-primary focus:px-3 focus:py-2 focus:font-mono focus:text-xs focus:font-semibold focus:text-ink-on-brand"
        >
          Skip to main content
        </a>
        <AppProviders>
          <Navbar />
          <OnboardingRail />
          <main id="main-content" className="flex-1">
            {children}
          </main>
          <Footer />
          <WalletDrawer />
        </AppProviders>
      </body>
    </html>
  );
}
