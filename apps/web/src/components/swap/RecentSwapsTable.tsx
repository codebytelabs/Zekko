// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, History, RefreshCw } from 'lucide-react';
import type { TxRecord } from '@zekko/provider';
import { DualSealBadge } from '@/components/layout/DualSealBadge';
import {
  formatDisplayAmount,
  formatRelativeTime,
  shortenTxId,
} from './swapMath';

export interface RecentSwapsTableProps {
  swaps: readonly TxRecord[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export function RecentSwapsTable({
  swaps,
  isLoading,
  error,
  onRefresh,
}: RecentSwapsTableProps): React.ReactElement {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <section
      aria-labelledby="recent-swaps-heading"
      className="min-w-0 rounded-md border border-hairline bg-surface"
    >
      <div className="flex items-center justify-between gap-3 border-b border-hairline px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <History
            className="h-4 w-4 shrink-0 text-brand-primary"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h2
              id="recent-swaps-heading"
              className="font-display text-base font-semibold tracking-tight text-ink-primary"
            >
              Recent On-Chain Swaps
            </h2>
            <p className="text-xs text-ink-secondary">
              Latest FIPS 204 hybrid-signed AMM executions
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          aria-label="Refresh recent swaps"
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

      {swaps.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm font-medium text-ink-primary">
            {isLoading ? 'Loading recent swap executions...' : 'No recent AMM swaps yet'}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Sign a Buy or Sell swap above to execute against the live constant-product pools.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-hairline bg-raised/40 text-ink-secondary">
                <th scope="col" className="px-5 py-2.5 font-mono font-medium">
                  Transaction
                </th>
                <th scope="col" className="px-4 py-2.5 font-mono font-medium">
                  Swap
                </th>
                <th scope="col" className="px-4 py-2.5 font-mono font-medium">
                  Status
                </th>
                <th scope="col" className="px-4 py-2.5 font-mono font-medium">
                  Proof
                </th>
                <th scope="col" className="px-5 py-2.5 text-right font-mono font-medium">
                  Age
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {swaps.map((tx) => {
                const details = tx.swap_details;
                const isConfirmed = tx.status === 'confirmed';

                return (
                  <tr
                    key={tx.tx_id}
                    className="align-top transition-colors duration-150 hover:bg-raised/40"
                  >
                    <td className="px-5 py-3">
                      <Link
                        href={`/explorer/tx/${tx.tx_id}`}
                        className="inline-flex items-center gap-1 font-mono font-medium tabular-nums text-brand-primary hover:underline"
                      >
                        <span>{shortenTxId(tx.tx_id, 8, 6)}</span>
                        <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </Link>
                      {details && (
                        <div className="mt-0.5 font-mono text-[11px] text-ink-secondary">
                          {details.pool_id}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3 font-mono tabular-nums text-ink-primary">
                      {details ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>
                            {formatDisplayAmount(details.amount_in, details.token_in)}{' '}
                            <span className="text-ink-secondary">{details.token_in}</span>
                          </span>
                          <ArrowRight
                            className="h-3 w-3 shrink-0 text-ink-secondary"
                            aria-hidden="true"
                          />
                          <span className="text-semantic-ok">
                            {formatDisplayAmount(details.amount_out, details.token_out)}{' '}
                            <span className="text-ink-secondary">{details.token_out}</span>
                          </span>
                        </div>
                      ) : (
                        <span>
                          {formatDisplayAmount(tx.amount, tx.asset)} {tx.asset}
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-sm border px-2 py-0.5 font-mono text-[11px] font-medium ${
                          isConfirmed
                            ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                            : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                        }`}
                      >
                        {isConfirmed ? 'Confirmed' : 'Pending'}
                      </span>
                      {tx.block_height !== null && (
                        <div className="mt-0.5 font-mono text-[11px] tabular-nums text-ink-secondary">
                          #{tx.block_height.toLocaleString()}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <DualSealBadge
                        scheme={tx.scheme}
                        envelope={tx.envelope}
                        classicalSigBytes={tx.classical_sig_bytes}
                        pqSigBytes={tx.pq_sig_bytes}
                        pqVerified={tx.pq_verified}
                        compact
                      />
                    </td>

                    <td className="whitespace-nowrap px-5 py-3 text-right font-mono tabular-nums text-ink-secondary">
                      {formatRelativeTime(tx.timestamp_unix, nowMs)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
