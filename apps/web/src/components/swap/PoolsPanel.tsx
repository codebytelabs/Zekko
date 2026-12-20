// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React from 'react';
import { Database, RefreshCw } from 'lucide-react';
import type { AmmPoolState } from '@zekko/provider';
import {
  SUPPORTED_POOLS,
  formatBpsPercent,
  formatDisplayAmount,
  formatSpotPriceString,
  isTestnetAsset,
  type PoolPairConfig,
  type SupportedPoolId,
} from './swapMath';
import { TokenBadge } from './TokenBadge';

export interface PoolsPanelProps {
  pools: readonly AmmPoolState[];
  activePoolId: SupportedPoolId;
  onSelectPool: (poolId: SupportedPoolId) => void;
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export function PoolsPanel({
  pools,
  activePoolId,
  onSelectPool,
  isLoading,
  error,
  onRefresh,
}: PoolsPanelProps): React.ReactElement {
  const poolById = new Map<string, AmmPoolState>();
  for (const pool of pools) {
    poolById.set(pool.pool_id, pool);
  }

  const defaultPools = SUPPORTED_POOLS.filter((cfg) => cfg.tier === 'default');
  const experimentalPools = SUPPORTED_POOLS.filter((cfg) => cfg.tier === 'experimental');

  const renderPoolCard = (cfg: PoolPairConfig): React.ReactElement => {
    const live = poolById.get(cfg.poolId);
    const isSelected = activePoolId === cfg.poolId;
    const tokenA = live && isTestnetAsset(live.token_a) ? live.token_a : cfg.tokenA;
    const tokenB = live && isTestnetAsset(live.token_b) ? live.token_b : cfg.tokenB;
    const feeBps = live?.fee_bps ?? 30;
    const spotBPerA = formatSpotPriceString(live?.spot_price_b_per_a);
    const spotAPerB = formatSpotPriceString(live?.spot_price_a_per_b);

    return (
      <button
        key={cfg.poolId}
        type="button"
        onClick={() => onSelectPool(cfg.poolId)}
        aria-pressed={isSelected}
        className={`block w-full px-5 py-4 text-left transition-colors duration-150 ${
          isSelected
            ? 'bg-brand-primary-subtle/50'
            : 'bg-surface hover:bg-raised/60'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center -space-x-1.5">
              <TokenBadge asset={tokenA} size="sm" />
              <TokenBadge asset={tokenB} size="sm" />
            </div>
            <div className="min-w-0">
              <span className="font-mono text-sm font-semibold text-ink-primary">
                {cfg.poolId}
              </span>
              {cfg.assetNote && (
                <p className="mt-0.5 text-xs font-medium text-brand-signal">
                  {cfg.assetNote}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {cfg.badgeLabel && (
              <span className="rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-2 py-0.5 font-mono text-xs font-medium text-brand-signal">
                {cfg.badgeLabel}
              </span>
            )}
            <span className="rounded-sm border border-hairline bg-raised px-2 py-0.5 font-mono text-xs tabular-nums text-ink-secondary">
              Fee {formatBpsPercent(feeBps)}
            </span>
            {isSelected && (
              <span className="rounded-sm border border-brand-primary/40 bg-brand-primary-subtle px-2 py-0.5 font-mono text-xs font-medium text-brand-primary">
                Active
              </span>
            )}
          </div>
        </div>

        {live ? (
          <dl className="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div className="min-w-0">
              <dt className="text-ink-secondary">Reserve {tokenA}</dt>
              <dd className="mt-0.5 truncate font-mono font-medium tabular-nums text-ink-primary">
                {formatDisplayAmount(live.reserve_a, tokenA, tokenA === 'tWBTC' ? 8 : 2)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink-secondary">Reserve {tokenB}</dt>
              <dd className="mt-0.5 truncate font-mono font-medium tabular-nums text-ink-primary">
                {formatDisplayAmount(live.reserve_b, tokenB, tokenB === 'tWBTC' ? 8 : 2)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink-secondary">
                Spot (1 {tokenA})
              </dt>
              <dd className="mt-0.5 truncate font-mono tabular-nums text-ink-primary">
                {spotBPerA} {tokenB}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink-secondary">
                Spot (1 {tokenB})
              </dt>
              <dd className="mt-0.5 truncate font-mono tabular-nums text-ink-primary">
                {spotAPerB} {tokenA}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink-secondary">Total Swaps</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-ink-primary">
                {live.swap_count.toLocaleString()}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink-secondary">
                Volume ({tokenA})
              </dt>
              <dd className="mt-0.5 truncate font-mono tabular-nums text-ink-primary">
                {formatDisplayAmount(live.volume_a, tokenA, 2)}
              </dd>
            </div>
          </dl>
        ) : isLoading ? (
          <div className="mt-3 grid grid-cols-2 gap-3" aria-hidden="true">
            <div className="h-9 rounded-sm bg-raised" />
            <div className="h-9 rounded-sm bg-raised" />
          </div>
        ) : (
          <p className="mt-3 text-xs text-ink-secondary">
            Pool telemetry unavailable while RPC node is offline.
          </p>
        )}
      </button>
    );
  };

  return (
    <section
      aria-labelledby="pools-heading"
      className="min-w-0 rounded-md border border-hairline bg-surface"
    >
      <div className="flex items-center justify-between gap-3 border-b border-hairline px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <Database
            className="h-4 w-4 shrink-0 text-brand-primary"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h2
              id="pools-heading"
              className="font-display text-base font-semibold tracking-tight text-ink-primary"
            >
              Liquidity Pools
            </h2>
            <p className="text-xs text-ink-secondary">
              Constant-product AMM (x * y = k) reserves
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          aria-label="Refresh pool reserves"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border border-hairline bg-raised text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin motion-reduce:animate-none' : ''}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {error && (
        <div className="border-b border-hairline bg-semantic-danger-subtle px-5 py-3 text-xs text-semantic-danger">
          {error}
        </div>
      )}

      <div className="divide-y divide-hairline">
        {defaultPools.map((cfg) => renderPoolCard(cfg))}
      </div>

      {experimentalPools.length > 0 && (
        <div className="border-t border-hairline">
          <div className="border-b border-hairline bg-raised/40 px-5 py-2">
            <h3 className="font-mono text-xs font-medium uppercase tracking-wide text-ink-secondary">
              Experimental pools
            </h3>
          </div>
          <div className="divide-y divide-hairline">
            {experimentalPools.map((cfg) => renderPoolCard(cfg))}
          </div>
        </div>
      )}
    </section>
  );
}
