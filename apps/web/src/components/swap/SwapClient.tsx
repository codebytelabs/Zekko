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
  getPoolConfig,
  getPoolSpotRateForDirection,
  parseSwapInput,
  safeParseBaseUnits,
  shortenTxId,
  toActionableSwapError,
  type SupportedPoolId,
} from './swapMath';

type SwapSide = 'buy' | 'sell';
type QuoteSource = 'rpc' | 'offline' | null;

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
    balances,
    rpcClient,
    rpcUrl,
    rpcReady,
    signAndSendSwap,
    refreshBalances,
    trackTx,
  } = useZekko();
  const { openWalletDrawer, markOnboardingStep } = useAppShell();

  const [activePoolId, setActivePoolId] = useState<SupportedPoolId>('tZKO-tUSDC');
  const [side, setSide] = useState<SwapSide>('buy');
  const [rawAmountIn, setRawAmountIn] = useState<string>('');
  const [slippageBps, setSlippageBps] = useState<number>(100);

  const [pools, setPools] = useState<AmmPoolState[]>([]);
  const [poolsLoading, setPoolsLoading] = useState<boolean>(true);
  const [poolsError, setPoolsError] = useState<string | null>(null);

  const [recentSwaps, setRecentSwaps] = useState<TxRecord[]>([]);
  const [swapsLoading, setSwapsLoading] = useState<boolean>(true);
  const [swapsError, setSwapsError] = useState<string | null>(null);

  const [quote, setQuote] = useState<SwapQuoteResponse | null>(null);
  const [quoteSource, setQuoteSource] = useState<QuoteSource>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SwapReceipt | null>(null);
  const [copiedTxId, setCopiedTxId] = useState<boolean>(false);

  const receiptRunRef = useRef<number>(0);
  const quoteReqIdRef = useRef<number>(0);

  const poolConfig = getPoolConfig(activePoolId);
  const quoteAsset: TestnetAsset = poolConfig.tokenB;
  const tokenIn: TestnetAsset = side === 'buy' ? quoteAsset : poolConfig.tokenA;
  const tokenOut: TestnetAsset = side === 'buy' ? poolConfig.tokenA : quoteAsset;

  const activePool = useMemo(
    () => pools.find((p) => p.pool_id === activePoolId),
    [pools, activePoolId]
  );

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

  // Debounced live quote via rpcClient.quoteSwap with pure BigInt offline fallback preview
  useEffect(() => {
    const amountInBase = parsedInput.baseUnits;
    if (parsedInput.error || amountInBase === null || amountInBase <= 0n) {
      quoteReqIdRef.current += 1;
      setQuote(null);
      setQuoteSource(null);
      setQuoteError(null);
      setQuoteLoading(false);
      return;
    }

    const requestId = ++quoteReqIdRef.current;
    setQuoteLoading(true);
    setQuoteError(null);

    const timer = window.setTimeout(() => {
      void rpcClient
        .quoteSwap(activePoolId, tokenIn, amountInBase)
        .then((res) => {
          if (quoteReqIdRef.current !== requestId) return;
          setQuote(res);
          setQuoteSource('rpc');
          setQuoteError(null);
        })
        .catch((err) => {
          if (quoteReqIdRef.current !== requestId) return;
          if (activePool) {
            const fallback = computeOfflineSwapQuote(activePool, tokenIn, amountInBase);
            if (fallback.quote) {
              setQuote(fallback.quote);
              setQuoteSource('offline');
              setQuoteError(null);
              return;
            }
            setQuote(null);
            setQuoteSource(null);
            setQuoteError(fallback.error);
            return;
          }
          setQuote(null);
          setQuoteSource(null);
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
  }, [activePool, activePoolId, parsedInput.baseUnits, parsedInput.error, rpcClient, rpcUrl, tokenIn]);

  const tokenInBalance = safeParseBaseUnits(balances[tokenIn]);
  const tzkoBalance = safeParseBaseUnits(balances.tZKO);
  const maxSpendable = computeMaxSpendable(tokenInBalance, tokenIn);
  const amountInBase = parsedInput.baseUnits;

  const hasZeroTokenInBalance = Boolean(account) && tokenInBalance === 0n;
  const insufficientGasForSwap =
    Boolean(account) &&
    tokenIn !== 'tZKO' &&
    tzkoBalance < ZEKKO_MIN_TX_FEE_ZEK;
  const insufficientForAmountAndGas =
    Boolean(account) &&
    amountInBase !== null &&
    amountInBase > 0n &&
    amountInBase > maxSpendable;
  const shortOnlyBecauseOfGas =
    insufficientForAmountAndGas &&
    tokenIn === 'tZKO' &&
    amountInBase !== null &&
    amountInBase <= tokenInBalance;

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

  const priceImpactBps = quote?.price_impact_bps ?? 0;
  const impactSeverity: 'normal' | 'warning' | 'danger' =
    priceImpactBps > 500 ? 'danger' : priceImpactBps > 200 ? 'warning' : 'normal';

  const handleSelectPool = useCallback((nextPoolId: SupportedPoolId): void => {
    setActivePoolId(nextPoolId);
    setQuote(null);
    setQuoteSource(null);
    setQuoteError(null);
    setSubmitError(null);
  }, []);

  const handleSideChange = useCallback((nextSide: SwapSide): void => {
    setSide(nextSide);
    setQuote(null);
    setQuoteSource(null);
    setQuoteError(null);
    setSubmitError(null);
  }, []);

  const handleFlipDirection = useCallback((): void => {
    setSide((prev) => (prev === 'buy' ? 'sell' : 'buy'));
    setQuote(null);
    setQuoteSource(null);
    setQuoteError(null);
    setSubmitError(null);
  }, []);

  const handleSetPercent = useCallback(
    (pct: 50 | 100): void => {
      if (!account || maxSpendable <= 0n) return;
      const target = pct === 100 ? maxSpendable : maxSpendable / 2n;
      const formatted = formatAssetAmount(
        target,
        tokenIn,
        ASSET_META[tokenIn].displayMaxDecimals
      );
      setRawAmountIn(formatted);
      setSubmitError(null);
    },
    [account, maxSpendable, tokenIn]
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
    setReceipt(null);
    setRawAmountIn('');
    setQuote(null);
    setQuoteSource(null);
    setQuoteError(null);
    setSubmitError(null);
  }, []);

  const canSubmit =
    Boolean(account) &&
    !isSubmitting &&
    !quoteLoading &&
    parsedInput.error === null &&
    amountInBase !== null &&
    amountInBase > 0n &&
    quote !== null &&
    quoteSource === 'rpc' &&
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
            Trade testnet <span className="font-mono text-ink-primary">tZKO</span>,{' '}
            <span className="font-mono text-ink-primary">tUSDC</span>, and{' '}
            <span className="font-mono text-ink-primary">tWBTC</span> against live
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
            {/* Token pair selector */}
            <div className="space-y-1.5">
              <span className="block font-mono text-xs font-medium text-ink-secondary">
                Pool Pair
              </span>
              <div
                role="group"
                aria-label="Select AMM token pair"
                className="grid grid-cols-2 gap-2"
              >
                {SUPPORTED_POOLS.map((poolCfg) => {
                  const isActive = activePoolId === poolCfg.poolId;
                  return (
                    <button
                      key={poolCfg.poolId}
                      type="button"
                      onClick={() => handleSelectPool(poolCfg.poolId)}
                      aria-pressed={isActive}
                      className={`flex items-center justify-center gap-2 rounded-sm border px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
                        isActive
                          ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                          : 'border-hairline bg-raised text-ink-secondary hover:border-border-strong hover:text-ink-primary'
                      }`}
                    >
                      <TokenBadge asset={poolCfg.tokenB} size="sm" />
                      <span>{poolCfg.label}</span>
                    </button>
                  );
                })}
              </div>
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
                    <span>Need test tokens? Claim 100 tZKO + 500 tUSDC</span>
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
                      ? 'Leave at least 0.001 tZKO to cover the network gas fee.'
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
                  <span>At least 0.001 tZKO is required for network gas fees.</span>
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
                      Offline preview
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

                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-secondary">Price Impact</dt>
                  <dd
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
                        {formatBpsPercent(quote.price_impact_bps)}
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
                    {formatDisplayAmount(ZEKKO_MIN_TX_FEE_ZEK, 'tZKO')} tZKO
                  </dd>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5">
                  <dt className="text-ink-secondary">Slippage Tolerance</dt>
                  <dd className="flex items-center gap-1.5" role="group" aria-label="Slippage tolerance">
                    {SLIPPAGE_OPTIONS_BPS.map((bps) => {
                      const active = slippageBps === bps;
                      const label = `${(bps / 100).toFixed(1)}%`;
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
                    ? `High price impact (${formatBpsPercent(quote.price_impact_bps)}). Consider reducing the trade size before signing.`
                    : `Moderate price impact (${formatBpsPercent(quote.price_impact_bps)}). Review minimum received before confirming.`}
                </span>
              </div>
            )}

            {/* Offline preview disclosure */}
            {quoteSource === 'offline' && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-3 py-2.5 text-xs leading-relaxed text-brand-signal"
              >
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Showing an offline preview calculated from cached pool reserves. Live RPC
                  connection is required to submit a signed swap.
                </span>
              </div>
            )}

            {/* Quote / Submit errors */}
            {(quoteError || submitError) && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle px-3 py-2.5 text-xs leading-relaxed text-semantic-danger"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{submitError ?? quoteError}</span>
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
                <span>Connect Wallet to Swap</span>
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
                    {receipt.tokenOut} ({(receipt.slippageBps / 100).toFixed(1)}% slip)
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
