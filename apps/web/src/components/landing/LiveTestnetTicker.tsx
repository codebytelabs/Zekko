// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, WifiOff } from 'lucide-react';
import {
  formatAssetAmount,
  useZekko,
  type ChainInfo,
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
  const { rpcClient, rpcUrl, rpcReady } = useZekko();
  const [info, setInfo] = useState<ChainInfo | null>(null);
  const [offline, setOffline] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const pollInfo = useCallback(async (): Promise<void> => {
    setRefreshing(true);
    try {
      const next = await rpcClient.getInfo();
      setInfo(next);
      setOffline(false);
    } catch {
      setOffline(true);
      setInfo(null);
    } finally {
      setRefreshing(false);
    }
  }, [rpcClient]);

  useEffect(() => {
    if (!rpcReady) return;
    void pollInfo();
    const interval = window.setInterval(() => {
      void pollInfo();
    }, 5000);
    return () => window.clearInterval(interval);
  }, [pollInfo, rpcReady, rpcUrl]);

  return (
    <section
      aria-label="Live Testnet Telemetry"
      className="border-b border-hairline bg-surface"
    >
      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-xs">
            {offline || !info ? (
              <>
                <WifiOff
                  className="h-3.5 w-3.5 text-brand-signal"
                  aria-hidden="true"
                />
                <span className="text-brand-signal">
                  Node Offline — Switch RPC or Start Local Node ({rpcUrl})
                </span>
              </>
            ) : (
              <>
                <Activity
                  className="h-3.5 w-3.5 text-semantic-ok"
                  aria-hidden="true"
                />
                <span className="text-ink-primary">
                  Live Telemetry ({info.chain_id})
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => void pollInfo()}
            className="inline-flex items-center gap-1.5 rounded-xs border border-hairline bg-void px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
          >
            <RefreshCw
              className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
            <dt className="text-xs text-ink-secondary">Block Height</dt>
            <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {info ? `#${info.height.toLocaleString()}` : 'Offline'}
            </dd>
          </div>
          <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
            <dt className="text-xs text-ink-secondary">Verified PQ Txs</dt>
            <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {info
                ? `${info.pq_verified_txs.toLocaleString()} / ${info.total_txs.toLocaleString()}`
                : 'Offline'}
            </dd>
          </div>
          <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
            <dt className="text-xs text-ink-secondary">Issued / Supply Cap</dt>
            <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {info
                ? formatSupplyZko(info.total_issued_zek, info.max_supply_zek)
                : '21T ZKO cap'}
            </dd>
          </div>
          <div className="rounded-sm border border-hairline bg-void px-3.5 py-3">
            <dt className="text-xs text-ink-secondary">Avg Block Time</dt>
            <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink-primary">
              {info
                ? `${(info.avg_block_time_ms / 1000).toFixed(2)} s`
                : 'Offline'}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
