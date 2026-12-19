// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRightLeft, Repeat2 } from 'lucide-react';
import { useZekko, type TxRecord } from '@zekko/provider';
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
 isLinkableAddress,
} from './format';
import { ProofInspectorCard } from './ProofInspectorCard';

export function TxDetailClient({
 txidParam,
}: {
 txidParam: string;
}): React.ReactElement {
 const { rpcClient, rpcUrl, rpcReady } = useZekko();
 const [tx, setTx] = useState<TxRecord | null>(null);
 const [loading, setLoading] = useState<boolean>(true);
 const [error, setError] = useState<string | null>(null);

 const normalizedTxid = txidParam.trim().replace(/^0x/i, '').toLowerCase();

 const loadTx = useCallback(async (): Promise<void> => {
 if (!normalizedTxid) {
 setError('Transaction ID is empty.');
 setLoading(false);
 return;
    }

 setLoading(true);
 try {
 const record = await rpcClient.getTx(normalizedTxid);
 setTx(record);
 setError(null);
    } catch (err) {
 setTx(null);
 setError(
 err instanceof Error
          ? err.message
          : `Failed to fetch transaction ${formatHash(normalizedTxid, 8, 6)}.`
      );
    } finally {
 setLoading(false);
    }
  }, [normalizedTxid, rpcClient]);

 useEffect(() => {
 if (!rpcReady) return;
 void loadTx();
  }, [loadTx, rpcReady, rpcUrl]);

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
              <TxStatusBadge status={tx.status} />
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

      {error && (
        <div className="mt-6">
          <ExplorerErrorBanner
 title="Unable to Load Transaction"
 message={error}
 rpcUrl={rpcUrl}
 onRetry={() => void loadTx()}
          />
        </div>
      )}

      {loading && !tx && (
        <div className="mt-6 space-y-5">
          <div className="h-64 motion-reduce:animate-none opacity-60 rounded-md border border-hairline bg-surface" />
          <div className="h-80 motion-reduce:animate-none opacity-60 rounded-md border border-hairline bg-surface" />
        </div>
      )}

      {tx && (
        <div className="mt-6 space-y-6">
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
                <dt className="font-mono text-xs text-ink-secondary">
 Block Height
                </dt>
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
                <dt className="font-mono text-xs text-ink-secondary">
 Timestamp
                </dt>
                <dd className="font-mono text-xs tabular-nums text-ink-primary sm:col-span-2">
                  {formatTimestampUtc(tx.timestamp_unix)}
                  <span className="ml-2 text-ink-secondary">
                    (unix {tx.timestamp_unix})
                  </span>
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 From
                </dt>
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
                <dt className="font-mono text-xs text-ink-secondary">
 To
                </dt>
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
                <dt className="font-mono text-xs text-ink-secondary">
 Amount
                </dt>
                <dd className="font-mono text-sm font-semibold tabular-nums text-ink-primary sm:col-span-2">
                  {formatAssetSafe(tx.amount, tx.asset, 18)}
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 Network Fee
                </dt>
                <dd className="font-mono text-xs tabular-nums text-ink-primary sm:col-span-2">
                  {formatAssetSafe(tx.fee_zek, 'tZKO', 18)}
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 Account Nonce
                </dt>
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
