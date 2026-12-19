// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import Link from 'next/link';
import {
 ArrowRightLeft,
 Check,
 ChevronRight,
 Clock,
 Copy,
 Droplets,
 Layers,
 RefreshCw,
 Repeat2,
 ShieldCheck,
 Wifi,
 WifiOff,
} from 'lucide-react';
import type { WsConnectionStatus } from '@zekko/provider';

export function TxTypeBadge({ txType }: { txType: string }): React.ReactElement {
 const normalized = txType.toLowerCase();

 if (normalized === 'faucet') {
 return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-brand-primary/40 bg-brand-primary-subtle px-2 py-0.5 font-mono text-xs font-medium text-brand-primary">
        <Droplets className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Faucet</span>
      </span>
    );
  }

 if (normalized === 'swap') {
 return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-2 py-0.5 font-mono text-xs font-medium text-brand-signal">
        <Repeat2 className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Swap</span>
      </span>
    );
  }

 if (normalized === 'coinbase') {
 return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-raised px-2 py-0.5 font-mono text-xs font-medium text-ink-primary">
        <Layers className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Coinbase</span>
      </span>
    );
  }

 return (
    <span className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-2 py-0.5 font-mono text-xs font-medium text-ink-primary">
      <ArrowRightLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>Transfer</span>
    </span>
  );
}

export function TxStatusBadge({
  status,
  dataTestId,
}: {
  status: string;
  dataTestId?: string;
}): React.ReactElement {
  const confirmed = status.toLowerCase() === 'confirmed';
  if (confirmed) {
    return (
      <span
        data-testid={dataTestId}
        className="inline-flex items-center gap-1.5 rounded-sm border border-semantic-ok/40 bg-semantic-ok-subtle px-2 py-0.5 font-mono text-xs font-medium text-semantic-ok"
      >
        <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Confirmed</span>
      </span>
    );
  }

  return (
    <span
      data-testid={dataTestId}
      className="inline-flex items-center gap-1.5 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-2 py-0.5 font-mono text-xs font-medium text-brand-signal"
    >
      <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>Pending</span>
    </span>
  );
}

export function WsStatusBadge({
 status,
}: {
 status: WsConnectionStatus;
}): React.ReactElement {
 if (status === 'connected') {
 return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-semantic-ok/40 bg-semantic-ok-subtle px-2.5 py-1 font-mono text-xs font-medium text-semantic-ok">
        <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Live WS Connected</span>
      </span>
    );
  }

  if (status === 'connecting' || status === 'reconnecting') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-2.5 py-1 font-mono text-xs font-medium text-brand-signal"
      >
        <RefreshCw
          className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        <span>{status === 'connecting' ? 'WS Connecting' : 'WS Reconnecting'}</span>
      </span>
    );
  }

 return (
    <span className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-2.5 py-1 font-mono text-xs font-medium text-ink-secondary">
      <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>WS Disconnected</span>
    </span>
  );
}

export function CopyButton({
 value,
 label = 'Copy value',
 text,
}: {
 value: string;
 label?: string;
 text?: string;
}): React.ReactElement {
 const [copied, setCopied] = useState<boolean>(false);

 const handleCopy = useCallback(async (): Promise<void> => {
 try {
 await navigator.clipboard.writeText(value);
 setCopied(true);
 window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted context
    }
  }, [value]);

 return (
    <button
 type="button"
 onClick={() => void handleCopy()}
 aria-label={label}
 className="inline-flex shrink-0 items-center gap-1.5 rounded-xs border border-hairline bg-raised px-2 py-1 font-mono text-xs text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink-primary"
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-semantic-ok" aria-hidden="true" />
      ) : (
        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {text !== undefined && <span>{copied ? 'Copied' : text}</span>}
    </button>
  );
}

export function ExplorerErrorBanner({
 title,
 message,
 rpcUrl,
 onRetry,
}: {
 title: string;
 message: string;
 rpcUrl?: string;
 onRetry?: () => void;
}): React.ReactElement {
 return (
    <div
 role="alert"
 className="rounded-md border border-semantic-danger/50 bg-semantic-danger-subtle p-4 text-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 font-mono text-xs font-semibold text-semantic-danger">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{title}</span>
          </div>
          <p className="text-ink-primary">{message}</p>
          {rpcUrl && (
            <p className="break-all font-mono text-xs text-ink-secondary">
 Active RPC: {rpcUrl}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onRetry && (
            <button
 type="button"
 onClick={onRetry}
 className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-border-strong hover:bg-raised"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
          <Link
 href="/status"
 className="inline-flex items-center rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs font-medium text-ink-secondary transition-colors hover:text-ink-primary"
          >
 Network Status
          </Link>
        </div>
      </div>
    </div>
  );
}

export function ExplorerBreadcrumb({
 items,
}: {
 items: readonly { label: string; href?: string }[];
}): React.ReactElement {
 return (
    <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap items-center gap-1.5 font-mono text-xs text-ink-secondary">
      <Link href="/explorer" className="transition-colors hover:text-brand-primary">
 Explorer
      </Link>
      {items.map((item) => (
        <React.Fragment key={item.label}>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
          {item.href ? (
            <Link href={item.href} className="transition-colors hover:text-brand-primary">
              {item.label}
            </Link>
          ) : (
            <span className="text-ink-primary">{item.label}</span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}
