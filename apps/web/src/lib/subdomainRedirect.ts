// SPDX-License-Identifier: MIT OR Apache-2.0

/**
 * Canonical origin hosting all Zekko web surfaces so browser storage
 * (`zekko_web_vault_v1`, `zekko_onboarding_v1`, `zekko_theme_v1`) remains
 * shared across Wallet, Faucet, Swap, and Explorer.
 */
export const CANONICAL_ORIGIN = 'https://zekko.network';

const ZEKKO_DOMAIN_SUFFIX = '.zekko.network';

export const SUBDOMAIN_ROUTE_MAP = {
  explorer: '/explorer',
  wallet: '/wallet',
  faucet: '/faucet',
  swap: '/swap',
  docs: '/docs',
  status: '/status',
  playground: '/playground',
} as const;

type SubdomainKey = keyof typeof SUBDOMAIN_ROUTE_MAP;

const BYPASS_EXACT_PATHS = new Set<string>([
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
]);

function isBypassPath(pathname: string): boolean {
  return (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/api/') ||
    BYPASS_EXACT_PATHS.has(pathname)
  );
}

function isSubdomainKey(value: string): value is SubdomainKey {
  return Object.prototype.hasOwnProperty.call(SUBDOMAIN_ROUTE_MAP, value);
}

/**
 * Resolves a branded `*.zekko.network` request to its canonical
 * `https://zekko.network/<prefix>...` redirect target, or returns `null` when
 * the request should pass through untouched.
 */
export function resolveSubdomainRedirect(
  hostHeader: string | null,
  pathname: string,
  search: string
): string | null {
  if (!hostHeader) {
    return null;
  }

  const firstHost = hostHeader.split(',')[0]?.trim().toLowerCase() ?? '';
  const hostname = firstHost.replace(/:\d+$/, '');
  if (!hostname.endsWith(ZEKKO_DOMAIN_SUFFIX)) {
    return null;
  }

  const subdomain = hostname.slice(0, -ZEKKO_DOMAIN_SUFFIX.length);
  if (!isSubdomainKey(subdomain)) {
    return null;
  }

  const normalizedPath =
    pathname.length === 0
      ? '/'
      : pathname.startsWith('/')
        ? pathname
        : `/${pathname}`;

  if (isBypassPath(normalizedPath)) {
    return null;
  }

  const prefix = SUBDOMAIN_ROUTE_MAP[subdomain];
  let targetPath: string;
  if (normalizedPath === '/') {
    targetPath = prefix;
  } else if (
    normalizedPath === prefix ||
    normalizedPath.startsWith(`${prefix}/`)
  ) {
    targetPath = normalizedPath;
  } else {
    targetPath = `${prefix}${normalizedPath}`;
  }

  const normalizedSearch =
    search.length === 0 || search === '?'
      ? ''
      : search.startsWith('?')
        ? search
        : `?${search}`;

  return `${CANONICAL_ORIGIN}${targetPath}${normalizedSearch}`;
}
