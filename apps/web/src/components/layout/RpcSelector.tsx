// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Loader2,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import {
  formatLastCheckedTime,
  useZekko,
  ZEKKO_CHAIN_ID,
} from '@zekko/provider';

export function RpcSelector(): React.ReactElement {
  const { rpcUrl, setRpcUrl, presets, rpcState, retryRpcProbe } = useZekko();
  const [open, setOpen] = useState<boolean>(false);
  const [customUrl, setCustomUrl] = useState<string>('');
  const [switching, setSwitching] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        setOpen(false);
      }
    };
    const onPointerDown = (ev: MouseEvent): void => {
      if (
        containerRef.current &&
        !containerRef.current.contains(ev.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  const handleSelectRpc = useCallback(
    async (targetUrl: string): Promise<void> => {
      setLocalError(null);
      setSwitching(true);
      try {
        await setRpcUrl(targetUrl);
        setCustomUrl('');
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to switch RPC endpoint'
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
      if (!customUrl.trim()) {
        setLocalError('Enter an HTTPS or localhost RPC URL.');
        return;
      }
      await handleSelectRpc(customUrl);
    },
    [customUrl, handleSelectRpc]
  );

  const handleCopyRpc = useCallback(async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(rpcUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }, [rpcUrl]);

  const handleRetry = useCallback((): void => {
    setLocalError(null);
    retryRpcProbe();
  }, [retryRpcProbe]);

  const { status, latencyMs, lastCheckedAt, info, chainIdMismatch, error } = rpcState;
  const activePreset = presets.find((p) => p.rpcUrl === rpcUrl);
  const lastCheckedLabel = formatLastCheckedTime(lastCheckedAt);

  const triggerTone =
    status === 'live'
      ? 'border-hairline bg-surface text-ink-primary hover:border-brand-primary/50'
      : status === 'checking'
        ? 'border-hairline bg-surface text-ink-secondary hover:border-border-strong'
        : 'border-brand-signal/50 bg-brand-signal-subtle text-brand-signal hover:border-brand-signal';

  const triggerStatusText =
    status === 'live'
      ? latencyMs !== null
        ? `${latencyMs} ms`
        : 'Live'
      : status === 'checking'
        ? 'Checking testnet…'
        : status === 'stale'
          ? 'Stale'
          : 'RPC unavailable';

  const badgeTone =
    status === 'live'
      ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
      : status === 'checking'
        ? 'border-hairline bg-raised text-ink-secondary'
        : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal';

  const badgeText =
    status === 'live'
      ? latencyMs !== null
        ? `Live ${latencyMs} ms`
        : 'Live'
      : status === 'checking'
        ? 'Checking testnet…'
        : status === 'stale'
          ? `Stale · last checked ${lastCheckedLabel}`
          : 'RPC unavailable';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Select Zekko Testnet RPC endpoint"
        className={`inline-flex items-center gap-2 rounded-sm border px-2.5 py-1.5 font-mono text-xs transition-colors duration-150 ${triggerTone}`}
      >
        {status === 'live' ? (
          <Activity
            className="h-3.5 w-3.5 shrink-0 text-semantic-ok"
            aria-hidden="true"
          />
        ) : status === 'checking' ? (
          <Loader2
            className="h-3.5 w-3.5 shrink-0 animate-spin text-ink-secondary motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : status === 'stale' ? (
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0"
            aria-hidden="true"
          />
        ) : (
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="hidden sm:inline">{ZEKKO_CHAIN_ID}</span>
        <span className="tabular-nums text-ink-secondary">
          {triggerStatusText}
        </span>
        <ChevronDown className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Network and RPC endpoint configuration"
          className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-md border border-hairline bg-surface p-3.5 shadow-panel"
        >
          <div className="flex items-start justify-between gap-2 border-b border-hairline pb-2.5">
            <div className="min-w-0">
              <div className="font-display text-sm font-semibold text-ink-primary">
                {ZEKKO_CHAIN_ID}
              </div>
              <div className="text-xs text-ink-secondary">
                {activePreset ? activePreset.name : 'Custom Testnet RPC'}
              </div>
            </div>
            <span
              className={`shrink-0 rounded-xs border px-2 py-0.5 font-mono text-xs tabular-nums ${badgeTone}`}
            >
              {badgeText}
            </span>
          </div>

          {(status === 'stale' || status === 'unavailable') && (
            <div className="mt-2.5 flex items-start justify-between gap-2 rounded-xs border border-brand-signal/40 bg-brand-signal-subtle px-2.5 py-2 text-xs text-brand-signal">
              <div className="min-w-0">
                <div className="font-medium">
                  {chainIdMismatch
                    ? error ?? 'Chain ID mismatch'
                    : status === 'stale'
                      ? `Stale · last checked ${lastCheckedLabel}`
                      : 'RPC unavailable'}
                </div>
                {info !== null && (
                  <div className="mt-0.5 font-mono text-[11px] text-ink-secondary">
                    Last known height #{info.height.toLocaleString()}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={handleRetry}
                className="shrink-0 rounded-xs border border-brand-signal/50 bg-void px-2 py-0.5 font-mono text-xs font-medium text-brand-signal hover:bg-raised"
              >
                Retry
              </button>
            </div>
          )}

          <div className="mt-3 space-y-1.5">
            <div className="text-xs font-medium text-ink-secondary">
              Network Presets
            </div>
            {presets.map((preset) => {
              const selected = preset.rpcUrl === rpcUrl;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={switching}
                  onClick={() => void handleSelectRpc(preset.rpcUrl)}
                  className={`flex w-full items-center justify-between rounded-sm border px-2.5 py-2 text-left text-xs transition-colors duration-150 ${
                    selected
                      ? 'border-brand-primary bg-brand-primary-subtle text-ink-primary'
                      : 'border-hairline bg-raised text-ink-secondary hover:border-border-strong hover:text-ink-primary'
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <div className="font-medium text-ink-primary">
                      {preset.name}
                    </div>
                    <div className="truncate font-mono text-xs text-ink-secondary">
                      {preset.rpcUrl}
                    </div>
                  </div>
                  {selected && (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-brand-primary"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-3 border-t border-hairline pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink-secondary">
                Active Endpoint
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyRpc()}
                  className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                >
                  {copied ? (
                    <Check className="h-3 w-3 text-semantic-ok" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  disabled={switching}
                  onClick={handleRetry}
                  aria-label="Retry active RPC probe"
                  className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${switching || status === 'checking' ? 'animate-spin motion-reduce:animate-none' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Retry</span>
                </button>
              </div>
            </div>
            <div className="mt-1.5 truncate rounded-xs border border-hairline bg-void px-2 py-1.5 font-mono text-xs text-ink-primary">
              {rpcUrl}
            </div>
          </div>

          <form onSubmit={(ev) => void handleCustomSubmit(ev)} className="mt-3">
            <label
              htmlFor="zekko-custom-rpc-input"
              className="block text-xs font-medium text-ink-secondary"
            >
              Custom RPC URL
            </label>
            <div className="mt-1 flex gap-1.5">
              <input
                id="zekko-custom-rpc-input"
                type="url"
                value={customUrl}
                onChange={(ev) => setCustomUrl(ev.target.value)}
                placeholder="https://rpc.example.com"
                className="min-w-0 flex-1 rounded-xs border border-hairline bg-void px-2.5 py-1.5 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
              />
              <button
                type="submit"
                disabled={switching}
                className="rounded-xs bg-brand-primary px-2.5 py-1.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
              >
                Use
              </button>
            </div>
            {localError && (
              <p className="mt-1.5 text-xs text-semantic-danger">{localError}</p>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
