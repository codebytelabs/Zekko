// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REDIRECT_SUBDOMAIN_MAP,
  REWRITE_SUBDOMAIN_MAP,
  resolveSubdomainAction,
} from './subdomainRedirect.ts';

test('rewrites standalone read-only subdomains in place so subdomain stays in URL bar', () => {
  for (const [sub, prefix] of Object.entries(REWRITE_SUBDOMAIN_MAP)) {
    const host = `${sub}.zekko.network`;

    assert.deepEqual(resolveSubdomainAction(host, '/', ''), {
      kind: 'rewrite',
      pathname: prefix,
    });
    assert.deepEqual(resolveSubdomainAction(host, '/sub/item', '?tab=1'), {
      kind: 'rewrite',
      pathname: `${prefix}/sub/item`,
    });
    // Already-prefixed internal paths pass through without double-prefixing
    assert.equal(resolveSubdomainAction(host, prefix, ''), null);
    assert.equal(resolveSubdomainAction(host, `${prefix}/sub/item`, ''), null);
  }
});

test('explorer and docs subpaths rewrite cleanly and cross-section clicks route cleanly', () => {
  assert.deepEqual(
    resolveSubdomainAction('explorer.zekko.network', '/tx/abc123', '?tab=proof'),
    { kind: 'rewrite', pathname: '/explorer/tx/abc123' }
  );
  assert.deepEqual(
    resolveSubdomainAction('docs.zekko.network', '/cbom-scanner', ''),
    { kind: 'rewrite', pathname: '/docs/cbom-scanner' }
  );
  // Cross-section navigation from explorer -> wallet goes to canonical apex for shared Web Vault
  assert.deepEqual(
    resolveSubdomainAction('explorer.zekko.network', '/wallet', ''),
    { kind: 'redirect', location: 'https://zekko.network/wallet' }
  );
  // Cross-section navigation from explorer -> docs/cbom-scanner goes to docs.zekko.network
  assert.deepEqual(
    resolveSubdomainAction('explorer.zekko.network', '/docs/cbom-scanner', ''),
    { kind: 'redirect', location: 'https://docs.zekko.network/cbom-scanner' }
  );
  // RSC fetches are not cross-origin redirected
  assert.equal(
    resolveSubdomainAction('explorer.zekko.network', '/wallet', '?_rsc=1', true),
    null
  );
});

test('redirects stateful Web Vault subdomains (wallet, faucet, swap) to canonical origin', () => {
  for (const [sub, prefix] of Object.entries(REDIRECT_SUBDOMAIN_MAP)) {
    const host = `${sub}.zekko.network`;
    assert.deepEqual(resolveSubdomainAction(host, '/', ''), {
      kind: 'redirect',
      location: `https://zekko.network${prefix}`,
    });
    assert.deepEqual(resolveSubdomainAction(host, `${prefix}/settings`, '?v=1'), {
      kind: 'redirect',
      location: `https://zekko.network${prefix}/settings?v=1`,
    });
  }
});

test('normalizes hosts, ignores apex/localhost/preview, and bypasses internal paths', () => {
  assert.deepEqual(
    resolveSubdomainAction('EXPLORER.ZEKKO.NETWORK:443', '/', ''),
    { kind: 'rewrite', pathname: '/explorer' }
  );
  assert.equal(resolveSubdomainAction('zekko.network', '/', ''), null);
  assert.equal(resolveSubdomainAction('www.zekko.network', '/explorer', ''), null);
  assert.equal(resolveSubdomainAction('localhost:3000', '/explorer', ''), null);
  assert.equal(resolveSubdomainAction('zekko-web-teal.vercel.app', '/', ''), null);
  assert.equal(
    resolveSubdomainAction('explorer.zekko.network', '/_next/static/chunk.js', ''),
    null
  );
});
