// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Layers } from 'lucide-react';
import { useZekko, type BlockDetail } from '@zekko/provider';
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

export function BlockDetailClient({
 heightParam,
}: {
 heightParam: string;
}): React.ReactElement {
 const { rpcClient, rpcUrl, rpcReady } = useZekko();
 const [block, setBlock] = useState<BlockDetail | null>(null);
 const [chainHeight, setChainHeight] = useState<number | null>(null);
 const [loading, setLoading] = useState<boolean>(true);
 const [error, setError] = useState<string | null>(null);

 const isValidHeight = /^\d+$/.test(heightParam.trim());
 const parsedHeight = isValidHeight ? Number.parseInt(heightParam.trim(), 10) : -1;

 const loadBlock = useCallback(async (): Promise<void> => {
 if (!isValidHeight || !Number.isSafeInteger(parsedHeight) || parsedHeight < 0) {
 setError(`Invalid block height "${heightParam}". Expected a non-negative integer.`);
 setLoading(false);
 return;
    }

 setLoading(true);
 try {
 const [detail, info] = await Promise.all([
 rpcClient.getBlock(parsedHeight),
 rpcClient.getInfo().catch(() => null),
      ]);
 setBlock(detail);
 setChainHeight(info?.height ?? null);
 setError(null);
    } catch (err) {
 setBlock(null);
 setError(
 err instanceof Error
          ? err.message
          : `Failed to fetch block #${parsedHeight}.`
      );
    } finally {
 setLoading(false);
    }
  }, [heightParam, isValidHeight, parsedHeight, rpcClient]);

 useEffect(() => {
 if (!rpcReady) return;
 void loadBlock();
  }, [loadBlock, rpcReady, rpcUrl]);

 const hasPrev = parsedHeight > 0;
 const atTip = chainHeight !== null && parsedHeight >= chainHeight;

 return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <ExplorerBreadcrumb
 items={[
          {
 label: isValidHeight ? `Block #${parsedHeight.toLocaleString()}` : 'Invalid Block',
          },
        ]}
      />

      <header className="flex flex-col gap-4 border-b border-hairline pb-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 font-mono text-xs text-brand-primary">
            <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Block Header</span>
          </div>
          <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-tight tabular-nums text-ink-primary">
            {isValidHeight ? `Block #${parsedHeight.toLocaleString()}` : 'Block Not Found'}
          </h1>
        </div>

        {isValidHeight && (
          <nav aria-label="Block navigation" className="flex items-center gap-2">
            {hasPrev ? (
              <Link
 href={`/explorer/block/${parsedHeight - 1}`}
 className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-border-strong hover:bg-raised"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Prev</span>
              </Link>
            ) : (
              <span className="inline-flex cursor-not-allowed items-center gap-1 rounded-sm border border-hairline bg-surface/50 px-3 py-1.5 font-mono text-xs text-ink-secondary opacity-60">
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Prev</span>
              </span>
            )}
            {atTip ? (
              <span className="inline-flex cursor-not-allowed items-center gap-1 rounded-sm border border-hairline bg-surface/50 px-3 py-1.5 font-mono text-xs text-ink-secondary opacity-60">
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            ) : (
              <Link
 href={`/explorer/block/${parsedHeight + 1}`}
 className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-border-strong hover:bg-raised"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
          </nav>
        )}
      </header>

      {error && (
        <div className="mt-6">
          <ExplorerErrorBanner
 title="Unable to Load Block"
 message={error}
 rpcUrl={rpcUrl}
 onRetry={isValidHeight ? () => void loadBlock() : undefined}
          />
        </div>
      )}

      {loading && !block && (
        <div className="mt-6 space-y-4">
          <div className="h-64 motion-reduce:animate-none opacity-60 rounded-md border border-hairline bg-surface" />
          <div className="h-48 motion-reduce:animate-none opacity-60 rounded-md border border-hairline bg-surface" />
        </div>
      )}

      {block && (
        <>
          <section
 aria-label="Block Metadata"
 className="mt-6 rounded-md border border-hairline bg-surface"
          >
            <dl className="divide-y divide-hairline text-sm">
              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 Height
                </dt>
                <dd className="font-mono font-semibold tabular-nums text-ink-primary sm:col-span-2">
                  #{block.height.toLocaleString()}
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 Block Hash
                </dt>
                <dd className="flex flex-wrap items-center gap-2 sm:col-span-2">
                  <span className="break-all font-mono text-xs tabular-nums text-ink-primary">
                    {block.hash}
                  </span>
                  <CopyButton value={block.hash} label="Copy block hash" />
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 Previous Hash
                </dt>
                <dd className="flex flex-wrap items-center gap-2 sm:col-span-2">
                  {block.height > 0 ? (
                    <Link
 href={`/explorer/block/${block.height - 1}`}
 className="break-all font-mono text-xs tabular-nums text-brand-primary hover:underline"
                    >
                      {block.prev_hash}
                    </Link>
                  ) : (
                    <span className="break-all font-mono text-xs tabular-nums text-ink-secondary">
                      {block.prev_hash} (Genesis)
                    </span>
                  )}
                  <CopyButton value={block.prev_hash} label="Copy previous block hash" />
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 SMT State Root (256-bit)
                </dt>
                <dd className="flex flex-wrap items-center gap-2 sm:col-span-2">
                  <span className="break-all font-mono text-xs tabular-nums text-ink-primary">
                    {block.state_root}
                  </span>
                  <CopyButton value={block.state_root} label="Copy state root" />
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 Timestamp
                </dt>
                <dd className="font-mono text-xs tabular-nums text-ink-primary sm:col-span-2">
                  {formatTimestampUtc(block.timestamp_unix)}
                  <span className="ml-2 text-ink-secondary">
                    (unix {block.timestamp_unix})
                  </span>
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 Block Reward
                </dt>
                <dd className="font-mono font-medium tabular-nums text-ink-primary sm:col-span-2">
                  {formatAssetSafe(block.block_reward_zek, 'tZKO', 8)}
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="font-mono text-xs text-ink-secondary">
 PQ Verified Transactions
                </dt>
                <dd className="font-mono font-medium tabular-nums text-ink-primary sm:col-span-2">
                  {block.pq_tx_count.toLocaleString()} PQ verified
                  <span className="ml-2 text-ink-secondary">
                    / {block.tx_count.toLocaleString()} total in block
                  </span>
                </dd>
              </div>
            </dl>
          </section>

          <section
 aria-labelledby="block-txs-heading"
 className="mt-8 overflow-hidden rounded-md border border-hairline bg-surface"
          >
            <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5">
              <h2
 id="block-txs-heading"
 className="font-display text-base font-semibold text-ink-primary"
              >
 Included Transactions
              </h2>
              <span className="font-mono text-xs tabular-nums text-ink-secondary">
                {block.txs.length} transactions
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="bg-void/60 font-mono text-ink-secondary">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Tx ID</th>
                    <th className="px-4 py-2.5 font-medium">Type</th>
                    <th className="px-4 py-2.5 font-medium">From</th>
                    <th className="px-4 py-2.5 font-medium">To</th>
                    <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                    <th className="px-4 py-2.5 text-right font-medium">Fee</th>
                    <th className="px-4 py-2.5 font-medium">Dual Seal</th>
                    <th className="px-4 py-2.5 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {block.txs.length === 0 ? (
                    <tr>
                      <td
 colSpan={8}
 className="px-4 py-8 text-center text-sm text-ink-secondary"
                      >
 No user transactions included in this block.
                      </td>
                    </tr>
                  ) : (
 block.txs.map((tx) => (
                      <tr
 key={tx.tx_id}
 className="border-t border-hairline transition-colors hover:bg-raised/60"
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
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-ink-primary">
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
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-primary">
                          {formatAssetSafe(tx.amount, tx.asset, 6)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-secondary">
                          {formatAssetSafe(tx.fee_zek, 'tZKO', 6)}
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
                    ))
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
