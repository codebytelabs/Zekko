// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useState } from 'react';
import { Check, Copy, Radio } from 'lucide-react';
import {
  ZEKKO_CHAIN_ID,
  ZEKKO_CHAIN_NAME,
  ZEKKO_DEFAULT_SCHEME,
  ZEKKO_NATIVE_CURRENCY,
} from '@zekko/provider';

interface NetworkField {
  key: string;
  label: string;
  value: string;
}

const PUBLIC_RPC_URL = 'https://testnet-rpc.zekko.network';
const PUBLIC_WS_URL = 'wss://testnet-rpc.zekko.network/ws';
const LOCAL_RPC_URL = 'http://127.0.0.1:26657';

const NETWORK_FIELDS: readonly NetworkField[] = [
  { key: 'chain-name', label: 'Network Name', value: ZEKKO_CHAIN_NAME },
  { key: 'chain-id', label: 'Chain ID', value: ZEKKO_CHAIN_ID },
  { key: 'rpc-url', label: 'Public RPC URL', value: PUBLIC_RPC_URL },
  { key: 'ws-url', label: 'WebSocket URL', value: PUBLIC_WS_URL },
  { key: 'local-rpc', label: 'Local Node RPC', value: LOCAL_RPC_URL },
  {
    key: 'currency',
    label: 'Currency / Decimals',
    value: `${ZEKKO_NATIVE_CURRENCY.symbol} (${ZEKKO_NATIVE_CURRENCY.decimals})`,
  },
  {
    key: 'scheme',
    label: 'Default Hybrid Scheme',
    value: ZEKKO_DEFAULT_SCHEME,
  },
  { key: 'min-fee', label: 'Min Tx Fee', value: '0.001 tZKO (10^15 zek)' },
];

const NETWORK_JSON_PAYLOAD = JSON.stringify(
  {
    chainId: ZEKKO_CHAIN_ID,
    chainName: ZEKKO_CHAIN_NAME,
    rpcUrl: PUBLIC_RPC_URL,
    wsUrl: PUBLIC_WS_URL,
    localRpcUrl: LOCAL_RPC_URL,
    nativeCurrency: ZEKKO_NATIVE_CURRENCY,
    defaultScheme: ZEKKO_DEFAULT_SCHEME,
    minFeeZek: '1000000000000000',
  },
  null,
  2
);

export function AddTestnetCard(): React.ReactElement {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  async function copyValue(key: string, text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      setCopiedKey(null);
    }
  }

  return (
    <div className="my-6 overflow-hidden rounded-sm border border-border-strong bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline bg-raised px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Radio className="h-4 w-4 text-brand-signal" aria-hidden="true" />
          <div>
            <h3 className="font-display text-sm font-semibold text-ink-primary">
              Add Zekko Testnet
            </h3>
            <p className="font-mono text-[11px] text-ink-secondary">
              Canonical configuration for {ZEKKO_CHAIN_ID}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            void copyValue('json-bundle', NETWORK_JSON_PAYLOAD);
          }}
          className="inline-flex items-center gap-1.5 rounded-sm bg-brand-primary px-3 py-1.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
        >
          {copiedKey === 'json-bundle' ? (
            <>
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copied JSON</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy Network JSON</span>
            </>
          )}
        </button>
      </div>

      <dl className="grid grid-cols-1 divide-y divide-hairline sm:grid-cols-2 sm:divide-y-0">
        {NETWORK_FIELDS.map((field, index) => {
          const isCopied = copiedKey === field.key;
          const borderRight = index % 2 === 0 ? 'sm:border-r sm:border-hairline' : '';
          const borderTop = index >= 2 ? 'sm:border-t sm:border-hairline' : '';
          return (
            <div
              key={field.key}
              className={`flex items-center justify-between gap-3 px-4 py-3 ${borderRight} ${borderTop}`}
            >
              <div className="min-w-0">
                <dt className="text-xs text-ink-secondary">{field.label}</dt>
                <dd className="truncate font-mono text-xs font-medium text-ink-primary tabular-nums">
                  {field.value}
                </dd>
              </div>
              <button
                type="button"
                onClick={() => {
                  void copyValue(field.key, field.value);
                }}
                aria-label={`Copy ${field.label}`}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xs border border-hairline bg-void text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary"
              >
                {isCopied ? (
                  <Check className="h-3.5 w-3.5 text-semantic-ok" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
