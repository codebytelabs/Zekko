// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Clock,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  isValidZkAddress,
  useZekko,
  type AddressSummary,
  type TxRecord,
  type WsConnectionStatus,
  type WsEvent,
} from '@zekko/provider';
import { DualSealBadge } from '@/components/layout/DualSealBadge';
import { AddressQrMatrix } from './AddressQrMatrix';
import {
  CopyButton,
  ExplorerBreadcrumb,
  ExplorerErrorBanner,
  TxStatusBadge,
  TxTypeBadge,
  WsStatusBadge,
} from './ExplorerBadges';
import {
  formatAssetSafe,
  formatHash,
  formatTimestampUtc,
  getAddressPendingTxs,
  isLinkableAddress,
  isZeroBaseUnits,
  type AddressSummaryWithPending,
} from './format';

const POLL_INTERVAL_MS = 4_000;

function safeDecodeParam(value: string): string {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

function renderTxRow(
  tx: TxRecord,
  normalizedAddress: string,
  isPending: boolean
): React.ReactElement {
  const isSender = tx.from.toLowerCase() === normalizedAddress;
  const isReceiver = tx.to.toLowerCase() === normalizedAddress;
  const direction =
    tx.tx_type.toLowerCase() === 'swap'
      ? 'SWAP'
      : isSender && isReceiver
        ? 'SELF'
        : isSender
          ? 'OUT'
          : 'IN';
  const counterparty = isSender ? tx.to : tx.from;

  return (
    <tr
      key={tx.tx_id}
      data-testid={isPending ? 'addr-pending-row' : 'addr-tx-row'}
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
      <td className="px-4 py-3">
        <span
          className={`inline-flex rounded-xs border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
            direction === 'IN'
              ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
              : direction === 'OUT'
                ? 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                : 'border-hairline bg-raised text-ink-secondary'
          }`}
        >
          {direction}
        </span>
      </td>
      <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
        {isLinkableAddress(counterparty) ? (
          <Link
            href={`/explorer/address/${encodeURIComponent(counterparty)}`}
            className="hover:text-brand-primary"
          >
            {formatHash(counterparty, 7, 5)}
          </Link>
        ) : (
          <span>{counterparty}</span>
        )}
      </td>
      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-primary">
        {formatAssetSafe(tx.amount, tx.asset, 6)}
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
      <td className="px-4 py-3">
        <TxStatusBadge status={isPending ? 'pending' : tx.status} />
      </td>
      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-secondary">
        {formatTimestampUtc(tx.timestamp_unix)}
      </td>
    </tr>
  );
}

export function AddressDetailClient({
  addressParam,
}: {
  addressParam: string;
}): React.ReactElement {
  const { rpcClient, rpcUrl, rpcReady } = useZekko();
  const [summary, setSummary] = useState<AddressSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');

  const requestSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const hasPendingRef = useRef<boolean>(false);

  const decodedAddress = safeDecodeParam(addressParam);
  const validZk = isValidZkAddress(decodedAddress);
  const queryAddress = validZk ? decodedAddress.toLowerCase() : decodedAddress;
  const normalizedAddress = queryAddress.toLowerCase();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadAddress = useCallback(
    async (silent = false): Promise<void> => {
      if (!queryAddress) {
        setError('Address parameter is empty.');
        setLoading(false);
        return;
      }

      const seq = ++requestSeqRef.current;
      if (!silent) {
        setLoading((prev) => prev || summary === null);
      } else {
        setRefreshing(true);
      }

      try {
        const data = await rpcClient.getAddress(queryAddress);
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        setSummary(data);
        setError(null);
      } catch (err) {
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : `Failed to fetch address ${formatHash(queryAddress, 8, 6)}.`
        );
      } finally {
        if (mountedRef.current && seq === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [queryAddress, rpcClient, summary]
  );

  // Use a ref so polling/WS callbacks always invoke the latest loader without restarting timers.
  const loadAddressRef = useRef(loadAddress);
  loadAddressRef.current = loadAddress;

  // Initial load on RPC/address change
  useEffect(() => {
    if (!rpcReady) return;
    setSummary(null);
    setError(null);
    setLoading(true);
    void loadAddressRef.current(false);
  }, [queryAddress, rpcReady, rpcUrl]);

  // 4s polling while tab is visible + immediate refresh on visibilitychange/focus
  useEffect(() => {
    if (!rpcReady || !queryAddress) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadAddressRef.current(true);
      }
    }, POLL_INTERVAL_MS);

    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        void loadAddressRef.current(true);
      }
    };

    const handleFocus = (): void => {
      void loadAddressRef.current(true);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [queryAddress, rpcReady, rpcUrl]);

  // WebSocket live updates for instant pending admission & confirmation
  useEffect(() => {
    if (!rpcReady || !queryAddress) return;

    const handleEvent = (event: WsEvent): void => {
      if (event.type === 'tx') {
        const tx = event.data;
        const touchesAddress =
          tx.from.toLowerCase() === normalizedAddress ||
          tx.to.toLowerCase() === normalizedAddress;
        if (!touchesAddress) return;

        // Optimistically merge WS event so the row appears/updates immediately without waiting for HTTP round-trip
        setSummary((prev) => {
          if (!prev) return prev;
          const extended = prev as AddressSummaryWithPending;
          const existingPending = Array.isArray(extended.pending_txs)
            ? extended.pending_txs
            : [];
          const txIdLower = tx.tx_id.toLowerCase();

          if (tx.status.toLowerCase() === 'confirmed') {
            const nextPending = existingPending.filter(
              (item) => item.tx_id.toLowerCase() !== txIdLower
            );
            const nextConfirmed = [
              tx,
              ...prev.txs.filter((item) => item.tx_id.toLowerCase() !== txIdLower),
            ];
            return {
              ...prev,
              txs: nextConfirmed,
              pending_txs: nextPending,
              pending_count: nextPending.length,
            };
          }

          const alreadyConfirmed = prev.txs.some(
            (item) => item.tx_id.toLowerCase() === txIdLower
          );
          if (alreadyConfirmed) return prev;

          const nextPending = [
            { ...tx, status: 'pending' },
            ...existingPending.filter(
              (item) => item.tx_id.toLowerCase() !== txIdLower
            ),
          ];
          return {
            ...prev,
            pending_txs: nextPending,
            pending_count: nextPending.length,
          };
        });

        void loadAddressRef.current(true);
      } else if (event.type === 'block') {
        if (event.data.tx_count > 0 || hasPendingRef.current) {
          void loadAddressRef.current(true);
        }
      }
    };

    const unsubscribe = rpcClient.subscribeLiveEvents(handleEvent, setWsStatus);
    return () => {
      unsubscribe();
    };
  }, [normalizedAddress, queryAddress, rpcClient, rpcReady, rpcUrl]);

  const pendingTxs = useMemo(
    () => (summary ? getAddressPendingTxs(summary) : []),
    [summary]
  );

  useEffect(() => {
    hasPendingRef.current = pendingTxs.length > 0;
  }, [pendingTxs.length]);

  const confirmedTxs = summary?.txs ?? [];
  const allZeroBalances = summary
    ? isZeroBaseUnits(summary.balances.tZKO) &&
      isZeroBaseUnits(summary.balances.tUSDC) &&
      isZeroBaseUnits(summary.balances.tWBTC)
    : true;
  const isUnknownAddress =
    summary !== null &&
    summary.tx_count === 0 &&
    summary.nonce === 0 &&
    allZeroBalances &&
    pendingTxs.length === 0 &&
    confirmedTxs.length === 0;
  const isPendingOnly =
    summary !== null && pendingTxs.length > 0 && confirmedTxs.length === 0;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <ExplorerBreadcrumb
        items={[{ label: `Address ${formatHash(queryAddress, 8, 6)}` }]}
      />

      <header className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center gap-2 font-mono text-xs text-brand-primary">
                <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Account Overview</span>
              </div>

              {validZk ? (
                <span className="inline-flex items-center gap-1.5 rounded-sm border border-semantic-ok/40 bg-semantic-ok-subtle px-2.5 py-0.5 font-mono text-xs font-medium text-semantic-ok">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>LOW — FIPS 204 Bound</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-2.5 py-0.5 font-mono text-xs font-medium text-brand-signal">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Non-Standard / System Identifier</span>
                </span>
              )}

              <WsStatusBadge status={wsStatus} />

              <button
                type="button"
                onClick={() => void loadAddress(true)}
                disabled={refreshing}
                aria-label="Refresh address state"
                className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3 w-3 shrink-0 ${
                    refreshing ? 'animate-spin motion-reduce:animate-none' : ''
                  }`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <h1 className="break-all font-mono text-base font-semibold tabular-nums text-ink-primary sm:text-lg">
                {queryAddress}
              </h1>
              <CopyButton
                value={queryAddress}
                label="Copy zk1 address"
                text="Copy Address"
              />
            </div>

            {summary && (
              <dl className="flex flex-wrap gap-6 pt-1 text-xs">
                <div>
                  <dt className="font-mono text-ink-secondary">Current Nonce</dt>
                  <dd
                    data-testid="addr-nonce"
                    className="mt-0.5 font-mono text-base font-semibold tabular-nums text-ink-primary"
                  >
                    {summary.nonce.toLocaleString()}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-ink-secondary">Total Transactions</dt>
                  <dd className="mt-0.5 flex items-baseline gap-2">
                    <span
                      data-testid="addr-tx-count"
                      className="font-mono text-base font-semibold tabular-nums text-ink-primary"
                    >
                      {summary.tx_count.toLocaleString()}
                    </span>
                    {pendingTxs.length > 0 && (
                      <span className="font-mono text-xs font-medium text-brand-signal">
                        (+{pendingTxs.length} pending)
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-ink-secondary">Auto-Refresh</dt>
                  <dd className="mt-1 font-mono text-xs text-ink-secondary">
                    Every 4s while visible
                  </dd>
                </div>
              </dl>
            )}
          </div>

          <div className="shrink-0">
            <AddressQrMatrix address={queryAddress} />
          </div>
        </div>
      </header>

      {error && (
        <div className="mt-6">
          <ExplorerErrorBanner
            title={summary ? 'Live Refresh Failed' : 'Unable to Load Address'}
            message={error}
            rpcUrl={rpcUrl}
            onRetry={() => void loadAddress(summary !== null)}
          />
        </div>
      )}

      {loading && !summary && (
        <div className="mt-6 space-y-5" aria-busy="true" aria-label="Loading address details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="h-24 rounded-sm border border-hairline bg-surface opacity-60" />
            <div className="h-24 rounded-sm border border-hairline bg-surface opacity-60" />
            <div className="h-24 rounded-sm border border-hairline bg-surface opacity-60" />
          </div>
          <div className="h-64 rounded-md border border-hairline bg-surface opacity-60" />
        </div>
      )}

      {summary && (
        <>
          <section aria-label="Token Balances" className="mt-6">
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-sm border border-hairline bg-surface px-4 py-4">
                <dt className="font-mono text-xs text-ink-secondary">tZKO Balance</dt>
                <dd
                  data-testid="addr-balance-tzko"
                  className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-ink-primary"
                >
                  {formatAssetSafe(summary.balances.tZKO, 'tZKO', 6)}
                </dd>
              </div>
              <div className="rounded-sm border border-hairline bg-surface px-4 py-4">
                <dt className="font-mono text-xs text-ink-secondary">tUSDC Balance</dt>
                <dd className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-ink-primary">
                  {formatAssetSafe(summary.balances.tUSDC, 'tUSDC', 6)}
                </dd>
              </div>
              <div className="rounded-sm border border-hairline bg-surface px-4 py-4">
                <dt className="font-mono text-xs text-ink-secondary">tWBTC Balance</dt>
                <dd className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-ink-primary">
                  {formatAssetSafe(summary.balances.tWBTC, 'tWBTC', 8)}
                </dd>
              </div>
            </dl>
          </section>

          {isPendingOnly && (
            <div
              role="status"
              aria-live="polite"
              className="mt-6 flex items-start gap-2.5 rounded-md border border-brand-signal/40 bg-brand-signal-subtle px-4 py-3 text-sm text-ink-primary"
            >
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal" aria-hidden="true" />
              <div>
                <p className="font-mono text-xs font-semibold text-brand-signal">
                  Pending first transaction
                </p>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Waiting for block inclusion (~2 seconds). Balances, nonce, and confirmed transaction history update automatically.
                </p>
              </div>
            </div>
          )}

          <section
            aria-labelledby="address-history-heading"
            className="mt-8 overflow-hidden rounded-md border border-hairline bg-surface"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-5 py-3.5">
              <h2
                id="address-history-heading"
                className="font-display text-base font-semibold text-ink-primary"
              >
                Transaction History
              </h2>
              <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                {pendingTxs.length > 0 && (
                  <span className="text-brand-signal">
                    {pendingTxs.length} pending
                  </span>
                )}
                <span className="text-ink-secondary">
                  {confirmedTxs.length} confirmed
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead className="bg-void/60 font-mono text-ink-secondary">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Tx ID</th>
                    <th className="px-4 py-2.5 font-medium">Type</th>
                    <th className="px-4 py-2.5 font-medium">Direction</th>
                    <th className="px-4 py-2.5 font-medium">Counterparty</th>
                    <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                    <th className="px-4 py-2.5 font-medium">Dual Seal</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Time (UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingTxs.length === 0 && confirmedTxs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center">
                        {isUnknownAddress ? (
                          <div className="mx-auto max-w-md space-y-1.5">
                            <p className="font-mono text-sm font-semibold text-ink-primary">
                              Unknown address — never seen on-chain
                            </p>
                            <p className="text-xs text-ink-secondary">
                              This address has zero balances, nonce 0, and no recorded transactions. Submitted transactions appear within ~2 seconds of submission.
                            </p>
                          </div>
                        ) : (
                          <div className="mx-auto max-w-md space-y-1.5">
                            <p className="font-mono text-sm font-semibold text-ink-primary">
                              No transactions recorded yet
                            </p>
                            <p className="text-xs text-ink-secondary">
                              This address has existing on-chain state but zero indexed transactions. New transactions appear within ~2 seconds of submission.
                            </p>
                          </div>
                        )}
                      </td>
                    </tr>
                  ) : (
                    <>
                      {pendingTxs.map((tx) =>
                        renderTxRow(tx, normalizedAddress, true)
                      )}
                      {confirmedTxs.map((tx) =>
                        renderTxRow(tx, normalizedAddress, false)
                      )}
                    </>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
