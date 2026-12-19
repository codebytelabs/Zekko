// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Boxes, RefreshCw, WifiOff } from 'lucide-react';
import {
  useZekko,
  type BlockSummary,
  type ChainInfo,
  type TxRecord,
  type WsConnectionStatus,
  type WsEvent,
} from '@zekko/provider';
import { DualSealBadge } from '@/components/layout/DualSealBadge';
import {
  ExplorerErrorBanner,
  TxStatusBadge,
  TxTypeBadge,
  WsStatusBadge,
} from './ExplorerBadges';
import { ExplorerSearchBar } from './ExplorerSearchBar';
import {
  formatAssetSafe,
  formatHash,
  formatRelativeAge,
  formatSupplyCapSummary,
  isLinkableAddress,
  mergeLatestTxs,
} from './format';

const MAX_ROWS = 15;
const FALLBACK_POLL_MS = 10_000;

function KpiSkeleton(): React.ReactElement {
  return (
    <div className="rounded-sm border border-hairline bg-surface px-4 py-3.5">
      <div className="h-3 w-24 rounded-xs bg-raised opacity-60" />
      <div className="mt-2 h-6 w-32 rounded-xs bg-raised opacity-60" />
    </div>
  );
}

function TableSkeletonRows({ cols }: { cols: number }): React.ReactElement {
  return (
    <>
      {[0, 1, 2, 3, 4].map((row) => (
        <tr key={row} className="border-t border-hairline">
          {Array.from({ length: cols }).map((_, col) => (
            <td key={col} className="px-4 py-3">
              <div className="h-4 w-20 rounded-xs bg-raised opacity-60" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export function ExplorerHomeClient(): React.ReactElement {
  const { rpcClient, rpcUrl, rpcReady } = useZekko();
  const [info, setInfo] = useState<ChainInfo | null>(null);
  const [blocks, setBlocks] = useState<BlockSummary[]>([]);
  const [txs, setTxs] = useState<TxRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const mountedRef = useRef<boolean>(true);
  const hasPendingRef = useRef<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSnapshot = useCallback(
    async (isManual = false): Promise<void> => {
      if (isManual) setRefreshing(true);
      try {
        const [nextInfo, nextBlocks, nextTxs] = await Promise.all([
          rpcClient.getInfo(),
          rpcClient.getBlocks(MAX_ROWS),
          rpcClient.getTxs(MAX_ROWS),
        ]);
        if (!mountedRef.current) return;
        setInfo(nextInfo);
        setBlocks(nextBlocks.blocks);
        setTxs((prev) => {
          const retainedPending =
            nextInfo.mempool_depth > 0
              ? prev.filter((t) => t.status.toLowerCase() !== 'confirmed')
              : [];
          return mergeLatestTxs([...nextTxs.txs, ...retainedPending], MAX_ROWS);
        });
        setError(null);
        setNowMs(Date.now());
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to reach zekko-testnet-1 RPC node.'
        );
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [rpcClient]
  );

  const loadSnapshotRef = useRef(loadSnapshot);
  loadSnapshotRef.current = loadSnapshot;

  useEffect(() => {
    if (!rpcReady) return;
    setLoading(true);
    void loadSnapshotRef.current(false);
  }, [rpcReady, rpcUrl]);

  // Relative timestamp ticker
  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 5_000);
    return () => window.clearInterval(tick);
  }, []);

  // Fallback visible-tab polling whenever WebSocket is not connected
  useEffect(() => {
    if (!rpcReady || wsStatus === 'connected') return;
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadSnapshotRef.current(false);
      }
    }, FALLBACK_POLL_MS);
    return () => window.clearInterval(poll);
  }, [rpcReady, rpcUrl, wsStatus]);

  // Refresh immediately when returning to a background tab
  useEffect(() => {
    if (!rpcReady) return;
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        void loadSnapshotRef.current(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [rpcReady, rpcUrl]);

  // Live WebSocket subscription
  useEffect(() => {
    if (!rpcReady) return;
    const handleEvent = (event: WsEvent): void => {
      setNowMs(Date.now());
      if (event.type === 'block') {
        const incoming = event.data;
        setBlocks((prev) => {
          const filtered = prev.filter((b) => b.height !== incoming.height);
          return [incoming, ...filtered]
            .sort((a, b) => b.height - a.height)
            .slice(0, MAX_ROWS);
        });
        setInfo((prev) =>
          prev
            ? {
                ...prev,
                height: Math.max(prev.height, incoming.height),
                state_root: incoming.state_root,
              }
            : prev
        );
        void rpcClient
          .getInfo()
          .then((fresh) => {
            if (!mountedRef.current) return;
            setInfo(fresh);
            setError(null);
          })
          .catch(() => {
            // Keep existing snapshot if a single background refresh drops
          });

        if (incoming.tx_count > 0 || hasPendingRef.current) {
          void rpcClient
            .getTxs(MAX_ROWS)
            .then((freshTxs) => {
              if (!mountedRef.current) return;
              setTxs(mergeLatestTxs(freshTxs.txs, MAX_ROWS));
            })
            .catch(() => {
              // Keep existing rows on transient failure
            });
        }
      } else if (event.type === 'tx') {
        const incomingTx = event.data;
        setTxs((prev) => mergeLatestTxs([incomingTx, ...prev], MAX_ROWS));
        void rpcClient
          .getInfo()
          .then((fresh) => {
            if (!mountedRef.current) return;
            setInfo(fresh);
          })
          .catch(() => {
            // Keep existing KPIs if single info refresh fails
          });
      }
    };

    const unsubscribe = rpcClient.subscribeLiveEvents(handleEvent, setWsStatus);
    return () => {
      unsubscribe();
    };
  }, [rpcClient, rpcReady, rpcUrl]);

  const pendingCount = useMemo(
    () => txs.filter((tx) => tx.status.toLowerCase() !== 'confirmed').length,
    [txs]
  );

  useEffect(() => {
    hasPendingRef.current = pendingCount > 0;
  }, [pendingCount]);

  const displayedMempoolDepth = info
    ? Math.max(info.mempool_depth, pendingCount)
    : pendingCount;

  const supplySummary = info
    ? formatSupplyCapSummary(info.total_issued_zek, info.max_supply_zek)
    : null;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <header className="flex flex-col gap-4 border-b border-hairline pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 font-mono text-xs text-brand-primary">
            <Boxes className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>zekko-testnet-1 Block Explorer</span>
          </div>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-ink-primary sm:text-4xl">
            Live Post-Quantum Ledger
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-ink-secondary">
            Inspect blocks, transfers, faucet drips, and AMM swaps. Open any transaction to re-verify its NIST FIPS 204 ML-DSA HybridEnvelope locally in browser WebAssembly.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <WsStatusBadge status={wsStatus} />
          <button
            type="button"
            onClick={() => void loadSnapshot(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-border-strong hover:bg-raised disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${
                refreshing ? 'animate-spin motion-reduce:animate-none' : ''
              }`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {(wsStatus === 'reconnecting' || wsStatus === 'disconnected') && !error && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-4 py-2.5 text-xs text-ink-primary"
        >
          <div className="flex items-center gap-2">
            {wsStatus === 'reconnecting' ? (
              <RefreshCw
                className="h-3.5 w-3.5 shrink-0 animate-spin text-brand-signal motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-brand-signal" aria-hidden="true" />
            )}
            <span>
              {wsStatus === 'reconnecting'
                ? 'Live WebSocket stream interrupted — reconnecting automatically while polling every 10s.'
                : 'Live WebSocket disconnected — falling back to HTTP polling every 10s.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadSnapshot(true)}
            className="font-mono font-medium text-brand-primary hover:underline"
          >
            Refresh now
          </button>
        </div>
      )}

      <section aria-label="Search Explorer" className="py-6">
        <ExplorerSearchBar />
      </section>

      {error && (
        <div className="mb-6">
          <ExplorerErrorBanner
            title="RPC Unreachable"
            message={error}
            rpcUrl={rpcUrl}
            onRetry={() => void loadSnapshot(true)}
          />
        </div>
      )}

      <section aria-label="Live Testnet KPIs" className="mb-8">
        {loading && !info ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <KpiSkeleton />
            <KpiSkeleton />
            <KpiSkeleton />
            <KpiSkeleton />
            <KpiSkeleton />
          </div>
        ) : (
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-sm border border-hairline bg-surface px-4 py-3.5">
              <dt className="text-xs text-ink-secondary">Block Height</dt>
              <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink-primary">
                {info ? `#${info.height.toLocaleString()}` : '--'}
              </dd>
            </div>
            <div className="rounded-sm border border-hairline bg-surface px-4 py-3.5">
              <dt className="text-xs text-ink-secondary">Mempool Depth</dt>
              <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink-primary">
                <span className={displayedMempoolDepth > 0 ? 'text-brand-signal' : 'text-ink-primary'}>
                  {info ? displayedMempoolDepth.toLocaleString() : '--'}
                </span>
                {info && (
                  <span className="ml-2 text-xs font-normal text-ink-secondary">
                    {displayedMempoolDepth === 1 ? 'pending tx' : 'pending txs'}
                  </span>
                )}
              </dd>
            </div>
            <div className="rounded-sm border border-hairline bg-surface px-4 py-3.5">
              <dt className="text-xs text-ink-secondary">Total PQ Verified Txs</dt>
              <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink-primary">
                {info ? info.pq_verified_txs.toLocaleString() : '--'}
                {info && (
                  <span className="ml-2 text-xs font-normal text-ink-secondary">
                    / {info.total_txs.toLocaleString()} total
                  </span>
                )}
              </dd>
            </div>
            <div className="rounded-sm border border-hairline bg-surface px-4 py-3.5">
              <dt className="text-xs text-ink-secondary">Avg Block Time</dt>
              <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink-primary">
                {info ? `${Math.round(info.avg_block_time_ms).toLocaleString()} ms` : '--'}
              </dd>
            </div>
            <div className="rounded-sm border border-hairline bg-surface px-4 py-3.5">
              <dt className="text-xs text-ink-secondary">Total Issued / 21T ZKO Cap</dt>
              <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink-primary">
                {supplySummary ? (
                  <span>
                    {supplySummary.issuedLabel}
                    <span className="block text-xs font-normal text-ink-secondary">
                      Cap: {supplySummary.capLabel}
                    </span>
                  </span>
                ) : (
                  '--'
                )}
              </dd>
            </div>
          </dl>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section
          aria-labelledby="latest-blocks-heading"
          className="overflow-hidden rounded-md border border-hairline bg-surface"
        >
          <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
            <h2
              id="latest-blocks-heading"
              className="font-display text-base font-semibold text-ink-primary"
            >
              Latest Blocks
            </h2>
            <span className="font-mono text-xs tabular-nums text-ink-secondary">
              {blocks.length} shown
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="bg-void/60 font-mono text-ink-secondary">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Height</th>
                  <th className="px-4 py-2.5 font-medium">Hash</th>
                  <th className="px-4 py-2.5 text-right font-medium">Txs / PQ</th>
                  <th className="px-4 py-2.5 text-right font-medium">Reward</th>
                  <th className="px-4 py-2.5 text-right font-medium">Age</th>
                </tr>
              </thead>
              <tbody>
                {loading && blocks.length === 0 ? (
                  <TableSkeletonRows cols={5} />
                ) : blocks.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-8 text-center text-sm text-ink-secondary"
                    >
                      {error
                        ? 'Blocks unavailable while RPC is unreachable.'
                        : 'No blocks indexed yet on this node.'}
                    </td>
                  </tr>
                ) : (
                  blocks.map((block) => (
                    <tr
                      key={block.height}
                      className="border-t border-hairline transition-colors hover:bg-raised/60"
                    >
                      <td className="px-4 py-3 font-mono font-semibold tabular-nums">
                        <Link
                          href={`/explorer/block/${block.height}`}
                          className="text-brand-primary hover:underline"
                        >
                          #{block.height.toLocaleString()}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                        <Link
                          href={`/explorer/block/${block.height}`}
                          className="hover:text-ink-primary"
                        >
                          {formatHash(block.hash, 8, 6)}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-primary">
                        {block.tx_count}
                        <span className="text-ink-secondary"> / {block.pq_tx_count} PQ</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-primary">
                        {formatAssetSafe(block.block_reward_zek, 'tZKO', 4)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-secondary">
                        {formatRelativeAge(block.timestamp_unix, nowMs)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section
          aria-labelledby="latest-txs-heading"
          className="overflow-hidden rounded-md border border-hairline bg-surface"
        >
          <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
            <h2
              id="latest-txs-heading"
              className="font-display text-base font-semibold text-ink-primary"
            >
              Latest Transactions
            </h2>
            <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
              {pendingCount > 0 && (
                <span className="text-brand-signal">
                  {pendingCount} pending
                </span>
              )}
              <span className="text-ink-secondary">{txs.length} shown</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-void/60 font-mono text-ink-secondary">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Tx ID</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">From / To</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-4 py-2.5 font-medium">Seal</th>
                  <th className="px-4 py-2.5 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {loading && txs.length === 0 ? (
                  <TableSkeletonRows cols={6} />
                ) : txs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-sm text-ink-secondary"
                    >
                      {error
                        ? 'Transactions unavailable while RPC is unreachable.'
                        : 'No transactions confirmed or queued yet. Claim from the faucet to broadcast your first PQ transaction.'}
                    </td>
                  </tr>
                ) : (
                  txs.map((tx) => {
                    const isPending = tx.status.toLowerCase() !== 'confirmed';
                    return (
                      <tr
                        key={tx.tx_id}
                        className={`border-t border-hairline transition-colors hover:bg-raised/60 ${
                          isPending ? 'bg-brand-signal-subtle/30' : ''
                        }`}
                      >
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <Link
                            href={`/explorer/tx/${tx.tx_id}`}
                            className="font-medium text-brand-primary hover:underline"
                          >
                            {formatHash(tx.tx_id, 8, 6)}
                          </Link>
                        </td>
                        <td className="px-4 py-3">
                          <TxTypeBadge txType={tx.tx_type} />
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                          <div className="space-y-0.5">
                            <div>
                              {isLinkableAddress(tx.from) ? (
                                <Link
                                  href={`/explorer/address/${encodeURIComponent(tx.from)}`}
                                  className="hover:text-brand-primary"
                                >
                                  {formatHash(tx.from, 7, 5)}
                                </Link>
                              ) : (
                                <span>{tx.from}</span>
                              )}
                            </div>
                            <div className="text-ink-primary">
                              {isLinkableAddress(tx.to) ? (
                                <Link
                                  href={`/explorer/address/${encodeURIComponent(tx.to)}`}
                                  className="hover:text-brand-primary"
                                >
                                  {formatHash(tx.to, 7, 5)}
                                </Link>
                              ) : (
                                <span>{tx.to}</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-primary">
                          {formatAssetSafe(tx.amount, tx.asset, 4)}
                        </td>
                        <td className="px-4 py-3">
                          <DualSealBadge
                            scheme={tx.scheme}
                            classicalSigBytes={tx.classical_sig_bytes}
                            pqSigBytes={tx.pq_sig_bytes}
                            pqVerified={tx.pq_verified}
                            compact
                          />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <TxStatusBadge status={tx.status} />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
