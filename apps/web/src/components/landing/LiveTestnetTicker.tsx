// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React from 'react';
import { Activity, AlertTriangle, Loader2, RefreshCw, WifiOff } from 'lucide-react';
import {
  formatAssetAmount,
  formatLastCheckedTime,
  useZekko,
} from '@zekko/provider';

function formatSupplyZko(totalIssuedZek: string, maxSupplyZek: string): string {
  try {
    const issued = formatAssetAmount(totalIssuedZek, 18, 0);
    const maxNum = BigInt(maxSupplyZek) / 10n ** 18n;
    const trillions = maxNum / 1_000_000_000_000n;
    const capLabel = trillions > 0n ? `${trillions.toString()}T ZKO` : `${maxNum.toString()} ZKO`;
    return `${issued} / ${capLabel}`;
  } catch {
    return '21T ZKO cap';
  }
}

export function LiveTestnetTicker(): React.ReactElement {
  const { rpcState, rpcUrl, retryRpcProbe } = useZekko();
  const { status, info, lastCheckedAt, chainIdMismatch, error } = rpcState;
  const hasLastKnown = info !== null;
  const lastCheckedLabel = formatLastCheckedTime(lastCheckedAt);

  return (
    <section
      aria-label="Live Testnet Telemetry"
      className="border-b border-hairline bg-surface"
    >
      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-xs" role="status" aria-live="polite">
            {status === 'checking' && (
              <>
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-ink-secondary motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span className="text-ink-secondary">Checking testnet…</span>
              </>
            )}

            {status === 'live' && info && (
              <>
                <Activity
                  className="h-3.5 w-3.5 text-semantic-ok"
                  aria-hidden="true"
                />
                <span className="text-ink-primary">
                  Live Telemetry ({info.chain_id})
                </span>
                <span className="text-ink-muted">
                  · last checked {lastCheckedLabel}
                </span>
              </>
            )}

            {status === 'stale' && (
              <>
                <AlertTriangle
                  className="h-3.5 w-3.5 text-brand-signal"
                  aria-hidden="true"
                />
                <span className="text-brand-signal">
                  Stale · last checked {lastCheckedLabel}
                </span>
              </>
            )}

            {status === 'unavailable' && (
              <>
                <WifiOff
                  className="h-3.5 w-3.5 text-brand-signal"
                  aria-hidden="true"
                />
                <span className="text-brand-signal">
                  {chainIdMismatch
                    ? error ?? `RPC unavailable — chain ID mismatch (${rpcUrl})`
                    : `RPC unavailable (${rpcUrl})`}
                  {hasLastKnown ? ` · showing last-known from ${lastCheckedLabel}` : ''}
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => retryRpcProbe()}
            className="inline-flex items-center gap-1.5 rounded-xs border border-hairline bg-void px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
          >
            <RefreshCw
              className={`h-3 w-3 ${status === 'checking' ? 'animate-spin motion-reduce:animate-none' : ''}`}
              aria-hidden="true"
            />
            <span>{status === 'unavailable' ? 'Retry' : 'Refresh'}</span>
          </button>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
            <dt className="flex items-center justify-between text-xs text-ink-secondary">
              <span>Block Height</span>
              {hasLastKnown && status !== 'live' && (
                <span className="font-mono text-[10px] text-ink-muted">Last known</span>
              )}
            </dt>
            <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {info ? `#${info.height.toLocaleString()}` : '—'}
            </dd>
          </div>
          <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
            <dt className="flex items-center justify-between text-xs text-ink-secondary">
              <span>Verified PQ Txs</span>
              {hasLastKnown && status !== 'live' && (
                <span className="font-mono text-[10px] text-ink-muted">Last known</span>
              )}
            </dt>
            <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {info
                ? `${info.pq_verified_txs.toLocaleString()} / ${info.total_txs.toLocaleString()}`
                : '—'}
            </dd>
          </div>
          <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
            <dt className="flex items-center justify-between text-xs text-ink-secondary">
              <span>Issued / Supply Cap</span>
              {hasLastKnown && status !== 'live' && (
                <span className="font-mono text-[10px] text-ink-muted">Last known</span>
              )}
            </dt>
            <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {info
                ? formatSupplyZko(info.total_issued_zek, info.max_supply_zek)
                : '—'}
            </dd>
          </div>
          <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
            <dt className="flex items-center justify-between text-xs text-ink-secondary">
              <span>Avg Block Time</span>
              {hasLastKnown && status !== 'live' && (
                <span className="font-mono text-[10px] text-ink-muted">Last known</span>
              )}
            </dt>
            <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {info
                ? `${(info.avg_block_time_ms / 1000).toFixed(2)} s`
                : '—'}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
