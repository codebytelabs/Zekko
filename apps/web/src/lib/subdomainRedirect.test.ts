// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SUBDOMAIN_ROUTE_MAP,
  resolveSubdomainRedirect,
} from './subdomainRedirect.ts';

void test('redirects all 7 branded subdomains at root, subpath, and already-prefixed subpath', () => {
  const entries = Object.entries(SUBDOMAIN_ROUTE_MAP);
  assert.equal(entries.length, 7);

  for (const [subdomain, prefix] of entries) {
    const host = `${subdomain}.zekko.network`;

    assert.equal(
      resolveSubdomainRedirect(host, '/', ''),
      `https://zekko.network${prefix}`
    );
    assert.equal(
      resolveSubdomainRedirect(host, '', ''),
      `https://zekko.network${prefix}`
    );
    assert.equal(
      resolveSubdomainRedirect(host, '/item/abc', ''),
      `https://zekko.network${prefix}/item/abc`
    );
    assert.equal(
      resolveSubdomainRedirect(host, prefix, ''),
      `https://zekko.network${prefix}`
    );
    assert.equal(
      resolveSubdomainRedirect(host, `${prefix}/item/abc`, ''),
      `https://zekko.network${prefix}/item/abc`
    );
    assert.equal(
      resolveSubdomainRedirect(host, '/item/abc', '?tab=ci&page=2'),
      `https://zekko.network${prefix}/item/abc?tab=ci&page=2`
    );
  }
});

void test('preserves explorer and docs canonical paths without double-prefixing', () => {
  assert.equal(
    resolveSubdomainRedirect('explorer.zekko.network', '/tx/abc', ''),
    'https://zekko.network/explorer/tx/abc'
  );
  assert.equal(
    resolveSubdomainRedirect('explorer.zekko.network', '/explorer/tx/abc', ''),
    'https://zekko.network/explorer/tx/abc'
  );
  assert.equal(
    resolveSubdomainRedirect('explorer.zekko.network', '/block/42', '?view=raw'),
    'https://zekko.network/explorer/block/42?view=raw'
  );
  assert.equal(
    resolveSubdomainRedirect('explorer.zekko.network', '/address/zko1abc', ''),
    'https://zekko.network/explorer/address/zko1abc'
  );
  assert.equal(
    resolveSubdomainRedirect('docs.zekko.network', '/cbom-scanner', '?tab=ci'),
    'https://zekko.network/docs/cbom-scanner?tab=ci'
  );
  assert.equal(
    resolveSubdomainRedirect('docs.zekko.network', '/docs/quickstart', ''),
    'https://zekko.network/docs/quickstart'
  );
  // Path sharing the prefix as a string without slash boundary is still prefixed.
  assert.equal(
    resolveSubdomainRedirect('explorer.zekko.network', '/explorer-v2', ''),
    'https://zekko.network/explorer/explorer-v2'
  );
});

void test('normalizes uppercase host headers, strips ports, and handles forwarded host lists', () => {
  assert.equal(
    resolveSubdomainRedirect('EXPLORER.ZEKKO.NETWORK:443', '/tx/0x1', '?lang=en'),
    'https://zekko.network/explorer/tx/0x1?lang=en'
  );
  assert.equal(
    resolveSubdomainRedirect('Docs.Zekko.Network:8443', '/quickstart', ''),
    'https://zekko.network/docs/quickstart'
  );
  assert.equal(
    resolveSubdomainRedirect(
      'WALLET.ZEKKO.NETWORK:443, proxy.internal',
      '/',
      ''
    ),
    'https://zekko.network/wallet'
  );
});

void test('returns null for canonical, preview, local, unknown, and empty hosts', () => {
  const passthroughHosts: Array<string | null> = [
    null,
    '',
    '   ',
    'zekko.network',
    'ZEKKO.NETWORK:443',
    'www.zekko.network',
    'localhost',
    'localhost:3000',
    '127.0.0.1:3000',
    'zekko-web-teal.vercel.app',
    'unknown.zekko.network',
    'api.zekko.network',
    'a.explorer.zekko.network',
    'constructor.zekko.network',
    'toString.zekko.network',
    'fake-zekko.network',
  ];

  for (const host of passthroughHosts) {
    assert.equal(resolveSubdomainRedirect(host, '/', ''), null, `host=${host}`);
    assert.equal(
      resolveSubdomainRedirect(host, '/tx/abc', '?q=1'),
      null,
      `host=${host}`
    );
  }
});

void test('skips internal, API, and static metadata paths even on mapped subdomains', () => {
  const skippedPaths = [
    '/_next/static/chunks/app.js',
    '/_next/image',
    '/api/health',
    '/api/rpc',
    '/favicon.ico',
    '/robots.txt',
    '/sitemap.xml',
  ];

  for (const path of skippedPaths) {
    assert.equal(
      resolveSubdomainRedirect('explorer.zekko.network', path, '?v=1'),
      null,
      `path=${path}`
    );
  }
});

void test('handles degenerate query strings cleanly', () => {
  assert.equal(
    resolveSubdomainRedirect('faucet.zekko.network', '/', '?'),
    'https://zekko.network/faucet'
  );
  assert.equal(
    resolveSubdomainRedirect('swap.zekko.network', '/', 'pair=ZKO-USDC'),
    'https://zekko.network/swap?pair=ZKO-USDC'
  );
});
