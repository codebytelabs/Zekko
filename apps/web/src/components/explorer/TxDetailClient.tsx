// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRightLeft,
  Clock,
  RefreshCw,
  Repeat2,
  SearchX,
} from 'lucide-react';
import {
  useZekko,
  type TxRecord,
  type WsEvent,
} from '@zekko/provider';
import { DualSealBadge } from '@/components/layout/DualSealBadge';
import {
  CopyButton,
  ExplorerBreadcrumb,
  ExplorerErrorBanner,
  TxStatusBadge,
  TxTypeBadge,
} from './ExplorerBadges';
import {
  formatAssetSafe,
  formatHash,
  formatTimestampUtc,
  isHttpNotFoundError,
  isLinkableAddress,
} from './format';
import { ProofInspectorCard } from './ProofInspectorCard';

const PENDING_POLL_INTERVAL_MS = 1_000;
const PENDING_POLL_CAP_SECS = 60;
const NOT_FOUND_RETRY_INTERVAL_MS = 1_000;
const NOT_FOUND_RETRY_CAP_SECS = 10;

export function TxDetailClient({
  txidParam,
}: {
  txidParam: string;
}): React.ReactElement {
  const { rpcClient, rpcUrl, rpcReady } = useZekko();
  const [tx, setTx] = useState<TxRecord | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Propagation 404 retry state
  const [propagating, setPropagating] = useState<boolean>(false);
  const [propagationElapsedSecs, setPropagationElapsedSecs] = useState<number>(0);
  const [notFoundFinal, setNotFoundFinal] = useState<boolean>(false);

  // Pending confirmation polling state
  const [pendingElapsedSecs, setPendingElapsedSecs] = useState<number>(0);
  const [pendingTimedOut, setPendingTimedOut] = useState<boolean>(false);

  const requestSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const notFoundStartedAtRef = useRef<number | null>(null);
  const pendingStartedAtRef = useRef<number | null>(null);
  const notFoundTimerRef = useRef<number | null>(null);

  const normalizedTxid = txidParam.trim().replace(/^0x/i, '').toLowerCase();

  const clearNotFoundTimer = useCallback((): void => {
    if (notFoundTimerRef.current !== null) {
      window.clearTimeout(notFoundTimerRef.current);
      notFoundTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearNotFoundTimer();
    };
  }, [clearNotFoundTimer]);

  const loadTx = useCallback(
    async (options?: { silent?: boolean; resetTimers?: boolean }): Promise<void> => {
      const silent = options?.silent ?? false;
      const resetTimers = options?.resetTimers ?? false;

      if (!normalizedTxid) {
        clearNotFoundTimer();
        setError('Transaction ID is empty.');
        setPropagating(false);
        setNotFoundFinal(false);
        setLoading(false);
        return;
      }

      if (resetTimers) {
        clearNotFoundTimer();
        notFoundStartedAtRef.current = null;
        pendingStartedAtRef.current = null;
        setPropagationElapsedSecs(0);
        setPendingElapsedSecs(0);
        setPendingTimedOut(false);
        setPropagating(false);
        setNotFoundFinal(false);
        setError(null);
      }

      const seq = ++requestSeqRef.current;
      if (!silent) {
        setLoading((prev) => prev || tx === null);
      }

      try {
        const record = await rpcClient.getTx(normalizedTxid);
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        clearNotFoundTimer();
        notFoundStartedAtRef.current = null;
        setPropagating(false);
        setNotFoundFinal(false);
        setError(null);
        setTx(record);

        if (record.status.toLowerCase() === 'confirmed') {
          pendingStartedAtRef.current = null;
          setPendingElapsedSecs(0);
          setPendingTimedOut(false);
        } else if (pendingStartedAtRef.current === null) {
          pendingStartedAtRef.current = Date.now();
          setPendingElapsedSecs(0);
          setPendingTimedOut(false);
        }
      } catch (err) {
        if (!mountedRef.current || seq !== requestSeqRef.current) return;

        if (isHttpNotFoundError(err)) {
          if (notFoundStartedAtRef.current === null) {
            notFoundStartedAtRef.current = Date.now();
          }
          const elapsedSecs = Math.min(
            NOT_FOUND_RETRY_CAP_SECS,
            Math.floor((Date.now() - notFoundStartedAtRef.current) / 1000)
          );
          setTx(null);
          setError(null);
          setPropagationElapsedSecs(elapsedSecs);

          if (elapsedSecs < NOT_FOUND_RETRY_CAP_SECS) {
            setPropagating(true);
            setNotFoundFinal(false);
            clearNotFoundTimer();
            notFoundTimerRef.current = window.setTimeout(() => {
              if (!mountedRef.current) return;
              void loadTxRef.current({ silent: true });
            }, NOT_FOUND_RETRY_INTERVAL_MS);
          } else {
            clearNotFoundTimer();
            setPropagating(false);
            setNotFoundFinal(true);
          }
          return;
        }

        clearNotFoundTimer();
        setPropagating(false);
        setNotFoundFinal(false);
        setError(
          err instanceof Error
            ? err.message
            : `Failed to fetch transaction ${formatHash(normalizedTxid, 8, 6)}.`
        );
      } finally {
        if (mountedRef.current && seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [clearNotFoundTimer, normalizedTxid, rpcClient, tx]
  );

  const loadTxRef = useRef(loadTx);
  loadTxRef.current = loadTx;

  // Initial fetch on txid/rpc change
  useEffect(() => {
    if (!rpcReady) return;
    setTx(null);
    setLoading(true);
    void loadTxRef.current({ silent: false, resetTimers: true });
    return () => {
      clearNotFoundTimer();
    };
  }, [clearNotFoundTimer, normalizedTxid, rpcReady, rpcUrl]);

  const isPending = tx !== null && tx.status.toLowerCase() === 'pending';

  // Pending tx polling every 1s up to 60s cap
  useEffect(() => {
    if (!rpcReady || !isPending || pendingTimedOut) return;

    if (pendingStartedAtRef.current === null) {
      pendingStartedAtRef.current = Date.now();
    }

    const interval = window.setInterval(() => {
      const startedAt = pendingStartedAtRef.current ?? Date.now();
      const elapsedSecs = Math.floor((Date.now() - startedAt) / 1000);
      setPendingElapsedSecs(Math.min(PENDING_POLL_CAP_SECS, elapsedSecs));

      if (elapsedSecs >= PENDING_POLL_CAP_SECS) {
        setPendingTimedOut(true);
        window.clearInterval(interval);
        return;
      }

      void loadTxRef.current({ silent: true });
    }, PENDING_POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [isPending, pendingTimedOut, rpcReady, rpcUrl]);

  // WebSocket fast-path for instant pending -> confirmed transition
  useEffect(() => {
    if (!rpcReady || !normalizedTxid) return;

    const handleEvent = (event: WsEvent): void => {
      if (event.type !== 'tx') return;
      if (event.data.tx_id.toLowerCase() !== normalizedTxid) return;

      clearNotFoundTimer();
      notFoundStartedAtRef.current = null;
      setPropagating(false);
      setNotFoundFinal(false);
      setError(null);
      setTx(event.data);

      if (event.data.status.toLowerCase() === 'confirmed') {
        pendingStartedAtRef.current = null;
        setPendingElapsedSecs(0);
        setPendingTimedOut(false);
      } else if (pendingStartedAtRef.current === null) {
        pendingStartedAtRef.current = Date.now();
        setPendingElapsedSecs(0);
        setPendingTimedOut(false);
      }
    };

    const unsubscribe = rpcClient.subscribeLiveEvents(handleEvent);
    return () => {
      unsubscribe();
    };
  }, [clearNotFoundTimer, normalizedTxid, rpcClient, rpcReady, rpcUrl]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <ExplorerBreadcrumb
        items={[{ label: `Tx ${formatHash(normalizedTxid, 8, 6)}` }]}
      />

      <header className="flex flex-col gap-4 border-b border-hairline pb-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 font-mono text-xs text-brand-primary">
            <ArrowRightLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Transaction Details</span>
          </div>
          {tx && (
            <>
              <TxTypeBadge txType={tx.tx_type} />
              <TxStatusBadge status={tx.status} dataTestId="tx-status" />
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <h1 className="break-all font-mono text-lg font-semibold tabular-nums text-ink-primary sm:text-xl">
            {normalizedTxid}
          </h1>
          <CopyButton value={normalizedTxid} label="Copy transaction ID" text="Copy" />
        </div>
      </header>

      {propagating && !tx && (
        <div
          role="status"
          aria-live="polite"
          className="mt-6 flex flex-wrap items-start justify-between gap-3 rounded-md border border-brand-signal/40 bg-brand-signal-subtle p-4 text-sm"
        >
          <div className="flex items-start gap-2.5">
            <RefreshCw
              className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-brand-signal motion-reduce:animate-none"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="font-mono text-xs font-semibold text-brand-signal">
                Not found — it may still be propagating, retrying…
              </p>
              <p className="text-xs text-ink-secondary">
                Checking node every 1s ({propagationElapsedSecs}s / {NOT_FOUND_RETRY_CAP_SECS}s) for{' '}
                <span className="font-mono">{formatHash(normalizedTxid, 8, 6)}</span>.
              </p>
            </div>
          </div>
        </div>
      )}

      {notFoundFinal && !tx && (
        <div
          role="status"
          className="mt-6 rounded-md border border-hairline bg-surface p-6"
        >
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <SearchX className="mt-0.5 h-5 w-5 shrink-0 text-ink-secondary" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="font-display text-base font-semibold text-ink-primary">
                  Transaction Not Found
                </h2>
                <p className="text-sm text-ink-secondary">
                  No transaction matching this ID was found after {NOT_FOUND_RETRY_CAP_SECS} seconds of retrying. Confirm the 64-character hex ID and active RPC endpoint.
                </p>
                <p className="break-all font-mono text-xs text-ink-secondary">
                  Active RPC: {rpcUrl}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => void loadTx({ silent: false, resetTimers: true })}
                className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-3 py-1.5 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-border-strong"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
              <Link
                href="/explorer"
                className="inline-flex items-center rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs font-medium text-ink-secondary transition-colors hover:text-ink-primary"
              >
                Back to Explorer
              </Link>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-6">
          <ExplorerErrorBanner
            title={tx ? 'Live Refresh Failed' : 'Unable to Load Transaction'}
            message={error}
            rpcUrl={rpcUrl}
            onRetry={() => void loadTx({ silent: tx !== null, resetTimers: tx === null })}
          />
        </div>
      )}

      {loading && !tx && !propagating && !notFoundFinal && (
        <div className="mt-6 space-y-5" aria-busy="true" aria-label="Loading transaction details">
          <div className="h-64 rounded-md border border-hairline bg-surface opacity-60" />
          <div className="h-80 rounded-md border border-hairline bg-surface opacity-60" />
        </div>
      )}

      {tx && (
        <div className="mt-6 space-y-6">
          {isPending && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-brand-signal/40 bg-brand-signal-subtle px-4 py-3 text-sm"
            >
              <div className="flex items-start gap-2.5">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal" aria-hidden="true" />
                <div>
                  <p className="font-mono text-xs font-semibold text-brand-signal">
                    {pendingTimedOut
                      ? 'Still pending after 60s — auto-polling paused'
                      : `Confirming in mempool — polling every 1s (${pendingElapsedSecs}s / ${PENDING_POLL_CAP_SECS}s)`}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    {pendingTimedOut
                      ? 'The node has not sealed this transaction into a block yet. Click Check Now to resume polling.'
                      : 'This page updates automatically as soon as the transaction is included in a block.'}
                  </p>
                </div>
              </div>
              {pendingTimedOut && (
                <button
                  type="button"
                  onClick={() => void loadTx({ silent: true, resetTimers: true })}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-border-strong hover:bg-raised"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Check Now</span>
                </button>
              )}
            </div>
          )}

          <section
            aria-label="Transaction Summary"
            className="rounded-md border border-hairline bg-surface"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-5 py-3.5">
              <h2 className="font-display text-base font-semibold text-ink-primary">
                Summary
              </h2>
              <DualSealBadge
                scheme={tx.scheme}
                envelope={tx.envelope}
                classicalSigBytes={tx.classical_sig_bytes}
                pqSigBytes={tx.pq_sig_bytes}
                pqVerified={tx.pq_verified}
                compact
              />
            </div>

            <dl className="divide-y divide-hairline text-sm">
              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">Block Height</dt>
                <dd className="font-mono text-xs tabular-nums sm:col-span-2">
                  {tx.block_height !== null ? (
                    <Link
                      href={`/explorer/block/${tx.block_height}`}
                      className="font-semibold text-brand-primary hover:underline"
                    >
                      #{tx.block_height.toLocaleString()}
                    </Link>
                  ) : (
                    <span className="text-brand-signal">Pending in mempool</span>
                  )}
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">Timestamp</dt>
                <dd className="font-mono text-xs tabular-nums text-ink-primary sm:col-span-2">
                  {formatTimestampUtc(tx.timestamp_unix)}
                  <span className="ml-2 text-ink-secondary">
                    (unix {tx.timestamp_unix})
                  </span>
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">From</dt>
                <dd className="flex flex-wrap items-center gap-2 sm:col-span-2">
                  {isLinkableAddress(tx.from) ? (
                    <Link
                      href={`/explorer/address/${encodeURIComponent(tx.from)}`}
                      className="break-all font-mono text-xs tabular-nums text-brand-primary hover:underline"
                    >
                      {tx.from}
                    </Link>
                  ) : (
                    <span className="break-all font-mono text-xs text-ink-primary">
                      {tx.from}
                    </span>
                  )}
                  <CopyButton value={tx.from} label="Copy sender address" />
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">To</dt>
                <dd className="flex flex-wrap items-center gap-2 sm:col-span-2">
                  {isLinkableAddress(tx.to) ? (
                    <Link
                      href={`/explorer/address/${encodeURIComponent(tx.to)}`}
                      className="break-all font-mono text-xs tabular-nums text-brand-primary hover:underline"
                    >
                      {tx.to}
                    </Link>
                  ) : (
                    <span className="break-all font-mono text-xs text-ink-primary">
                      {tx.to}
                    </span>
                  )}
                  <CopyButton value={tx.to} label="Copy recipient address" />
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">Amount</dt>
                <dd className="font-mono text-sm font-semibold tabular-nums text-ink-primary sm:col-span-2">
                  {formatAssetSafe(tx.amount, tx.asset, 18)}
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">Network Fee</dt>
                <dd className="font-mono text-xs tabular-nums text-ink-primary sm:col-span-2">
                  {formatAssetSafe(tx.fee_zek, 'tZKO', 18)}
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">Account Nonce</dt>
                <dd className="font-mono text-xs tabular-nums text-ink-primary sm:col-span-2">
                  {tx.nonce}
                </dd>
              </div>
            </dl>
          </section>

          {tx.swap_details && (
            <section
              aria-labelledby="swap-details-heading"
              className="rounded-md border border-brand-signal/40 bg-surface"
            >
              <div className="flex items-center gap-2 border-b border-hairline px-5 py-3.5">
                <Repeat2 className="h-4 w-4 text-brand-signal" aria-hidden="true" />
                <h2
                  id="swap-details-heading"
                  className="font-display text-base font-semibold text-ink-primary"
                >
                  AMM Swap Execution Details
                </h2>
              </div>

              <dl className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
                  <dt className="font-mono text-xs text-ink-secondary">Pool ID</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-ink-primary">
                    {tx.swap_details.pool_id}
                  </dd>
                </div>
                <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
                  <dt className="font-mono text-xs text-ink-secondary">Token In</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink-primary">
                    {formatAssetSafe(
                      tx.swap_details.amount_in,
                      tx.swap_details.token_in,
                      8
                    )}
                  </dd>
                </div>
                <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
                  <dt className="font-mono text-xs text-ink-secondary">Token Out</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-semantic-ok">
                    {formatAssetSafe(
                      tx.swap_details.amount_out,
                      tx.swap_details.token_out,
                      8
                    )}
                  </dd>
                </div>
                <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
                  <dt className="font-mono text-xs text-ink-secondary">Pool Fee</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink-primary">
                    {formatAssetSafe(
                      tx.swap_details.fee_amount,
                      tx.swap_details.token_in,
                      8
                    )}
                  </dd>
                </div>
              </dl>
            </section>
          )}

          <ProofInspectorCard tx={tx} />
        </div>
      )}
    </div>
  );
}
