// SPDX-License-Identifier: MIT OR Apache-2.0
import { NextResponse, type NextRequest } from 'next/server';
import { resolveSubdomainRedirect } from './lib/subdomainRedirect';

/**
 * Redirects branded `*.zekko.network` subdomains with a permanent 308 redirect
 * to their canonical `https://zekko.network/<prefix>...` route so all surfaces
 * share a single browser origin and localStorage namespace.
 */
export function middleware(request: NextRequest): NextResponse {
  const host =
    request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const target = resolveSubdomainRedirect(
    host,
    request.nextUrl.pathname,
    request.nextUrl.search
  );

  if (target !== null) {
    return NextResponse.redirect(target, 308);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|webp|ico|wasm|txt|xml)$).*)',
  ],
};
