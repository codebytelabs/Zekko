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
    poolId: 'ZKO-USDC',
    side: 'sell',
    amountInRaw: '10',
  };
  const baseQuote = {
    pool_id: 'ZKO-USDC',
    token_in: 'ZKO',
    token_out: 'USDC',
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

  assert.equal(quoteMatchesKey(liveRecord, key, 'ZKO', 10000000000000000000n), true);
  assert.equal(quoteMatchesKey(offlineRecord, key, 'ZKO', 10000000000000000000n), false);
  assert.equal(quoteMatchesKey(null, key, 'ZKO', 10000000000000000000n), false);
  assert.equal(
    quoteMatchesKey(
      liveRecord,
      { ...key, endpoint: 'https://other.example' },
      'ZKO',
      10000000000000000000n
    ),
    false
  );
  assert.equal(
    quoteMatchesKey(liveRecord, { ...key, poolId: 'ZKO-WBTC' }, 'ZKO', 10000000000000000000n),
    false
  );
  assert.equal(
    quoteMatchesKey(liveRecord, { ...key, side: 'buy' }, 'USDC', 10000000000000000000n),
    false
  );
  assert.equal(
    quoteMatchesKey(liveRecord, { ...key, amountInRaw: '20' }, 'ZKO', 20000000000000000000n),
    false
  );
  assert.equal(quoteMatchesKey(liveRecord, key, 'ZKO', 0n), false);
});

void test('computeOfflineSwapQuote floors sub-bps impact to 0 and keeps BigInt minOut exact', () => {
  const pool = {
    pool_id: 'ZKO-USDC',
    token_a: 'ZKO',
    token_b: 'USDC',
    reserve_a: '100000000000000000000000000',
    reserve_b: '500000000000000',
    fee_bps: 30,
    swap_count: 0,
    volume_a: '0',
    volume_b: '0',
  };
  const res = computeOfflineSwapQuote(pool, 'ZKO', 1000000000000000000n);
  assert.equal(res.error, null);
  assert.ok(res.quote);
  assert.equal(res.quote.price_impact_bps, 0);
  assert.equal(formatPriceImpactBps(res.quote.price_impact_bps), 'Under 0.01%');
  assert.equal(computeMinAmountOut(res.quote.amount_out, 100), (BigInt(res.quote.amount_out) * 9900n) / 10000n);
});

void test('computeOfflineSwapQuote handles 500M ZKO / 2.5M USDC pool and 1M ZKO swap with exact BigInt math', () => {
  const pool = {
    pool_id: 'ZKO-USDC',
    token_a: 'ZKO',
    token_b: 'USDC',
    reserve_a: '500000000000000000000000000',
    reserve_b: '2500000000000',
    fee_bps: 30,
    swap_count: 0,
    volume_a: '0',
    volume_b: '0',
  };
  const amountIn = 1_000_000n * 1_000_000_000_000_000_000n;
  const res = computeOfflineSwapQuote(pool, 'ZKO', amountIn);
  assert.equal(res.error, null);
  assert.ok(res.quote);
  const feeAmount = (amountIn * 30n) / 10_000n;
  const amountInAfterFee = amountIn - feeAmount;
  const expectedOut =
    (amountInAfterFee * 2_500_000_000_000n) /
    (500_000_000_000_000_000_000_000_000n + amountInAfterFee);
  assert.equal(res.quote.fee_amount, feeAmount.toString());
  assert.equal(res.quote.amount_out, expectedOut.toString());
  assert.equal(res.quote.price_impact_bps, 19);
  assert.equal(formatPriceImpactBps(res.quote.price_impact_bps), '0.19%');
  assert.equal(computeMinAmountOut(res.quote.amount_out, 100), (expectedOut * 9900n) / 10_000n);
});

void test('SUPPORTED_POOLS defaults to ZKO/USDC and marks ZKO/WBTC experimental', () => {
  assert.equal(SUPPORTED_POOLS[0]?.poolId, 'ZKO-USDC');
  assert.equal(SUPPORTED_POOLS[0]?.tier, 'default');
  assert.equal(SUPPORTED_POOLS[1]?.poolId, 'ZKO-WBTC');
  assert.equal(SUPPORTED_POOLS[1]?.tier, 'experimental');
  assert.equal(SUPPORTED_POOLS[1]?.assetNote, 'Test asset · not BTC-backed');
});
