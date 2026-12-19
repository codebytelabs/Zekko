// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertCircle,
  Droplets,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  formatAssetAmount,
  normalizeRpcUrl,
  shortenZkAddress,
  useZekko,
  type AddressSummary,
  type TestnetAsset,
  type TxRecord,
} from '@zekko/provider';
import { DualSealBadge } from '@/components/layout/DualSealBadge';
import {
  formatGroupedDecimal,
  formatTimestamp,
  isTestnetAsset,
  shortenHex,
} from './walletHelpers';

export function WalletRpcPanel(): React.ReactElement {
  const { rpcUrl, setRpcUrl, presets, rpcLatencyMs, rpcClient } = useZekko();
  const [customUrl, setCustomUrl] = useState<string>('');
  const [switching, setSwitching] = useState<boolean>(false);
  const [pingMs, setPingMs] = useState<number | null>(rpcLatencyMs);
  const [pingOk, setPingOk] = useState<boolean | null>(
    rpcLatencyMs !== null ? true : null
  );
  const [pingError, setPingError] = useState<string | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);

  useEffect(() => {
    setPingMs(rpcLatencyMs);
    setPingOk(rpcLatencyMs !== null ? true : null);
  }, [rpcLatencyMs]);

  const handlePing = useCallback(async (): Promise<void> => {
    setPingError(null);
    const res = await rpcClient.pingRpc(rpcUrl);
    setPingOk(res.ok);
    setPingMs(res.latencyMs);
    if (!res.ok) {
      setPingError(res.error ?? 'RPC endpoint did not respond with status ok.');
    }
  }, [rpcClient, rpcUrl]);

  const handleSelectPreset = useCallback(
    async (targetUrl: string): Promise<void> => {
      setCustomError(null);
      setPingError(null);
      setSwitching(true);
      try {
        await setRpcUrl(targetUrl);
      } catch (err) {
        setCustomError(
          err instanceof Error ? err.message : 'Unable to switch RPC endpoint.'
        );
      } finally {
        setSwitching(false);
      }
    },
    [setRpcUrl]
  );

  const handleCustomSubmit = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setCustomError(null);
      setPingError(null);
      let normalized: string;
      try {
        normalized = normalizeRpcUrl(customUrl);
      } catch (err) {
        setCustomError(
          err instanceof Error ? err.message : 'Enter a valid http(s) RPC URL.'
        );
        return;
      }

      setSwitching(true);
      try {
        await setRpcUrl(normalized);
        setCustomUrl('');
      } catch (err) {
        setCustomError(
          err instanceof Error ? err.message : 'Unable to connect custom RPC.'
        );
      } finally {
        setSwitching(false);
      }
    },
    [customUrl, setRpcUrl]
  );

  return (
    <section
      aria-labelledby="wallet-rpc-heading"
      className="rounded-md border border-hairline bg-surface p-5 sm:p-6"
    >
      <div className="flex items-center justify-between gap-2 border-b border-hairline pb-4">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-brand-primary" aria-hidden="true" />
          <h2
            id="wallet-rpc-heading"
            className="font-display text-base font-semibold text-ink-primary"
          >
            RPC Connector
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void handlePing()}
          disabled={switching}
          className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3 w-3 ${switching ? 'animate-spin motion-reduce:animate-none' : ''}`}
            aria-hidden="true"
          />
          <span>Ping</span>
        </button>
      </div>

      <div className="mt-4 rounded-sm border border-hairline bg-void p-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-ink-secondary">Active Endpoint</span>
          <span
            className={`rounded-xs border px-2 py-0.5 font-mono text-xs tabular-nums ${
              pingOk === true
                ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                : pingOk === false
                  ? 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger'
                  : 'border-hairline bg-raised text-ink-secondary'
            }`}
          >
            {pingOk === true && pingMs !== null
              ? `${pingMs} ms`
              : pingOk === false
                ? 'Unreachable'
                : 'Checking'}
          </span>
        </div>
        <p className="mt-1.5 break-all font-mono text-xs text-ink-primary">
          {rpcUrl}
        </p>
        {pingError && (
          <p className="mt-1.5 text-xs text-semantic-danger">{pingError}</p>
        )}
      </div>

      <div className="mt-4 space-y-2">
        <div className="text-xs font-medium text-ink-secondary">
          Network Presets
        </div>
        <div className="space-y-1.5">
          {presets.map((preset) => {
            const active =
              preset.rpcUrl.replace(/\/+$/, '') === rpcUrl.replace(/\/+$/, '');
            return (
              <button
                key={preset.id}
                type="button"
                disabled={switching || active}
                onClick={() => void handleSelectPreset(preset.rpcUrl)}
                className={`flex w-full items-center justify-between gap-2 rounded-sm border px-3 py-2 text-left text-xs transition-colors duration-150 ${
                  active
                    ? 'border-brand-primary bg-brand-primary-subtle text-ink-primary'
                    : 'border-hairline bg-void text-ink-secondary hover:border-border-strong hover:text-ink-primary'
                }`}
              >
                <span className="min-w-0">
                  <span className="block font-medium text-ink-primary">
                    {preset.name}
                  </span>
                  <span className="block truncate font-mono text-xs text-ink-secondary">
                    {preset.rpcUrl}
                  </span>
                </span>
                {active && (
                  <span className="shrink-0 font-mono text-xs font-semibold text-brand-primary">
                    Active
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <form
        onSubmit={(ev) => void handleCustomSubmit(ev)}
        className="mt-4 space-y-2 border-t border-hairline pt-4"
      >
        <label
          htmlFor="wallet-custom-rpc"
          className="block text-xs font-medium text-ink-secondary"
        >
          Custom RPC URL
        </label>
        <div className="flex gap-2">
          <input
            id="wallet-custom-rpc"
            type="url"
            value={customUrl}
            onChange={(ev) => {
              setCustomUrl(ev.target.value);
              if (customError) setCustomError(null);
            }}
            placeholder="https://..."
            className="min-w-0 flex-1 rounded-sm border border-hairline bg-void px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
          />
          <button
            type="submit"
            disabled={switching || !customUrl.trim()}
            className="shrink-0 rounded-sm border border-hairline bg-raised px-3 py-2 font-mono text-xs font-medium text-ink-primary hover:border-brand-primary/60 disabled:opacity-50"
          >
            Switch
          </button>
        </div>
        {customError && (
          <p className="text-xs text-semantic-danger">{customError}</p>
        )}
      </form>
    </section>
  );
}

interface WalletActivityTableProps {
  address: string;
  refreshTick: number;
}

export function WalletActivityTable({
  address,
  refreshTick,
}: WalletActivityTableProps): React.ReactElement {
  const { rpcClient, rpcUrl, rpcReady, addressSummary, pendingTxs } = useZekko();
  const [localSummary, setLocalSummary] = useState<AddressSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const data = await rpcClient.getAddress(address);
      setLocalSummary(data);
    } catch {
      setError(
        'Unable to load recent transactions from the active testnet RPC endpoint.'
      );
    } finally {
      setLoading(false);
    }
  }, [rpcClient, address]);

  useEffect(() => {
    if (!rpcReady) return;
    void loadHistory();
  }, [loadHistory, rpcReady, rpcUrl, refreshTick]);

  // Prefer the live provider snapshot when it matches this wallet address so
  // balances, pending rows, and confirmed rows stay synchronized in real time.
  const summary =
    addressSummary && addressSummary.address === address
      ? addressSummary
      : localSummary;

  const pendingRows: TxRecord[] = summary?.pending_txs ?? [];
  const committedRows: TxRecord[] = summary?.txs ?? [];
  const seenIds = new Set<string>();
  const txs: TxRecord[] = [];
  for (const row of [...pendingRows, ...committedRows]) {
    if (!seenIds.has(row.tx_id)) {
      seenIds.add(row.tx_id);
      txs.push(row);
    }
  }
  const activePendingCount = pendingRows.length || pendingTxs.length;

  return (
    <section
      aria-labelledby="wallet-activity-heading"
      className="rounded-md border border-hairline bg-surface shadow-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-4 sm:px-6">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-brand-primary" aria-hidden="true" />
          <h2
            id="wallet-activity-heading"
            className="font-display text-lg font-semibold text-ink-primary"
          >
            Recent Activity
          </h2>
          {summary && (
            <span className="rounded-xs border border-hairline bg-void px-2 py-0.5 font-mono text-xs tabular-nums text-ink-secondary">
              {summary.tx_count}
            </span>
          )}
          {activePendingCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-xs border border-brand-signal/40 bg-brand-signal-subtle px-2 py-0.5 font-mono text-xs tabular-nums text-brand-signal">
              <Loader2
                className="h-3 w-3 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>{activePendingCount} pending</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/explorer/address/${encodeURIComponent(address)}`}
            prefetch={false}
            className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
          >
            <span>Full History</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </Link>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadHistory()}
            className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error ? (
        <div className="flex items-center gap-2.5 p-6 text-xs text-brand-signal">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : loading && txs.length === 0 ? (
        <div className="p-6 font-mono text-xs text-ink-secondary">
          Loading account transactions...
        </div>
      ) : txs.length === 0 ? (
        <div className="flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink-secondary">
            No transactions recorded for this address yet. Claim testnet tokens
            from the faucet to send your first post-quantum transfer.
          </p>
          <Link
            href="/faucet"
            prefetch={false}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-brand-primary px-3.5 py-2 font-mono text-xs font-semibold text-ink-on-brand hover:bg-brand-primary-strong"
          >
            <Droplets className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Claim Faucet</span>
          </Link>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-hairline bg-void font-mono text-ink-secondary">
              <tr>
                <th className="px-5 py-3 font-medium">Transaction</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Counterparty</th>
                <th className="px-4 py-3 font-medium">Amount</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">PQ Seal</th>
                <th className="px-5 py-3 font-medium text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {txs.map((tx) => {
                const isOutbound = tx.from === address && tx.to !== address;
                const counterparty = isOutbound ? tx.to : tx.from;
                const assetKey: TestnetAsset | null = isTestnetAsset(tx.asset)
                  ? tx.asset
                  : null;
                const formattedAmount = assetKey
                  ? `${formatGroupedDecimal(
                      formatAssetAmount(tx.amount, assetKey, 4)
                    )} ${assetKey}`
                  : `${tx.amount} ${tx.asset}`;

                return (
                  <tr
                    key={tx.tx_id}
                    className="transition-colors duration-100 hover:bg-void/60"
                  >
                    <td className="px-5 py-3.5 font-mono tabular-nums">
                      <Link
                        href={`/explorer/tx/${encodeURIComponent(tx.tx_id)}`}
                        prefetch={false}
                        className="text-brand-primary hover:underline"
                      >
                        {shortenHex(tx.tx_id, 8, 6)}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 font-mono capitalize text-ink-primary">
                      {tx.tx_type}
                      <span className="ml-1.5 text-ink-secondary">
                        ({isOutbound ? 'Out' : 'In'})
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-mono tabular-nums text-ink-secondary">
                      <Link
                        href={`/explorer/address/${encodeURIComponent(counterparty)}`}
                        prefetch={false}
                        className="hover:text-ink-primary hover:underline"
                      >
                        {shortenZkAddress(counterparty, 8, 6)}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 font-mono font-medium tabular-nums text-ink-primary">
                      {formattedAmount}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-xs border px-2 py-0.5 font-mono text-xs capitalize ${
                          tx.status === 'confirmed'
                            ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                            : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                        }`}
                      >
                        {tx.status !== 'confirmed' && (
                          <Loader2
                            className="h-3 w-3 animate-spin motion-reduce:animate-none"
                            aria-hidden="true"
                          />
                        )}
                        <span>{tx.status}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <DualSealBadge
                        scheme={tx.scheme}
                        envelope={tx.envelope}
                        classicalSigBytes={tx.classical_sig_bytes}
                        pqSigBytes={tx.pq_sig_bytes}
                        pqVerified={tx.pq_verified}
                        compact
                      />
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono tabular-nums text-ink-secondary">
                      {formatTimestamp(tx.timestamp_unix)}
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
