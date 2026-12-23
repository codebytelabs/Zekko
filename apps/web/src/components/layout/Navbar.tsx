// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Loader2, Menu, Moon, Sun, Wallet, X } from 'lucide-react';
import {
  formatAssetAmount,
  shortenZkAddress,
  useZekko,
} from '@zekko/provider';
import { useAppShell } from './AppProviders';
import { RpcSelector } from './RpcSelector';
import { formatGroupedDecimal } from '@/components/wallet/walletHelpers';
import {
  CANONICAL_ORIGIN,
  REWRITE_SUBDOMAIN_MAP,
  resolveSubdomainAction,
} from '@/lib/subdomainRedirect';

interface NavRoute {
  href: string;
  label: string;
}

const NAV_ROUTES: readonly NavRoute[] = [
  { href: '/docs/cbom-scanner', label: 'Scanner' },
  { href: '/playground', label: 'Playground' },
  { href: '/docs', label: 'Docs' },
  { href: '/#testnet', label: 'Testnet' },
  { href: '/explorer', label: 'Explorer' },
  { href: '/status', label: 'Status' },
  { href: '/contribute', label: 'Contribute' },
];

function handleSubdomainNav(
  ev: React.MouseEvent<HTMLAnchorElement>,
  href: string
): void {
  if (
    typeof window === 'undefined' ||
    ev.metaKey ||
    ev.ctrlKey ||
    ev.shiftKey ||
    ev.altKey ||
    ev.button !== 0
  ) {
    return;
  }
  const host = window.location.hostname.toLowerCase();
  if (!host.endsWith('.zekko.network') || host === 'www.zekko.network') {
    return;
  }
  if (href === '/' || href.startsWith('/#')) {
    ev.preventDefault();
    window.location.assign(`${CANONICAL_ORIGIN}${href}`);
    return;
  }
  const sub = host.slice(0, -'.zekko.network'.length);
  const currentPrefix = (REWRITE_SUBDOMAIN_MAP as Record<string, string>)[sub];
  if (currentPrefix && href === currentPrefix) {
    ev.preventDefault();
    window.location.assign('/');
    return;
  }
  const action = resolveSubdomainAction(host, href, '', false);
  if (action?.kind === 'redirect') {
    ev.preventDefault();
    window.location.assign(action.location);
  }
}

export function Navbar(): React.ReactElement {
  const pathname = usePathname();
  const { toggleTheme, openWalletDrawer } = useAppShell();
  const { account, balances, pendingTxs, lastConfirmedAnnouncement } = useZekko();
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  const pendingCount = pendingTxs.length;
  const liveAnnouncement =
    pendingCount > 0
      ? `${pendingCount} transaction${pendingCount === 1 ? '' : 's'} confirming on testnet.`
      : lastConfirmedAnnouncement;

  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-void">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            aria-label="Zekko home"
            onClick={(ev) => handleSubdomainNav(ev, '/')}
            className="inline-flex shrink-0 items-center rounded-xs py-1"
          >
            <img
              src="/zekko-lockup-dark.svg"
              alt="Zekko"
              width={144}
              height={32}
              loading="eager"
              decoding="sync"
              fetchPriority="high"
              className="zekko-logo-dark h-8 w-auto"
            />
            <img
              src="/zekko-lockup-light.svg"
              alt="Zekko"
              width={144}
              height={32}
              loading="eager"
              decoding="sync"
              fetchPriority="high"
              className="zekko-logo-light h-8 w-auto"
            />
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-1 xl:flex"
          >
            {NAV_ROUTES.map((route) => {
              const active =
                pathname === route.href ||
                (route.href !== '/' && pathname?.startsWith(`${route.href}/`));
              return (
                <Link
                  key={route.href}
                  href={route.href}
                  prefetch={false}
                  onClick={(ev) => handleSubdomainNav(ev, route.href)}
                  className={`rounded-sm px-2.5 py-1.5 text-sm font-medium transition-colors duration-150 ${
                    active
                      ? 'bg-raised text-brand-primary'
                      : 'text-ink-secondary hover:bg-surface hover:text-ink-primary'
                  }`}
                >
                  {route.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden sm:block">
            <RpcSelector />
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-hairline bg-surface text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary"
          >
            <Sun className="zekko-logo-dark h-4 w-4" aria-hidden="true" />
            <Moon className="zekko-logo-light h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={openWalletDrawer}
            className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-sm bg-brand-primary px-3 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
          >
            {pendingCount > 0 ? (
              <Loader2
                data-testid="pending-indicator"
                className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                aria-label={`${pendingCount} pending transaction${pendingCount === 1 ? '' : 's'}`}
              />
            ) : (
              <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            {account ? (
              <span className="tabular-nums">
                {shortenZkAddress(account.address, 6, 4)}{' '}
                <span className="hidden md:inline">
                  (
                  <span data-testid="nav-balance-zko">
                    {formatGroupedDecimal(formatAssetAmount(balances.ZKO, 'ZKO', 2))} ZKO
                  </span>
                  )
                </span>
              </span>
            ) : (
              <span>Connect Wallet</span>
            )}
          </button>

          <span className="sr-only" role="status" aria-live="polite">
            {liveAnnouncement}
          </span>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-controls="zekko-mobile-nav"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-hairline bg-surface text-ink-primary xl:hidden"
          >
            {mobileMenuOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <div
          id="zekko-mobile-nav"
          className="border-t border-hairline bg-surface px-4 py-4 xl:hidden"
        >
          <div className="mb-3 sm:hidden">
            <RpcSelector />
          </div>
          <nav
            aria-label="Mobile navigation"
            className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
          >
            {NAV_ROUTES.map((route) => {
              const active =
                pathname === route.href ||
                (route.href !== '/' && pathname?.startsWith(`${route.href}/`));
              return (
                <Link
                  key={route.href}
                  href={route.href}
                  prefetch={false}
                  onClick={(ev) => {
                    setMobileMenuOpen(false);
                    handleSubdomainNav(ev, route.href);
                  }}
                  className={`rounded-sm border px-3 py-2 text-sm font-medium ${
                    active
                      ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                      : 'border-hairline bg-void text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {route.label}
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </header>
  );
}
