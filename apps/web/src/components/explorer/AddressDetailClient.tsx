// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
 AlertTriangle,
 ShieldCheck,
 Wallet,
} from 'lucide-react';
import {
 isValidZkAddress,
 useZekko,
 type AddressSummary,
} from '@zekko/provider';
import { DualSealBadge } from '@/components/layout/DualSealBadge';
import { AddressQrMatrix } from './AddressQrMatrix';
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

export function AddressDetailClient({
 addressParam,
}: {
 addressParam: string;
}): React.ReactElement {
 const { rpcClient, rpcUrl, rpcReady } = useZekko();
 const [summary, setSummary] = useState<AddressSummary | null>(null);
 const [loading, setLoading] = useState<boolean>(true);
 const [error, setError] = useState<string | null>(null);

 const decodedAddress = decodeURIComponent(addressParam).trim();
 const validZk = isValidZkAddress(decodedAddress);

 const loadAddress = useCallback(async (): Promise<void> => {
 if (!decodedAddress) {
 setError('Address parameter is empty.');
 setLoading(false);
 return;
    }

 setLoading(true);
 try {
 const data = await rpcClient.getAddress(decodedAddress);
 setSummary(data);
 setError(null);
    } catch (err) {
 setSummary(null);
 setError(
 err instanceof Error
          ? err.message
          : `Failed to fetch address ${formatHash(decodedAddress, 8, 6)}.`
      );
    } finally {
 setLoading(false);
    }
  }, [decodedAddress, rpcClient]);

 useEffect(() => {
 if (!rpcReady) return;
 void loadAddress();
  }, [loadAddress, rpcReady, rpcUrl]);

 return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <ExplorerBreadcrumb
 items={[{ label: `Address ${formatHash(decodedAddress, 8, 6)}` }]}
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
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <h1 className="break-all font-mono text-base font-semibold tabular-nums text-ink-primary sm:text-lg">
                {decodedAddress}
              </h1>
              <CopyButton
 value={decodedAddress}
 label="Copy zk1 address"
 text="Copy Address"
              />
            </div>

            {summary && (
              <dl className="flex flex-wrap gap-6 pt-1 text-xs">
                <div>
                  <dt className="font-mono text-ink-secondary">
 Current Nonce
                  </dt>
                  <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-ink-primary">
                    {summary.nonce.toLocaleString()}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-ink-secondary">
 Total Transactions
                  </dt>
                  <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-ink-primary">
                    {summary.tx_count.toLocaleString()}
                  </dd>
                </div>
              </dl>
            )}
          </div>

          <div className="shrink-0">
            <AddressQrMatrix address={decodedAddress} />
          </div>
        </div>
      </header>

      {error && (
        <div className="mt-6">
          <ExplorerErrorBanner
 title="Unable to Load Address"
 message={error}
 rpcUrl={rpcUrl}
 onRetry={() => void loadAddress()}
          />
        </div>
      )}

      {loading && !summary && (
        <div className="mt-6 space-y-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="h-24 motion-reduce:animate-none opacity-60 rounded-sm border border-hairline bg-surface" />
            <div className="h-24 motion-reduce:animate-none opacity-60 rounded-sm border border-hairline bg-surface" />
            <div className="h-24 motion-reduce:animate-none opacity-60 rounded-sm border border-hairline bg-surface" />
          </div>
          <div className="h-64 motion-reduce:animate-none opacity-60 rounded-md border border-hairline bg-surface" />
        </div>
      )}

      {summary && (
        <>
          <section aria-label="Token Balances" className="mt-6">
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-sm border border-hairline bg-surface px-4 py-4">
                <dt className="font-mono text-xs text-ink-secondary">
 tZKO Balance
                </dt>
                <dd className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-ink-primary">
                  {formatAssetSafe(summary.balances.tZKO, 'tZKO', 6)}
                </dd>
              </div>
              <div className="rounded-sm border border-hairline bg-surface px-4 py-4">
                <dt className="font-mono text-xs text-ink-secondary">
 tUSDC Balance
                </dt>
                <dd className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-ink-primary">
                  {formatAssetSafe(summary.balances.tUSDC, 'tUSDC', 6)}
                </dd>
              </div>
              <div className="rounded-sm border border-hairline bg-surface px-4 py-4">
                <dt className="font-mono text-xs text-ink-secondary">
 tWBTC Balance
                </dt>
                <dd className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-ink-primary">
                  {formatAssetSafe(summary.balances.tWBTC, 'tWBTC', 8)}
                </dd>
              </div>
            </dl>
          </section>

          <section
 aria-labelledby="address-history-heading"
 className="mt-8 overflow-hidden rounded-md border border-hairline bg-surface"
          >
            <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5">
              <h2
 id="address-history-heading"
 className="font-display text-base font-semibold text-ink-primary"
              >
 Transaction History
              </h2>
              <span className="font-mono text-xs tabular-nums text-ink-secondary">
                {summary.txs.length} shown
              </span>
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
                  {summary.txs.length === 0 ? (
                    <tr>
                      <td
 colSpan={8}
 className="px-4 py-8 text-center text-sm text-ink-secondary"
                      >
 No transactions recorded yet for this address.
                      </td>
                    </tr>
                  ) : (
 summary.txs.map((tx) => {
 const isSender =
 tx.from.toLowerCase() === decodedAddress.toLowerCase();
 const isReceiver =
 tx.to.toLowerCase() === decodedAddress.toLowerCase();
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
                            <TxStatusBadge status={tx.status} />
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-secondary">
                            {formatTimestampUtc(tx.timestamp_unix)}
                          </td>
                        </tr>
                      );
                    })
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
