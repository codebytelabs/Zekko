// SPDX-License-Identifier: MIT OR Apache-2.0

export const CANONICAL_ORIGIN = 'https://zekko.network';
const SUBDOMAIN_SUFFIX = '.zekko.network';

/**
 * Read-only standalone subdomains served in place via `NextResponse.rewrite`
 * so the branded subdomain stays in the browser address bar
 * (e.g. `https://explorer.zekko.network`, `https://docs.zekko.network`).
 */
export const REWRITE_SUBDOMAIN_MAP = {
  explorer: '/explorer',
  docs: '/docs',
  status: '/status',
  playground: '/playground',
} as const;

/**
 * Stateful Web Vault subdomains redirected (`308`) to canonical `zekko.network`
 * so `localStorage` (`zekko_web_vault_v1`, onboarding tour, theme) stays shared
 * across Wallet, Faucet, and Swap without disconnecting the user's vault.
 */
export const REDIRECT_SUBDOMAIN_MAP = {
  wallet: '/wallet',
  faucet: '/faucet',
  swap: '/swap',
} as const;

export const SUBDOMAIN_ROUTE_MAP = {
  ...REWRITE_SUBDOMAIN_MAP,
  ...REDIRECT_SUBDOMAIN_MAP,
} as const;

export type RewriteSubdomainKey = keyof typeof REWRITE_SUBDOMAIN_MAP;
export type RedirectSubdomainKey = keyof typeof REDIRECT_SUBDOMAIN_MAP;
export type SubdomainKey = keyof typeof SUBDOMAIN_ROUTE_MAP;

export type SubdomainAction =
  | { readonly kind: 'rewrite'; readonly pathname: string }
  | { readonly kind: 'redirect'; readonly location: string };

const BYPASS_EXACT_PATHS = new Set([
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
]);

const KNOWN_TOP_LEVEL_SECTIONS = new Set([
  '/explorer',
  '/docs',
  '/status',
  '/playground',
  '/wallet',
  '/faucet',
  '/swap',
  '/contribute',
]);

function normalizeHost(hostHeader: string | null): string | null {
  if (!hostHeader) return null;
  const firstEntry = hostHeader.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!firstEntry) return null;
  return firstEntry.replace(/:\d+$/, '');
}

function shouldBypassPath(pathname: string): boolean {
  return (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/api/') ||
    BYPASS_EXACT_PATHS.has(pathname)
  );
}

function normalizeQuery(search: string): string {
  if (!search || search === '?') return '';
  return search.startsWith('?') ? search : `?${search}`;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function firstPathSegment(pathname: string): string {
  const seg = pathname.split('/')[1] ?? '';
  return seg ? `/${seg}` : '/';
}

/**
 * Resolve how Next.js middleware should handle a request on a `*.zekko.network` host:
 * - Standalone read-only subdomains (`explorer`, `docs`, `status`, `playground`) rewrite
 *   in place so the branded subdomain remains visible in the browser URL bar.
 * - Cross-section document navigations from a standalone subdomain (e.g. clicking `/wallet`
 *   while on `explorer.zekko.network`) redirect to the canonical origin so Web Vault state
 *   is preserved cleanly.
 * - Stateful vault subdomains (`wallet`, `faucet`, `swap`) redirect (`308`) to
 *   `https://zekko.network/<section>...` to preserve one shared `localStorage` vault origin.
 */
export function resolveSubdomainAction(
  hostHeader: string | null,
  pathname: string,
  search: string,
  isRscRequest = false
): SubdomainAction | null {
  const host = normalizeHost(hostHeader);
  if (!host || !host.endsWith(SUBDOMAIN_SUFFIX)) {
    return null;
  }

  const subdomain = host.slice(0, -SUBDOMAIN_SUFFIX.length);
  if (!subdomain || subdomain.includes('.')) {
    return null;
  }

  const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  if (shouldBypassPath(normalizedPath)) {
    return null;
  }

  const query = normalizeQuery(search);

  // 1. Standalone read-only subdomains -> rewrite in place (keep subdomain in URL bar)
  if (Object.prototype.hasOwnProperty.call(REWRITE_SUBDOMAIN_MAP, subdomain)) {
    const prefix = REWRITE_SUBDOMAIN_MAP[subdomain as RewriteSubdomainKey];

    // Already under this subdomain's internal section prefix (e.g. /explorer/block/10)
    if (matchesPrefix(normalizedPath, prefix)) {
      return null;
    }

    // Navigating to another top-level app section while on a standalone subdomain
    const topSeg = firstPathSegment(normalizedPath);
    if (KNOWN_TOP_LEVEL_SECTIONS.has(topSeg) && topSeg !== prefix) {
      if (isRscRequest) {
        return null;
      }
      // If target section is itself a standalone subdomain, route cleanly to it
      for (const [key, mappedPrefix] of Object.entries(REWRITE_SUBDOMAIN_MAP)) {
        if (mappedPrefix === topSeg) {
          const rest = normalizedPath.slice(mappedPrefix.length) || '/';
          const targetPath = rest === '/' ? '' : rest;
          return {
            kind: 'redirect',
            location: `https://${key}${SUBDOMAIN_SUFFIX}${targetPath}${query}`,
          };
        }
      }
      // Otherwise (wallet, faucet, swap, contribute) route to canonical apex origin
      return {
        kind: 'redirect',
        location: `${CANONICAL_ORIGIN}${normalizedPath}${query}`,
      };
    }

    // Root or section-relative subpath (e.g. explorer.zekko.network/ -> /explorer,
    // explorer.zekko.network/tx/abc -> /explorer/tx/abc)
    const rewrittenPath =
      normalizedPath === '/' ? prefix : `${prefix}${normalizedPath}`;
    return {
      kind: 'rewrite',
      pathname: rewrittenPath,
    };
  }

  // 2. Stateful Web Vault subdomains -> 308 redirect to canonical apex origin
  if (Object.prototype.hasOwnProperty.call(REDIRECT_SUBDOMAIN_MAP, subdomain)) {
    const prefix = REDIRECT_SUBDOMAIN_MAP[subdomain as RedirectSubdomainKey];
    let targetPath: string;
    if (normalizedPath === '/') {
      targetPath = prefix;
    } else if (matchesPrefix(normalizedPath, prefix)) {
      targetPath = normalizedPath;
    } else {
      targetPath = `${prefix}${normalizedPath}`;
    }

    return {
      kind: 'redirect',
      location: `${CANONICAL_ORIGIN}${targetPath}${query}`,
    };
  }

  return null;
}

/** Backwards-compatible wrapper returning the redirect location when action is a redirect. */
export function resolveSubdomainRedirect(
  hostHeader: string | null,
  pathname: string,
  search: string
): string | null {
  const action = resolveSubdomainAction(hostHeader, pathname, search);
  return action?.kind === 'redirect' ? action.location : null;
}
