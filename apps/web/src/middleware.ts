// SPDX-License-Identifier: MIT OR Apache-2.0
import { NextResponse, type NextRequest } from 'next/server';
import { resolveSubdomainAction } from './lib/subdomainRedirect';

export function middleware(request: NextRequest): NextResponse {
  const host =
    request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const isRscRequest =
    request.headers.get('rsc') === '1' ||
    request.nextUrl.searchParams.has('_rsc');

  const action = resolveSubdomainAction(
    host,
    request.nextUrl.pathname,
    request.nextUrl.search,
    isRscRequest
  );

  if (action?.kind === 'rewrite') {
    const url = request.nextUrl.clone();
    url.pathname = action.pathname;
    return NextResponse.rewrite(url);
  }

  if (action?.kind === 'redirect') {
    return NextResponse.redirect(action.location, 308);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|webp|ico|wasm|txt|xml)$).*)',
  ],
};
