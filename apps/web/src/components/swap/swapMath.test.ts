// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SUPPORTED_POOLS,
  computeMinAmountOut,
  computeOfflineSwapQuote,
  formatBpsPercent,
  formatPriceImpactBps,
  formatSlippagePercent,
  normalizeRpcEndpoint,
  quoteMatchesKey,
  type ActiveQuoteRecord,
  type SwapQuoteKey,
} from './swapMath.ts';

void test('formatPriceImpactBps formats missing, zero, single, and nonzero integer bps honestly', () => {
  assert.equal(formatPriceImpactBps(null), '—');
  assert.equal(formatPriceImpactBps(undefined), '—');
  assert.equal(formatPriceImpactBps(Number.NaN), '—');
  assert.equal(formatPriceImpactBps(0), 'Under 0.01%');
  assert.equal(formatPriceImpactBps(0.9), 'Under 0.01%');
  assert.equal(formatPriceImpactBps(1), '0.01%');
  assert.equal(formatPriceImpactBps(10), '0.10%');
  assert.equal(formatPriceImpactBps(123), '1.23%');
  assert.equal(formatPriceImpactBps(10000), '100.00%');
});

void test('formatBpsPercent and formatSlippagePercent use exact integer arithmetic', () => {
  assert.equal(formatBpsPercent(0), '0.00%');
  assert.equal(formatBpsPercent(30), '0.30%');
  assert.equal(formatBpsPercent(215), '2.15%');
  assert.equal(formatSlippagePercent(50), '0.5%');
  assert.equal(formatSlippagePercent(100), '1.0%');
  assert.equal(formatSlippagePercent(200), '2.0%');
  assert.equal(formatSlippagePercent(125), '1.25%');
});

void test('quoteMatchesKey allows only matching live RPC quotes and rejects offline or mismatched records', () => {
  const key: SwapQuoteKey = {
    endpoint: normalizeRpcEndpoint('http://127.0.0.1:26657/'),
    poolId: 'tZKO-tUSDC',
    side: 'sell',
    amountInRaw: '10',
  };
  const baseQuote = {
    pool_id: 'tZKO-tUSDC',
    token_in: 'tZKO',
    token_out: 'tUSDC',
    amount_in: '10000000000000000000',
    amount_out: '49800000',
    fee_amount: '30000000000000000',
    fee_bps: 30,
    price_impact_bps: 0,
    min_amount_out_1pct: '49302000',
    reserve_in: '1000000000000000000000000',
    reserve_out: '5000000000000',
  };
  const liveRecord: ActiveQuoteRecord = {
    key,
    source: 'rpc',
    quote: baseQuote,
  };
  const offlineRecord: ActiveQuoteRecord = {
    key,
    source: 'offline',
    quote: baseQuote,
  };

  assert.equal(quoteMatchesKey(liveRecord, key, 'tZKO', 10000000000000000000n), true);
  assert.equal(quoteMatchesKey(offlineRecord, key, 'tZKO', 10000000000000000000n), false);
  assert.equal(quoteMatchesKey(null, key, 'tZKO', 10000000000000000000n), false);
  assert.equal(
    quoteMatchesKey(
      liveRecord,
      { ...key, endpoint: 'https://other.example' },
      'tZKO',
      10000000000000000000n
    ),
    false
  );
  assert.equal(
    quoteMatchesKey(liveRecord, { ...key, poolId: 'tZKO-tWBTC' }, 'tZKO', 10000000000000000000n),
    false
  );
  assert.equal(
    quoteMatchesKey(liveRecord, { ...key, side: 'buy' }, 'tUSDC', 10000000000000000000n),
    false
  );
  assert.equal(
    quoteMatchesKey(liveRecord, { ...key, amountInRaw: '20' }, 'tZKO', 20000000000000000000n),
    false
  );
  assert.equal(quoteMatchesKey(liveRecord, key, 'tZKO', 0n), false);
});

void test('computeOfflineSwapQuote floors sub-bps impact to 0 and keeps BigInt minOut exact', () => {
  const pool = {
    pool_id: 'tZKO-tUSDC',
    token_a: 'tZKO',
    token_b: 'tUSDC',
    reserve_a: '100000000000000000000000000',
    reserve_b: '500000000000000',
    fee_bps: 30,
    swap_count: 0,
    volume_a: '0',
    volume_b: '0',
  };
  const res = computeOfflineSwapQuote(pool, 'tZKO', 1000000000000000000n);
  assert.equal(res.error, null);
  assert.ok(res.quote);
  assert.equal(res.quote.price_impact_bps, 0);
  assert.equal(formatPriceImpactBps(res.quote.price_impact_bps), 'Under 0.01%');
  assert.equal(computeMinAmountOut(res.quote.amount_out, 100), (BigInt(res.quote.amount_out) * 9900n) / 10000n);
});

void test('SUPPORTED_POOLS defaults to tZKO/tUSDC and marks tZKO/tWBTC experimental', () => {
  assert.equal(SUPPORTED_POOLS[0]?.poolId, 'tZKO-tUSDC');
  assert.equal(SUPPORTED_POOLS[0]?.tier, 'default');
  assert.equal(SUPPORTED_POOLS[1]?.poolId, 'tZKO-tWBTC');
  assert.equal(SUPPORTED_POOLS[1]?.tier, 'experimental');
  assert.equal(SUPPORTED_POOLS[1]?.assetNote, 'Test asset · not BTC-backed');
});
