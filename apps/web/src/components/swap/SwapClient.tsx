// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Droplets,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  ZEKKO_MIN_TX_FEE_ZEK,
  ZEKKO_SWAP_DOMAIN,
  formatAssetAmount,
  useZekko,
  type AmmPoolState,
  type SwapQuoteResponse,
  type TestnetAsset,
  type TxRecord,
} from '@zekko/provider';
import { useAppShell } from '@/components/layout/AppProviders';
import { PoolsPanel } from './PoolsPanel';
import { RecentSwapsTable } from './RecentSwapsTable';
import { TokenBadge } from './TokenBadge';
import {
  ASSET_META,
  SLIPPAGE_OPTIONS_BPS,
  SUPPORTED_POOLS,
  computeMaxSpendable,
  computeMinAmountOut,
  computeOfflineSwapQuote,
  computeRateString,
  formatBpsPercent,
  formatDisplayAmount,
  formatPriceImpactBps,
  formatSlippagePercent,
  getPoolConfig,
  getPoolSpotRateForDirection,
  isStaleQuoteError,
  isSupportedPoolId,
  normalizeRpcEndpoint,
  parseSwapInput,
  quoteMatchesKey,
  safeParseBaseUnits,
  shortenTxId,
  toActionableSwapError,
  type ActiveQuoteRecord,
  type SupportedPoolId,
  type SwapQuoteKey,
  type SwapSide,
} from './swapMath';

type SwapPhase = 'submitted' | 'confirming' | 'confirmed' | 'unknown';

interface SwapReceipt {
  readonly txId: string;
  readonly status: string;
  readonly phase: SwapPhase;
  readonly blockHeight: number | null;
  readonly poolId: SupportedPoolId;
  readonly tokenIn: TestnetAsset;
  readonly tokenOut: TestnetAsset;
  readonly amountInBase: string;
  readonly amountOutBase: string;
  readonly minAmountOutBase: string;
  readonly slippageBps: number;
}

const QUOTE_DEBOUNCE_MS = 260;

export function SwapClient(): React.ReactElement {
  const {
    account,
    hasWebVault,
    isLocked,
    balances,
    rpcClient,
    rpcUrl,
    rpcReady,
    setRpcUrl,
    signAndSendSwap,
    refreshBalances,
    trackTx,
  } = useZekko();
  const { openWalletDrawer, markOnboardingStep } = useAppShell();

  const [activePoolId, setActivePoolId] = useState<SupportedPoolId>('ZKO-USDC');
  const [side, setSide] = useState<SwapSide>('buy');
  const [rawAmountIn, setRawAmountIn] = useState<string>('');
  const [slippageBps, setSlippageBps] = useState<number>(100);

  const [pools, setPools] = useState<AmmPoolState[]>([]);
  const [poolsLoading, setPoolsLoading] = useState<boolean>(true);
  const [poolsError, setPoolsError] = useState<string | null>(null);

  const [recentSwaps, setRecentSwaps] = useState<TxRecord[]>([]);
  const [swapsLoading, setSwapsLoading] = useState<boolean>(true);
  const [swapsError, setSwapsError] = useState<string | null>(null);

  const [activeQuote, setActiveQuote] = useState<ActiveQuoteRecord | null>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteNonce, setQuoteNonce] = useState<number>(0);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [staleQuotePrompt, setStaleQuotePrompt] = useState<boolean>(false);
  const [receipt, setReceipt] = useState<SwapReceipt | null>(null);
  const [copiedTxId, setCopiedTxId] = useState<boolean>(false);

  const receiptRunRef = useRef<number>(0);
  const quoteReqIdRef = useRef<number>(0);
  const activePoolRef = useRef<AmmPoolState | undefined>(undefined);
  const prevEndpointRef = useRef<string>(normalizeRpcEndpoint(rpcUrl));

  const normalizedEndpoint = normalizeRpcEndpoint(rpcUrl);
  const poolConfig = getPoolConfig(activePoolId);
  const quoteAsset: TestnetAsset = poolConfig.tokenB;
  const tokenIn: TestnetAsset = side === 'buy' ? quoteAsset : poolConfig.tokenA;
  const tokenOut: TestnetAsset = side === 'buy' ? poolConfig.tokenA : quoteAsset;

  const activePool = useMemo(
    () => pools.find((p) => p.pool_id === activePoolId),
    [pools, activePoolId]
  );

  useEffect(() => {
    activePoolRef.current = activePool;
  }, [activePool]);

  const currentQuoteKey = useMemo<SwapQuoteKey>(
    () => ({
      endpoint: normalizedEndpoint,
      poolId: activePoolId,
      side,
      amountInRaw: rawAmountIn.trim(),
    }),
    [normalizedEndpoint, activePoolId, side, rawAmountIn]
  );

  const invalidateQuote = useCallback((): void => {
    quoteReqIdRef.current += 1;
    setActiveQuote(null);
    setQuoteError(null);
    setQuoteLoading(false);
    setStaleQuotePrompt(false);
  }, []);

  // Immediately clear any signable quote when the active RPC endpoint changes.
  useEffect(() => {
    if (prevEndpointRef.current !== normalizedEndpoint) {
      prevEndpointRef.current = normalizedEndpoint;
      invalidateQuote();
      setPools([]);
      setSubmitError(null);
    }
  }, [invalidateQuote, normalizedEndpoint]);

  const loadPools = useCallback(async (): Promise<void> => {
    setPoolsLoading(true);
    setPoolsError(null);
    try {
      const next = await rpcClient.getPools();
      setPools(next);
    } catch (err) {
      setPoolsError(toActionableSwapError(err, rpcUrl));
    } finally {
      setPoolsLoading(false);
    }
  }, [rpcClient, rpcUrl]);

  const loadRecentSwaps = useCallback(async (): Promise<void> => {
    setSwapsLoading(true);
    setSwapsError(null);
    try {
      const page = await rpcClient.getTxs(30);
      const onlySwaps = page.txs
        .filter((tx) => tx.tx_type === 'swap' || tx.swap_details !== null)
        .slice(0, 10);
      setRecentSwaps(onlySwaps);
    } catch (err) {
      setSwapsError(toActionableSwapError(err, rpcUrl));
    } finally {
      setSwapsLoading(false);
    }
  }, [rpcClient, rpcUrl]);

  useEffect(() => {
    if (!rpcReady) return;
    void loadPools();
    void loadRecentSwaps();
  }, [loadPools, loadRecentSwaps, rpcReady]);

  // Real-time refresh when node seals blocks or admits swap txs
  useEffect(() => {
    if (!rpcReady) return;
    const unsubscribe = rpcClient.subscribeLiveEvents((event) => {
      if (event.type === 'block') {
        void loadPools();
        void loadRecentSwaps();
        if (account) {
          void refreshBalances();
        }
      } else if (event.data.tx_type === 'swap' || event.data.swap_details !== null) {
        void loadRecentSwaps();
      }
    });
    return () => {
      unsubscribe();
    };
  }, [rpcClient, rpcReady, rpcUrl, loadPools, loadRecentSwaps, account, refreshBalances]);

  useEffect(() => {
    return () => {
      receiptRunRef.current += 1;
    };
  }, []);

  const parsedInput = useMemo(
    () => parseSwapInput(rawAmountIn, tokenIn),
    [rawAmountIn, tokenIn]
  );

  // Debounced live quote via rpcClient.quoteSwap with strict key/sequence guards
  // and pure BigInt offline preview fallback (never signable).
  useEffect(() => {
    const amountInBase = parsedInput.baseUnits;
    if (parsedInput.error || amountInBase === null || amountInBase <= 0n) {
      quoteReqIdRef.current += 1;
      setActiveQuote(null);
      setQuoteError(null);
      setQuoteLoading(false);
      return;
    }

    const requestId = ++quoteReqIdRef.current;
    const requestedKey: SwapQuoteKey = {
      endpoint: normalizedEndpoint,
      poolId: activePoolId,
      side,
      amountInRaw: rawAmountIn.trim(),
    };
    const requestedTokenIn = tokenIn;
    const requestedAmountInStr = amountInBase.toString();

    // Clear any previous signable quote immediately on parameter change.
    setActiveQuote(null);
    setQuoteLoading(true);
    setQuoteError(null);

    const timer = window.setTimeout(() => {
      void rpcClient
        .quoteSwap(requestedKey.poolId, requestedTokenIn, amountInBase)
        .then((res) => {
          if (quoteReqIdRef.current !== requestId) return;
          if (
            res.pool_id !== requestedKey.poolId ||
            res.token_in !== requestedTokenIn ||
            res.amount_in !== requestedAmountInStr
          ) {
            setActiveQuote(null);
            setQuoteError(
              'Received mismatched swap quote from RPC. Refresh the quote before signing.'
            );
            return;
          }
          setActiveQuote({
            key: requestedKey,
            source: 'rpc',
            quote: res,
          });
          setQuoteError(null);
        })
        .catch((err) => {
          if (quoteReqIdRef.current !== requestId) return;
          const fallbackPool = activePoolRef.current;
          if (fallbackPool && fallbackPool.pool_id === requestedKey.poolId) {
            const fallback = computeOfflineSwapQuote(
              fallbackPool,
              requestedTokenIn,
              amountInBase
            );
            if (fallback.quote) {
              setActiveQuote({
                key: requestedKey,
                source: 'offline',
                quote: fallback.quote,
              });
              setQuoteError(null);
              return;
            }
            setActiveQuote(null);
            setQuoteError(fallback.error);
            return;
          }
          setActiveQuote(null);
          setQuoteError(toActionableSwapError(err, rpcUrl));
        })
        .finally(() => {
          if (quoteReqIdRef.current !== requestId) return;
          setQuoteLoading(false);
        });
    }, QUOTE_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    activePoolId,
    normalizedEndpoint,
    parsedInput.baseUnits,
    parsedInput.error,
    quoteNonce,
    rawAmountIn,
    rpcClient,
    rpcUrl,
    side,
    tokenIn,
  ]);

  const tokenInBalance = safeParseBaseUnits(balances[tokenIn]);
  const zkoBalance = safeParseBaseUnits(balances.ZKO);
  const maxSpendable = computeMaxSpendable(tokenInBalance, tokenIn);
  const amountInBase = parsedInput.baseUnits;

  const hasZeroTokenInBalance = Boolean(account) && tokenInBalance === 0n;
  const insufficientGasForSwap =
    Boolean(account) &&
    tokenIn !== 'ZKO' &&
    zkoBalance < ZEKKO_MIN_TX_FEE_ZEK;
  const insufficientForAmountAndGas =
    Boolean(account) &&
    amountInBase !== null &&
    amountInBase > 0n &&
    amountInBase > maxSpendable;
  const shortOnlyBecauseOfGas =
    insufficientForAmountAndGas &&
    tokenIn === 'ZKO' &&
    amountInBase !== null &&
    amountInBase <= tokenInBalance;

  const isQuoteForCurrentParams =
    activeQuote !== null &&
    activeQuote.key.endpoint === currentQuoteKey.endpoint &&
    activeQuote.key.poolId === currentQuoteKey.poolId &&
    activeQuote.key.side === currentQuoteKey.side &&
    activeQuote.key.amountInRaw === currentQuoteKey.amountInRaw;
  const quote: SwapQuoteResponse | null = isQuoteForCurrentParams
    ? activeQuote.quote
    : null;
  const quoteSource: 'rpc' | 'offline' | null = isQuoteForCurrentParams
    ? activeQuote.source
    : null;
  const hasMatchingLiveQuote = quoteMatchesKey(
    activeQuote,
    currentQuoteKey,
    tokenIn,
    amountInBase
  );

  const minAmountOutBase = useMemo(() => {
    if (!quote) return null;
    return computeMinAmountOut(quote.amount_out, slippageBps);
  }, [quote, slippageBps]);

  const spotRate = getPoolSpotRateForDirection(activePool, tokenIn, tokenOut);
  const executionRate = useMemo(() => {
    if (!quote) return null;
    const inAmt = safeParseBaseUnits(quote.amount_in);
    const outAmt = safeParseBaseUnits(quote.amount_out);
    if (inAmt <= 0n || outAmt <= 0n) return null;
    return computeRateString(outAmt, tokenOut, inAmt, tokenIn);
  }, [quote, tokenIn, tokenOut]);

  const priceImpactBps = quote ? quote.price_impact_bps : null;
  const formattedPriceImpact = formatPriceImpactBps(priceImpactBps);
  const impactSeverity: 'normal' | 'warning' | 'danger' =
    priceImpactBps !== null && priceImpactBps > 500
      ? 'danger'
      : priceImpactBps !== null && priceImpactBps > 200
        ? 'warning'
        : 'normal';

  const handleSelectPool = useCallback(
    (nextPoolId: SupportedPoolId): void => {
      if (nextPoolId === activePoolId) return;
      invalidateQuote();
      setActivePoolId(nextPoolId);
      setSubmitError(null);
    },
    [activePoolId, invalidateQuote]
  );

  const handleSideChange = useCallback(
    (nextSide: SwapSide): void => {
      if (nextSide === side) return;
      invalidateQuote();
      setSide(nextSide);
      setSubmitError(null);
    },
    [invalidateQuote, side]
  );

  const handleFlipDirection = useCallback((): void => {
    invalidateQuote();
    setSide((prev) => (prev === 'buy' ? 'sell' : 'buy'));
    setSubmitError(null);
  }, [invalidateQuote]);

  const handleRefreshQuote = useCallback((): void => {
    invalidateQuote();
    setSubmitError(null);
    setQuoteNonce((n) => n + 1);
  }, [invalidateQuote]);

  const handleSetPercent = useCallback(
    (pct: 50 | 100): void => {
      if (!account || maxSpendable <= 0n) return;
      const target = pct === 100 ? maxSpendable : maxSpendable / 2n;
      const formatted = formatAssetAmount(
        target,
        tokenIn,
        ASSET_META[tokenIn].displayMaxDecimals
      );
      invalidateQuote();
      setRawAmountIn(formatted);
      setSubmitError(null);
    },
    [account, invalidateQuote, maxSpendable, tokenIn]
  );

  const handleCopyTxId = useCallback(async (): Promise<void> => {
    if (!receipt) return;
    try {
      await navigator.clipboard.writeText(receipt.txId);
      setCopiedTxId(true);
      window.setTimeout(() => setCopiedTxId(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  }, [receipt]);

  const handleResetReceipt = useCallback((): void => {
    invalidateQuote();
    setReceipt(null);
    setRawAmountIn('');
    setSubmitError(null);
  }, [invalidateQuote]);

  const canSubmit =
    Boolean(account) &&
    !isSubmitting &&
    !quoteLoading &&
    parsedInput.error === null &&
    amountInBase !== null &&
    amountInBase > 0n &&
    hasMatchingLiveQuote &&
    minAmountOutBase !== null &&
    minAmountOutBase > 0n &&
    !hasZeroTokenInBalance &&
    !insufficientForAmountAndGas &&
    !insufficientGasForSwap;

  const handleExecuteSwap = useCallback(
    async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
      e.preventDefault();
      if (!account) {
        openWalletDrawer();
        return;
      }
      if (!canSubmit || amountInBase === null || !quote || minAmountOutBase === null) {
        return;
      }

      setSubmitError(null);
      setIsSubmitting(true);
      const runId = ++receiptRunRef.current;
      try {
        const res = await signAndSendSwap({
          poolId: activePoolId,
          tokenIn,
          amountIn: amountInBase,
          minAmountOut: minAmountOutBase,
          feeZek: ZEKKO_MIN_TX_FEE_ZEK,
        });

        markOnboardingStep('swap');
        setReceipt({
          txId: res.tx_id,
          status: 'confirming',
          phase: 'confirming',
          blockHeight: null,
          poolId: activePoolId,
          tokenIn,
          tokenOut,
          amountInBase: amountInBase.toString(),
          amountOutBase: res.quoted_amount_out ?? quote.amount_out,
          minAmountOutBase: minAmountOutBase.toString(),
          slippageBps,
        });

        void loadRecentSwaps();

        void trackTx(res.tx_id, 'swap').then((outcome) => {
          if (receiptRunRef.current !== runId) return;
          if (outcome.status === 'confirmed') {
            setReceipt((prev) =>
              prev && prev.txId === res.tx_id
                ? {
                    ...prev,
                    status: 'confirmed',
                    phase: 'confirmed',
                    blockHeight: outcome.blockHeight,
                  }
                : prev
            );
            void loadPools();
            void loadRecentSwaps();
            void refreshBalances();
          } else {
            setReceipt((prev) =>
              prev && prev.txId === res.tx_id
                ? { ...prev, status: 'unknown', phase: 'unknown' }
                : prev
            );
          }
        });
      } catch (err) {
        if (isStaleQuoteError(err)) {
          invalidateQuote();
          setStaleQuotePrompt(true);
        }
        setSubmitError(toActionableSwapError(err, rpcUrl));
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      account,
      activePoolId,
      amountInBase,
      canSubmit,
      invalidateQuote,
      loadPools,
      loadRecentSwaps,
      markOnboardingStep,
      minAmountOutBase,
      openWalletDrawer,
      quote,
      refreshBalances,
      rpcUrl,
      signAndSendSwap,
      slippageBps,
      tokenIn,
      tokenOut,
      trackTx,
    ]
  );

  const feeBpsDisplay = quote?.fee_bps ?? activePool?.fee_bps ?? 30;
  const outputPreviewText = quote
    ? formatDisplayAmount(quote.amount_out, tokenOut)
    : quoteLoading
      ? 'Updating...'
      : '0';

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Page header & honest sandbox disclosure */}
      <header className="flex flex-col gap-4 border-b border-hairline pb-6 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0 space-y-2.5">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-2.5 py-1 font-mono text-xs font-medium text-brand-signal">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Testnet Sandbox — No Real-Money Value</span>
          </div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-ink-primary sm:text-4xl">
            Testnet DEX Swap
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-ink-secondary">
            Trade testnet <span className="font-mono text-ink-primary">ZKO</span>,{' '}
            <span className="font-mono text-ink-primary">USDC</span>, and{' '}
            <span className="font-mono text-ink-primary">WBTC</span> against live
            constant-product AMM pools (<span className="font-mono">x * y = k</span>). Every swap
            is signed locally with NIST FIPS 204 hybrid signatures under{' '}
            <code className="text-ink-primary">{ZEKKO_SWAP_DOMAIN}</code>.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <Link
            href="/faucet"
            className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-3.5 py-2 text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-border-strong hover:bg-raised"
          >
            <Droplets className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
            <span>Get Test Tokens</span>
          </Link>
          <Link
            href="/explorer"
            className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary"
          >
            <span>Block Explorer</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </header>

      {/* Primary Swap Workspace: Swap Card + Liquidity Pools */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section
          aria-labelledby="swap-card-heading"
          className="min-w-0 rounded-md border border-hairline bg-surface shadow-panel lg:col-span-6 xl:col-span-5"
        >
          <div className="flex items-center justify-between gap-3 border-b border-hairline px-5 py-4">
            <div className="min-w-0">
              <h2
                id="swap-card-heading"
                className="font-display text-base font-semibold tracking-tight text-ink-primary"
              >
                Swap Intent
              </h2>
              <p className="font-mono text-xs text-ink-secondary">
                {activePoolId} · Fee {formatBpsPercent(feeBpsDisplay)}
              </p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-hairline bg-raised px-2 py-1 font-mono text-xs text-ink-secondary">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
              <span>FIPS 204</span>
            </span>
          </div>

          <form onSubmit={(e) => void handleExecuteSwap(e)} className="space-y-4 p-5" noValidate>
            {/* Token pair selector (default ZKO/USDC; ZKO/WBTC grouped under Experimental pools) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="swap-pool-select"
                  className="font-mono text-xs font-medium text-ink-secondary"
                >
                  Pool Pair
                </label>
                {poolConfig.tier === 'experimental' && (
                  <span className="rounded-xs border border-brand-signal/40 bg-brand-signal-subtle px-1.5 py-0.5 font-mono text-xs font-medium text-brand-signal">
                    {poolConfig.badgeLabel ?? 'Experimental'}
                  </span>
                )}
              </div>
              <select
                id="swap-pool-select"
                aria-label="Select AMM token pair"
                value={activePoolId}
                onChange={(e) => {
                  const next = e.target.value;
                  if (isSupportedPoolId(next)) {
                    handleSelectPool(next);
                  }
                }}
                className="w-full rounded-sm border border-hairline bg-raised px-3 py-2.5 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-border-strong focus:border-brand-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
              >
                {SUPPORTED_POOLS.filter((p) => p.tier === 'default').map((poolCfg) => (
                  <option key={poolCfg.poolId} value={poolCfg.poolId}>
                    {poolCfg.label} (Default)
                  </option>
                ))}
                <optgroup label="Experimental pools">
                  {SUPPORTED_POOLS.filter((p) => p.tier === 'experimental').map((poolCfg) => (
                    <option key={poolCfg.poolId} value={poolCfg.poolId}>
                      {poolCfg.label} — {poolCfg.assetNote ?? 'Experimental'}
                    </option>
                  ))}
                </optgroup>
              </select>

              {poolConfig.tier === 'experimental' && (
                <div
                  role="note"
                  className="flex flex-col gap-1 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-3 py-2 text-xs text-brand-signal"
                >
                  <span className="font-semibold">
                    {poolConfig.assetNote ?? 'Test asset · not BTC-backed'}
                  </span>
                  <span className="font-mono tabular-nums text-ink-secondary">
                    Current RPC reserve:{' '}
                    {activePool
                      ? `${formatDisplayAmount(activePool.reserve_a, activePool.token_a, 2)} ${activePool.token_a} / ${formatDisplayAmount(activePool.reserve_b, activePool.token_b, 8)} ${activePool.token_b}`
                      : 'Unavailable (waiting for live RPC)'}
                  </span>
                </div>
              )}
            </div>

            {/* Buy / Sell Toggle */}
            <div
              role="group"
              aria-label="Swap direction"
              className="grid grid-cols-2 rounded-sm border border-hairline bg-void p-1"
            >
              <button
                type="button"
                onClick={() => handleSideChange('buy')}
                aria-pressed={side === 'buy'}
                className={`rounded-xs px-3 py-2 text-xs font-semibold transition-colors duration-150 ${
                  side === 'buy'
                    ? 'bg-semantic-ok-subtle text-semantic-ok'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                Buy {poolConfig.tokenA}
              </button>
              <button
                type="button"
                onClick={() => handleSideChange('sell')}
                aria-pressed={side === 'sell'}
                className={`rounded-xs px-3 py-2 text-xs font-semibold transition-colors duration-150 ${
                  side === 'sell'
                    ? 'bg-semantic-danger-subtle text-semantic-danger'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                Sell {poolConfig.tokenA}
              </button>
            </div>

            {/* Input Panel (You Pay) */}
            <div className="space-y-1.5">
              <div className="rounded-md border border-hairline bg-void p-4 transition-colors focus-within:border-border-strong">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label htmlFor="swap-amount-in" className="font-medium text-ink-secondary">
                    You Pay
                  </label>
                  <div className="flex items-center gap-2 font-mono tabular-nums text-ink-secondary">
                    <span>
                      Bal:{' '}
                      <span className="text-ink-primary">
                        {account ? formatDisplayAmount(balances[tokenIn], tokenIn) : '—'}
                      </span>
                    </span>
                    {account && maxSpendable > 0n && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleSetPercent(50)}
                          className="rounded-xs border border-hairline bg-surface px-1.5 py-0.5 text-xs text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                        >
                          50%
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSetPercent(100)}
                          className="rounded-xs border border-brand-primary/40 bg-brand-primary-subtle px-1.5 py-0.5 text-xs font-medium text-brand-primary hover:border-brand-primary"
                        >
                          MAX
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between gap-3">
                  <input
                    id="swap-amount-in"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    value={rawAmountIn}
                    onChange={(e) => {
                      invalidateQuote();
                      setRawAmountIn(e.target.value);
                      setSubmitError(null);
                    }}
                    aria-invalid={parsedInput.error !== null || insufficientForAmountAndGas}
                    className="min-w-0 flex-1 rounded-xs bg-transparent font-mono text-2xl font-semibold tabular-nums text-ink-primary placeholder:text-ink-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2 focus-visible:ring-offset-void"
                  />
                  <div className="flex shrink-0 items-center gap-2 rounded-sm border border-hairline bg-surface px-2.5 py-1.5">
                    <TokenBadge asset={tokenIn} size="sm" />
                    <span className="font-mono text-sm font-semibold text-ink-primary">
                      {tokenIn}
                    </span>
                  </div>
                </div>
              </div>

              {parsedInput.error && (
                <p role="alert" className="flex items-start gap-1.5 text-xs text-semantic-danger">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{parsedInput.error}</span>
                </p>
              )}

              {hasZeroTokenInBalance && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-3 py-2 text-xs text-brand-signal">
                  <span>Zero {tokenIn} balance in connected wallet.</span>
                  <Link
                    href="/faucet"
                    className="inline-flex items-center gap-1 font-medium underline hover:text-ink-primary"
                  >
                    <span>Need test tokens? Claim 1,000,000 ZKO + 5,000 USDC</span>
                    <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                  </Link>
                </div>
              )}

              {!hasZeroTokenInBalance && insufficientForAmountAndGas && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle px-3 py-2 text-xs text-semantic-danger"
                >
                  <span>
                    {shortOnlyBecauseOfGas
                      ? 'Leave at least 0.001 ZKO to cover the network gas fee.'
                      : `Insufficient ${tokenIn} balance for this swap amount.`}
                  </span>
                  <Link href="/faucet" className="font-medium underline">
                    Claim at /faucet
                  </Link>
                </div>
              )}

              {!hasZeroTokenInBalance && insufficientGasForSwap && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-3 py-2 text-xs text-brand-signal"
                >
                  <span>At least 0.001 ZKO is required for network gas fees.</span>
                  <Link href="/faucet" className="font-medium underline">
                    Claim at /faucet
                  </Link>
                </div>
              )}
            </div>

            {/* Flip direction button */}
            <div className="flex items-center justify-center">
              <button
                type="button"
                onClick={handleFlipDirection}
                aria-label={`Flip swap direction from ${tokenIn} to ${tokenOut}`}
                className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-hairline bg-raised text-ink-secondary transition-colors duration-150 hover:border-brand-primary hover:text-brand-primary"
              >
                <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Output Panel (You Receive) */}
            <div className="rounded-md border border-hairline bg-void p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-ink-secondary">
                  You Receive (Estimated)
                </span>
                <div className="flex items-center gap-2 font-mono tabular-nums text-ink-secondary">
                  {quoteSource === 'offline' && (
                    <span className="rounded-xs border border-brand-signal/40 bg-brand-signal-subtle px-1.5 py-0.5 text-brand-signal">
                      Estimate only · live quote required
                    </span>
                  )}
                  <span>
                    Bal:{' '}
                    <span className="text-ink-primary">
                      {account ? formatDisplayAmount(balances[tokenOut], tokenOut) : '—'}
                    </span>
                  </span>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between gap-3">
                <output
                  htmlFor="swap-amount-in"
                  aria-live="polite"
                  className={`min-w-0 flex-1 truncate font-mono text-2xl font-semibold tabular-nums ${
                    quote ? 'text-ink-primary' : 'text-ink-muted'
                  }`}
                >
                  {outputPreviewText}
                </output>
                <div className="flex shrink-0 items-center gap-2 rounded-sm border border-hairline bg-surface px-2.5 py-1.5">
                  <TokenBadge asset={tokenOut} size="sm" />
                  <span className="font-mono text-sm font-semibold text-ink-primary">
                    {tokenOut}
                  </span>
                </div>
              </div>
            </div>

            {/* Quote metrics & slippage controls */}
            <div className="rounded-md border border-hairline bg-raised/50 p-3.5 text-xs">
              <dl className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-secondary">Spot Rate</dt>
                  <dd className="font-mono tabular-nums text-ink-primary">
                    1 {tokenIn} = {spotRate} {tokenOut}
                  </dd>
                </div>

                {executionRate && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-ink-secondary">Execution Rate</dt>
                    <dd className="font-mono tabular-nums text-ink-primary">
                      1 {tokenIn} = {executionRate} {tokenOut}
                    </dd>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-ink-secondary">Price Impact</dt>
                    <dd
                      data-testid="swap-price-impact"
                      className={`font-mono tabular-nums ${
                        !quote
                          ? 'text-ink-muted'
                          : impactSeverity === 'danger'
                            ? 'font-semibold text-semantic-danger'
                            : impactSeverity === 'warning'
                              ? 'font-semibold text-brand-signal'
                              : 'text-semantic-ok'
                      }`}
                    >
                      {quote ? (
                        <>
                          {formattedPriceImpact}
                          {impactSeverity === 'danger'
                            ? ' (High)'
                            : impactSeverity === 'warning'
                              ? ' (Moderate)'
                              : ''}
                        </>
                      ) : (
                        '—'
                      )}
                    </dd>
                  </div>
                  <p className="text-[11px] leading-snug text-ink-muted">
                    Estimated pool price impact; excludes fees.
                  </p>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-secondary">
                    LP Fee ({formatBpsPercent(feeBpsDisplay)})
                  </dt>
                  <dd className="font-mono tabular-nums text-ink-primary">
                    {quote
                      ? `${formatDisplayAmount(quote.fee_amount, tokenIn)} ${tokenIn}`
                      : '—'}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-secondary">Network Gas Fee</dt>
                  <dd className="font-mono tabular-nums text-ink-primary">
                    {formatDisplayAmount(ZEKKO_MIN_TX_FEE_ZEK, 'ZKO')} ZKO
                  </dd>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5">
                  <dt className="text-ink-secondary">Slippage Tolerance</dt>
                  <dd className="flex items-center gap-1.5" role="group" aria-label="Slippage tolerance">
                    {SLIPPAGE_OPTIONS_BPS.map((bps) => {
                      const active = slippageBps === bps;
                      const label = formatSlippagePercent(bps);
                      return (
                        <button
                          key={bps}
                          type="button"
                          onClick={() => setSlippageBps(bps)}
                          aria-pressed={active}
                          className={`rounded-xs border px-2 py-0.5 font-mono text-xs tabular-nums transition-colors duration-150 ${
                            active
                              ? 'border-brand-primary bg-brand-primary-subtle font-medium text-brand-primary'
                              : 'border-hairline bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-secondary">Minimum Received</dt>
                  <dd className="font-mono font-medium tabular-nums text-ink-primary">
                    {minAmountOutBase !== null
                      ? `${formatDisplayAmount(minAmountOutBase, tokenOut)} ${tokenOut}`
                      : '—'}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Price impact warning banner */}
            {quote && impactSeverity !== 'normal' && (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-sm border px-3 py-2.5 text-xs leading-relaxed ${
                  impactSeverity === 'danger'
                    ? 'border-semantic-danger/40 bg-semantic-danger-subtle text-semantic-danger'
                    : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                }`}
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {impactSeverity === 'danger'
                    ? `High price impact (${formattedPriceImpact}). Consider reducing the trade size before signing.`
                    : `Moderate price impact (${formattedPriceImpact}). Review minimum received before confirming.`}
                </span>
              </div>
            )}

            {/* Offline preview disclosure */}
            {quoteSource === 'offline' && (
              <div
                role="status"
                className="flex flex-wrap items-start justify-between gap-2 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-3 py-2.5 text-xs leading-relaxed text-brand-signal"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Estimate only · live quote required. Calculated locally from cached pool
                    reserves; swap confirmation stays disabled until a matching live RPC quote
                    returns.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleRefreshQuote}
                  className="shrink-0 rounded-xs border border-brand-signal/50 bg-surface px-2 py-1 font-mono text-xs font-medium text-brand-signal transition-colors hover:bg-raised"
                >
                  Retry live quote
                </button>
              </div>
            )}

            {/* Quote / Submit errors */}
            {(quoteError || submitError) && (
              <div
                role="alert"
                className="flex flex-wrap items-start justify-between gap-2 rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle px-3 py-2.5 text-xs leading-relaxed text-semantic-danger"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{submitError ?? quoteError}</span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {submitError?.toLowerCase().includes('read-only follower') && (
                    <button
                      type="button"
                      onClick={() => {
                        void setRpcUrl('https://testnet-rpc.zekko.network').then(() => {
                          setSubmitError(null);
                        });
                      }}
                      className="shrink-0 rounded-xs border border-semantic-danger/50 bg-surface px-2 py-1 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary"
                    >
                      Switch to Leader RPC
                    </button>
                  )}
                  {(staleQuotePrompt || quoteError) && (
                    <button
                      type="button"
                      onClick={handleRefreshQuote}
                      className="shrink-0 rounded-xs border border-semantic-danger/50 bg-surface px-2 py-1 font-mono text-xs font-medium text-semantic-danger transition-colors hover:bg-raised"
                    >
                      Refresh quote
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Primary CTA */}
            {!account ? (
              <button
                type="button"
                onClick={openWalletDrawer}
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm border border-brand-primary bg-brand-primary px-4 py-3 text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
              >
                <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {hasWebVault && isLocked
                    ? 'Unlock Wallet to Swap'
                    : 'Connect Wallet to Swap'}
                </span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm border border-brand-primary bg-brand-primary px-4 py-3 text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:border-hairline disabled:bg-raised disabled:text-ink-muted"
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw
                      className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <span>Signing &amp; Submitting...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Sign &amp; Swap (FIPS 204)</span>
                  </>
                )}
              </button>
            )}
          </form>

          {/* Post-swap confirmation card */}
          {receipt && (
            <div
              role="status"
              aria-live="polite"
              className={`border-t border-hairline p-5 ${
                receipt.phase === 'confirmed'
                  ? 'bg-semantic-ok-subtle/50'
                  : 'bg-brand-signal-subtle/50'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  {receipt.phase === 'confirmed' ? (
                    <CheckCircle2
                      className="mt-0.5 h-5 w-5 shrink-0 text-semantic-ok"
                      aria-hidden="true"
                    />
                  ) : receipt.phase === 'unknown' ? (
                    <AlertCircle
                      className="mt-0.5 h-5 w-5 shrink-0 text-brand-signal"
                      aria-hidden="true"
                    />
                  ) : (
                    <Loader2
                      className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-brand-signal motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-semibold text-ink-primary">
                      {receipt.phase === 'confirmed'
                        ? receipt.blockHeight !== null
                          ? `Swap Confirmed in block #${receipt.blockHeight}`
                          : 'Swap Confirmed'
                        : receipt.phase === 'unknown'
                          ? 'Swap Submitted — Status Unknown'
                          : 'Confirming Swap…'}
                    </h3>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-ink-secondary">
                      {formatDisplayAmount(receipt.amountInBase, receipt.tokenIn)}{' '}
                      {receipt.tokenIn} →{' '}
                      {formatDisplayAmount(receipt.amountOutBase, receipt.tokenOut)}{' '}
                      {receipt.tokenOut}
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-sm border px-2 py-0.5 font-mono text-xs font-medium ${
                    receipt.phase === 'confirmed'
                      ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                      : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                  }`}
                >
                  {receipt.phase === 'confirmed'
                    ? 'confirmed'
                    : receipt.phase === 'unknown'
                      ? 'timed out'
                      : 'confirming…'}
                </span>
              </div>

              <dl className="mt-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-secondary">Transaction ID</dt>
                  <dd className="flex items-center gap-1.5 font-mono tabular-nums text-ink-primary">
                    <span>{shortenTxId(receipt.txId, 10, 8)}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyTxId()}
                      aria-label="Copy swap transaction ID"
                      className="rounded-xs border border-hairline bg-surface p-1 text-ink-secondary hover:text-ink-primary"
                    >
                      {copiedTxId ? (
                        <Check className="h-3 w-3 text-semantic-ok" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3 w-3" aria-hidden="true" />
                      )}
                    </button>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-secondary">Min. Guaranteed</dt>
                  <dd className="font-mono tabular-nums text-ink-primary">
                    {formatDisplayAmount(receipt.minAmountOutBase, receipt.tokenOut)}{' '}
                    {receipt.tokenOut} ({formatSlippagePercent(receipt.slippageBps)} slip)
                  </dd>
                </div>
              </dl>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <Link
                  href={`/explorer/tx/${receipt.txId}`}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-brand-primary bg-brand-primary-subtle px-3 py-1.5 font-mono text-xs font-medium text-brand-primary transition-colors duration-150 hover:bg-brand-primary hover:text-ink-on-brand"
                >
                  <span>Inspect Proof in Explorer</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={handleResetReceipt}
                  className="inline-flex items-center rounded-sm border border-hairline bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary"
                >
                  New Swap
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Liquidity Pools telemetry panel */}
        <div className="min-w-0 lg:col-span-6 xl:col-span-7">
          <PoolsPanel
            pools={pools}
            activePoolId={activePoolId}
            onSelectPool={handleSelectPool}
            isLoading={poolsLoading}
            error={poolsError}
            onRefresh={() => void loadPools()}
          />
        </div>
      </div>

      {/* Recent on-chain AMM swaps with DualSealBadge verification */}
      <RecentSwapsTable
        swaps={recentSwaps}
        isLoading={swapsLoading}
        error={swapsError}
        onRefresh={() => void loadRecentSwaps()}
      />
    </div>
  );
}
