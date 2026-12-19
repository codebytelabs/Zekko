// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import type { RpcPingResult } from '@zekko/provider';
import { styles } from './styles';

interface DevnetBannerProps {
  rpcUrl: string;
  ping: RpcPingResult | null;
}

function formatEndpointLabel(rpcUrl: string): string {
  try {
    const parsed = new URL(rpcUrl);
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      return `Local (${parsed.host})`;
    }
    return parsed.hostname;
  } catch {
    return rpcUrl;
  }
}

/** Local FIPS 204 WASM custody + live Testnet RPC status strip. */
export const DevnetBanner: React.FC<DevnetBannerProps> = ({ rpcUrl, ping }) => {
  const isOnline = ping?.ok === true;
  const badgeStyle = ping === null
    ? {
        backgroundColor: 'var(--brand-signal-subtle)',
        color: 'var(--brand-signal)',
        border: '1px solid rgba(217, 119, 6, 0.35)',
      }
    : isOnline
      ? {
          backgroundColor: 'var(--semantic-ok-subtle)',
          color: 'var(--semantic-ok)',
          border: '1px solid rgba(16, 185, 129, 0.35)',
        }
      : {
          backgroundColor: 'var(--semantic-danger-subtle)',
          color: 'var(--semantic-danger)',
          border: '1px solid rgba(239, 68, 68, 0.35)',
        };

  return (
    <div role="status" style={styles.banner}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
        <span style={{ ...styles.rpcBadge, ...badgeStyle }}>
          {ping === null ? 'Sync' : isOnline ? 'Live' : 'Offline'}
        </span>
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontFamily: 'var(--font-mono)',
          }}
        >
          {formatEndpointLabel(rpcUrl)}
        </span>
      </div>
      <span
        style={{
          fontFamily: 'var(--font-mono)',
          fontVariantNumeric: 'tabular-nums',
          color: isOnline ? 'var(--semantic-ok)' : 'var(--ink-secondary)',
          flexShrink: 0,
        }}
      >
        {ping === null
          ? 'Checking...'
          : isOnline
            ? `#${ping.height ?? 0} · ${ping.latencyMs} ms`
            : 'Unreachable'}
      </span>
    </div>
  );
};
