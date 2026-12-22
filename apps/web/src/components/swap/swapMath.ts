// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  ASSET_DECIMALS,
  ZEKKO_MIN_TX_FEE_ZEK,
  formatAssetAmount,
  parseAssetAmount,
  type AmmPoolState,
  type SwapQuoteResponse,
  type TestnetAsset,
} from '@zekko/provider';

export type SupportedPoolId = 'ZKO-USDC' | 'ZKO-WBTC';
export type PoolTier = 'default' | 'experimental';
export type SwapSide = 'buy' | 'sell';

export interface PoolPairConfig {
  readonly poolId: SupportedPoolId;
  readonly label: string;
  readonly tokenA: TestnetAsset;
  readonly tokenB: TestnetAsset;
  readonly description: string;
  readonly tier: PoolTier;
  readonly badgeLabel?: string;
  readonly assetNote?: string;
}

export const SUPPORTED_POOLS: readonly PoolPairConfig[] = [
  {
    poolId: 'ZKO-USDC',
    label: 'ZKO / USDC',
    tokenA: 'ZKO',
    tokenB: 'USDC',
    description: 'Default testnet stablecoin pair',
    tier: 'default',
  },
  {
    poolId: 'ZKO-WBTC',
    label: 'ZKO / WBTC',
    tokenA: 'ZKO',
    tokenB: 'WBTC',
    description: 'Experimental testnet wrapped Bitcoin pair',
    tier: 'experimental',
    badgeLabel: 'Experimental',
    assetNote: 'Test asset · not BTC-backed',
  },
] as const;

export const SLIPPAGE_OPTIONS_BPS: readonly number[] = [50, 100, 200] as const;

export const ASSET_META: Readonly<
  Record<
    TestnetAsset,
    {
      readonly name: string;
      readonly symbol: TestnetAsset;
      readonly displayMaxDecimals: number;
      readonly glyph: string;
    }
  >
> = {
  ZKO: {
    name: 'Testnet Zekko',
    symbol: 'ZKO',
    displayMaxDecimals: 6,
    glyph: 'Z',
  },
  USDC: {
    name: 'Testnet USD Coin (not USD-backed)',
    symbol: 'USDC',
    displayMaxDecimals: 6,
    glyph: '$',
  },
  WBTC: {
    name: 'Testnet Wrapped BTC (not BTC-backed)',
    symbol: 'WBTC',
    displayMaxDecimals: 8,
    glyph: 'B',
  },
};

export function isTestnetAsset(value: string): value is TestnetAsset {
  return value === 'ZKO' || value === 'USDC' || value === 'WBTC';
}

export function isSupportedPoolId(value: string): value is SupportedPoolId {
  return value === 'ZKO-USDC' || value === 'ZKO-WBTC';
}

/** Normalize an RPC endpoint URL for strict quote key matching. */
export function normalizeRpcEndpoint(rpcUrl: string): string {
  return rpcUrl.trim().replace(/\/+$/, '');
}

export interface SwapQuoteKey {
  readonly endpoint: string;
  readonly poolId: SupportedPoolId;
  readonly side: SwapSide;
  readonly amountInRaw: string;
}

export interface ActiveQuoteRecord {
  readonly key: SwapQuoteKey;
  readonly source: 'rpc' | 'offline';
  readonly quote: SwapQuoteResponse;
}

/** Compare two quote keys field-by-field. */
export function isSameQuoteKey(a: SwapQuoteKey, b: SwapQuoteKey): boolean {
  return (
    a.endpoint === b.endpoint &&
    a.poolId === b.poolId &&
    a.side === b.side &&
    a.amountInRaw === b.amountInRaw
  );
}

/** Return true iff `active` is a live RPC quote strictly matching the current trade parameters. */
export function quoteMatchesKey(
  active: ActiveQuoteRecord | null,
  expected: SwapQuoteKey,
  expectedTokenIn: TestnetAsset,
  expectedAmountInBase: bigint | null
): boolean {
  if (!active || active.source !== 'rpc' || expectedAmountInBase === null || expectedAmountInBase <= 0n) {
    return false;
  }
  return (
    isSameQuoteKey(active.key, expected) &&
    active.quote.pool_id === expected.poolId &&
    active.quote.token_in === expectedTokenIn &&
    active.quote.amount_in === expectedAmountInBase.toString()
  );
}

export function getPoolConfig(poolId: SupportedPoolId): PoolPairConfig {
  return SUPPORTED_POOLS[0]!.poolId === poolId
    ? SUPPORTED_POOLS[0]!
    : SUPPORTED_POOLS[1]!;
}

/** Safely parse an unsigned decimal base-unit string into `BigInt`. */
export function safeParseBaseUnits(raw: string | undefined | null): bigint {
  if (!raw) return 0n;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0n;
  return BigInt(trimmed);
}

/** Compute exact `min_amount_out` from integer `amountOut` and `slippageBps` (`10,000 bps = 100%`). */
export function computeMinAmountOut(
  amountOutBaseUnits: string | bigint,
  slippageBps: number
): bigint {
  const out =
    typeof amountOutBaseUnits === 'bigint'
      ? amountOutBaseUnits
      : safeParseBaseUnits(amountOutBaseUnits);
  const clampedBps = Math.max(0, Math.min(9_999, Math.trunc(slippageBps)));
  return (out * BigInt(10_000 - clampedBps)) / 10_000n;
}

/** Compute maximum spendable balance for `tokenIn`, reserving `0.001 ZKO` gas fee when spending `ZKO`. */
export function computeMaxSpendable(
  rawBalance: string | bigint,
  tokenIn: TestnetAsset
): bigint {
  const balance =
    typeof rawBalance === 'bigint' ? rawBalance : safeParseBaseUnits(rawBalance);
  if (tokenIn !== 'ZKO') {
    return balance;
  }
  return balance > ZEKKO_MIN_TX_FEE_ZEK ? balance - ZEKKO_MIN_TX_FEE_ZEK : 0n;
}

/** Format basis points as exact percentage string using integer math (e.g., `30` -> `0.30%`, `215` -> `2.15%`). */
export function formatBpsPercent(bps: number): string {
  if (!Number.isFinite(bps)) return '0.00%';
  const intBps = BigInt(Math.max(0, Math.round(bps)));
  const whole = intBps / 100n;
  const frac = (intBps % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${frac}%`;
}

/**
 * Format integer pool price impact in basis points without floating-point division.
 * - Missing/non-finite (`null` / `undefined`) -> `'—'`
 * - Floored `0` bps (sub-basis-point impact on nonzero input) -> `'Under 0.01%'`
 * - `1` bps -> `'0.01%'`
 * - `123` bps -> `'1.23%'`
 */
export function formatPriceImpactBps(
  bps: number | null | undefined
): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) {
    return '—';
  }
  const floored = Math.floor(bps);
  if (floored <= 0) {
    return 'Under 0.01%';
  }
  const intBps = BigInt(floored);
  const whole = intBps / 100n;
  const frac = (intBps % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${frac}%`;
}

/** Format slippage tolerance basis points as a concise decimal percentage using integer math. */
export function formatSlippagePercent(bps: number): string {
  if (!Number.isFinite(bps)) return '0.0%';
  const intBps = BigInt(Math.max(0, Math.trunc(bps)));
  const whole = intBps / 100n;
  const rem = intBps % 100n;
  if (rem % 10n === 0n) {
    return `${whole.toString()}.${(rem / 10n).toString()}%`;
  }
  return `${whole.toString()}.${rem.toString().padStart(2, '0')}%`;
}

/** Insert thousands grouping separators into a decimal string without floating-point rounding. */
export function addThousandsSeparators(decimalStr: string): string {
  const [wholeRaw = '0', frac] = decimalStr.split('.');
  const whole = wholeRaw.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac !== undefined && frac.length > 0 ? `${whole}.${frac}` : whole;
}

/** Format integer base units with grouping separators and asset-appropriate fractional precision. */
export function formatDisplayAmount(
  baseUnits: string | bigint,
  asset: string,
  maxFractionDigits?: number
): string {
  if (!isTestnetAsset(asset)) {
    return typeof baseUnits === 'bigint' ? baseUnits.toString() : baseUnits;
  }
  const decimals = maxFractionDigits ?? ASSET_META[asset].displayMaxDecimals;
  try {
    return addThousandsSeparators(formatAssetAmount(baseUnits, asset, decimals));
  } catch {
    return '0';
  }
}

/** Format a decimal spot price string cleanly, trimming unnecessary trailing zeros. */
export function formatSpotPriceString(rawPrice: string | undefined): string {
  if (!rawPrice) return '—';
  const trimmed = rawPrice.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return '—';
  const [wholeRaw = '0', fracRaw = ''] = trimmed.split('.');
  const frac = fracRaw.replace(/0+$/, '');
  const whole = wholeRaw.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac.length > 0 ? `${whole}.${frac}` : whole;
}

/**
 * Compute exact fixed-point ratio `(num / 10^numDec) / (den / 10^denDec)` using pure `BigInt` math.
 * Used for spot and execution rate display without floating-point precision loss.
 */
export function computeRateString(
  numeratorBase: bigint,
  numeratorAsset: TestnetAsset,
  denominatorBase: bigint,
  denominatorAsset: TestnetAsset,
  fracDigits = 8
): string {
  if (numeratorBase <= 0n || denominatorBase <= 0n) {
    return '0';
  }
  const numDec = ASSET_DECIMALS[numeratorAsset];
  const denDec = ASSET_DECIMALS[denominatorAsset];

  let num = numeratorBase;
  let den = denominatorBase;
  const numPow = denDec + fracDigits;
  const denPow = numDec;

  if (numPow >= denPow) {
    num *= 10n ** BigInt(numPow - denPow);
  } else {
    den *= 10n ** BigInt(denPow - numPow);
  }

  const scaled = num / den;
  const divisor = 10n ** BigInt(fracDigits);
  const whole = scaled / divisor;
  const frac = (scaled % divisor).toString().padStart(fracDigits, '0').replace(/0+$/, '');
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac.length > 0 ? `${wholeFormatted}.${frac}` : wholeFormatted;
}

/** Derive human-readable spot price of `1 tokenIn` in `tokenOut` from an `AmmPoolState`. */
export function getPoolSpotRateForDirection(
  pool: AmmPoolState | undefined,
  tokenIn: TestnetAsset,
  tokenOut: TestnetAsset
): string {
  if (!pool) return '—';
  if (pool.token_a === tokenIn && pool.token_b === tokenOut) {
    if (pool.spot_price_b_per_a) {
      return formatSpotPriceString(pool.spot_price_b_per_a);
    }
    return computeRateString(
      safeParseBaseUnits(pool.reserve_b),
      tokenOut,
      safeParseBaseUnits(pool.reserve_a),
      tokenIn
    );
  }
  if (pool.token_b === tokenIn && pool.token_a === tokenOut) {
    if (pool.spot_price_a_per_b) {
      return formatSpotPriceString(pool.spot_price_a_per_b);
    }
    return computeRateString(
      safeParseBaseUnits(pool.reserve_a),
      tokenOut,
      safeParseBaseUnits(pool.reserve_b),
      tokenIn
    );
  }
  return '—';
}

export interface ParsedInputResult {
  readonly baseUnits: bigint | null;
  readonly error: string | null;
}

/** Validate user-entered decimal input against asset precision rules. */
export function parseSwapInput(
  rawInput: string,
  asset: TestnetAsset
): ParsedInputResult {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return { baseUnits: null, error: null };
  }
  if (!/^\d*(?:\.\d*)?$/.test(trimmed) || trimmed === '.') {
    return {
      baseUnits: null,
      error: 'Enter a positive numeric amount (digits and a single decimal point).',
    };
  }
  const normalized = trimmed.startsWith('.') ? `0${trimmed}` : trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed;
  if (normalized.length === 0) {
    return { baseUnits: null, error: null };
  }
  const decimals = ASSET_DECIMALS[asset];
  const [, fracPart = ''] = normalized.split('.');
  if (fracPart.length > decimals) {
    return {
      baseUnits: null,
      error: `${asset} supports up to ${decimals} decimal places.`,
    };
  }
  try {
    const parsed = parseAssetAmount(normalized, asset);
    if (parsed <= 0n) {
      return { baseUnits: 0n, error: 'Amount must be greater than zero.' };
    }
    return { baseUnits: parsed, error: null };
  } catch (err) {
    return {
      baseUnits: null,
      error: err instanceof Error ? err.message : 'Invalid amount format.',
    };
  }
}

/** Format a UNIX timestamp (seconds) into a short readable relative time label. */
export function formatRelativeTime(timestampUnix: number, nowMs: number): string {
  const diffSecs = Math.max(0, Math.floor(nowMs / 1000) - timestampUnix);
  if (diffSecs < 60) return `${diffSecs}s ago`;
  const diffMins = Math.floor(diffSecs / 60);
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

/** Truncate a transaction ID cleanly while keeping start and end entropy visible. */
export function shortenTxId(txId: string, head = 10, tail = 8): string {
  const clean = txId.trim();
  if (clean.length <= head + tail + 3) return clean;
  return `${clean.slice(0, head)}...${clean.slice(-tail)}`;
}

/** Return true when a swap submission error indicates a stale quote, slippage refusal, or expired intent. */
export function isStaleQuoteError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  return (
    lower.includes('slippage') ||
    lower.includes('stale') ||
    lower.includes('expired') ||
    lower.includes('quote')
  );
}

/** Translate raw RPC, network, or wallet errors into clear actionable user feedback. */
export function toActionableSwapError(error: unknown, rpcUrl: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('abort') ||
    lower.includes('econnrefused') ||
    lower.includes('load failed')
  ) {
    return `Unable to reach testnet RPC at ${rpcUrl}. Check that the node is online or switch RPC endpoint in the header.`;
  }
  if (lower.includes('slippage') || lower.includes('stale')) {
    return 'Quote went stale or slippage limit was exceeded before execution. Refresh the quote and review minimum received before signing again.';
  }
  if (lower.includes('insufficient')) {
    return `${raw}. Claim additional test tokens at /faucet or lower your swap amount.`;
  }
  if (lower.includes('too small') || lower.includes('zero')) {
    return 'Swap amount is too small after the 0.30% LP fee. Increase the input amount.';
  }
  if (lower.includes('liquidity')) {
    return 'Requested swap exceeds available pool liquidity. Try a smaller input amount.';
  }
  if (lower.includes('locked') || lower.includes('no wallet')) {
    return 'Wallet is locked or disconnected. Open the Wallet Drawer to unlock and sign locally.';
  }
  if (lower.includes('expired')) {
    return 'Signed swap intent expired before submission. Refresh the quote to sign a fresh FIPS 204 intent.';
  }
  return raw;
}

export interface OfflineQuoteResult {
  readonly quote: SwapQuoteResponse | null;
  readonly error: string | null;
}

const BPS_DENOMINATOR = 10_000n;

/**
 * Deterministic constant-product AMM (`x * y = k`) quote preview using pure `BigInt` math.
 * Mirrors `crates/zekko-testnet-node/src/amm.rs` bit-for-bit for offline fallback previews.
 */
export function computeOfflineSwapQuote(
  pool: AmmPoolState,
  tokenIn: TestnetAsset,
  amountIn: bigint
): OfflineQuoteResult {
  if (amountIn <= 0n) {
    return { quote: null, error: 'Amount must be greater than zero.' };
  }

  const reserveA = safeParseBaseUnits(pool.reserve_a);
  const reserveB = safeParseBaseUnits(pool.reserve_b);

  let tokenOut: string;
  let reserveIn: bigint;
  let reserveOut: bigint;

  if (pool.token_a === tokenIn) {
    tokenOut = pool.token_b;
    reserveIn = reserveA;
    reserveOut = reserveB;
  } else if (pool.token_b === tokenIn) {
    tokenOut = pool.token_a;
    reserveIn = reserveB;
    reserveOut = reserveA;
  } else {
    return {
      quote: null,
      error: `Asset ${tokenIn} is not part of pool ${pool.pool_id}.`,
    };
  }

  if (reserveIn <= 0n || reserveOut <= 0n) {
    return {
      quote: null,
      error: `Pool ${pool.pool_id} has zero available liquidity.`,
    };
  }

  const feeBps = BigInt(Math.max(0, Math.trunc(pool.fee_bps)));
  if (feeBps >= BPS_DENOMINATOR) {
    return { quote: null, error: 'Invalid pool fee configuration.' };
  }

  const feeAmount = (amountIn * feeBps) / BPS_DENOMINATOR;
  const amountInAfterFee = amountIn - feeAmount;
  if (amountInAfterFee <= 0n) {
    return {
      quote: null,
      error: 'Swap amount is too small after the 0.30% LP fee. Increase the input amount.',
    };
  }

  const denominator = reserveIn + amountInAfterFee;
  const amountOut = (amountInAfterFee * reserveOut) / denominator;
  if (amountOut <= 0n || amountOut >= reserveOut) {
    return {
      quote: null,
      error: 'Requested swap exceeds available pool liquidity. Try a smaller input amount.',
    };
  }

  const impactBpsRaw = (amountInAfterFee * BPS_DENOMINATOR) / denominator;
  const priceImpactBps = Number(
    impactBpsRaw > BPS_DENOMINATOR ? BPS_DENOMINATOR : impactBpsRaw
  );
  const minAmountOut1Pct = (amountOut * 99n) / 100n;

  return {
    quote: {
      pool_id: pool.pool_id,
      token_in: tokenIn,
      token_out: tokenOut,
      amount_in: amountIn.toString(),
      amount_out: amountOut.toString(),
      fee_amount: feeAmount.toString(),
      fee_bps: Number(feeBps),
      price_impact_bps: priceImpactBps,
      min_amount_out_1pct: minAmountOut1Pct.toString(),
      reserve_in: reserveIn.toString(),
      reserve_out: reserveOut.toString(),
    },
    error: null,
  };
}
