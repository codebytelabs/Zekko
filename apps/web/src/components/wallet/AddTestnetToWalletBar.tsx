// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  PlusCircle,
  Radio,
  Terminal,
} from 'lucide-react';
import {
  ZEKKO_CHAIN_ID,
  shortenZkAddress,
  useZekko,
  type ZekkoAccount,
} from '@zekko/provider';

type TargetPill = 'metamask-snap' | 'extension' | 'web-vault' | 'cli';

export interface AddTestnetToWalletBarProps {
  idPrefix?: string;
  compact?: boolean;
  onConnected?: (account: ZekkoAccount) => void;
  onBrowserWalletFocus?: () => void;
}

interface BarFeedback {
  kind: 'ok' | 'error';
  message: string;
}

const PILL_OPTIONS: readonly { id: TargetPill; label: string }[] = [
  { id: 'metamask-snap', label: 'MetaMask Snap' },
  { id: 'extension', label: 'Zekko Extension' },
  { id: 'web-vault', label: 'Browser Wallet' },
  { id: 'cli', label: 'CLI' },
];

export function AddTestnetToWalletBar({
  idPrefix = 'add-testnet-bar',
  compact = false,
  onConnected,
  onBrowserWalletFocus,
}: AddTestnetToWalletBarProps): React.ReactElement {
  const {
    mode,
    hasExtension,
    hasMetaMask,
    hasMetaMaskSnaps,
    isMetaMaskFlask,
    rpcUrl,
    isLoading,
    clearError,
    addTestnetToWallet,
  } = useZekko();

  const [manualTarget, setManualTarget] = useState<TargetPill | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<BarFeedback | null>(null);
  const [copiedCli, setCopiedCli] = useState<boolean>(false);

  const detectedTarget = useMemo<Exclude<TargetPill, 'cli'>>(() => {
    if (mode === 'metamask-snap') return 'metamask-snap';
    if (mode === 'extension') return 'extension';
    if (isMetaMaskFlask || hasMetaMaskSnaps) return 'metamask-snap';
    if (hasExtension) return 'extension';
    if (hasMetaMask) return 'metamask-snap';
    return 'web-vault';
  }, [mode, hasExtension, hasMetaMask, hasMetaMaskSnaps, isMetaMaskFlask]);

  const selectedTarget: TargetPill = manualTarget ?? detectedTarget;
  const cliCommand = `zekko-wallet balance --rpc ${rpcUrl}`;

  const primaryLabel = useMemo<string>(() => {
    if (selectedTarget === 'metamask-snap') {
      return 'Add Zekko Testnet to MetaMask Snap';
    }
    if (selectedTarget === 'extension') {
      return 'Add Zekko Testnet to Zekko Extension';
    }
    if (selectedTarget === 'cli') {
      return 'Copy CLI Command';
    }
    return 'Use Zekko Testnet in Browser Wallet';
  }, [selectedTarget]);

  const handleCopyCli = useCallback(async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(cliCommand);
      setCopiedCli(true);
      setFeedback({
        kind: 'ok',
        message: `Copied CLI command for ${ZEKKO_CHAIN_ID}.`,
      });
      window.setTimeout(() => setCopiedCli(false), 1800);
    } catch {
      setFeedback({
        kind: 'error',
        message: 'Clipboard unavailable. Copy the command manually below.',
      });
    }
  }, [cliCommand]);

  const handlePrimaryAction = useCallback(async (): Promise<void> => {
    if (selectedTarget === 'cli') {
      await handleCopyCli();
      return;
    }

    setFeedback(null);
    clearError();
    setBusy(true);
    try {
      const result = await addTestnetToWallet(selectedTarget, { rpcUrl });
      const addrSuffix = result.account
        ? ` (${shortenZkAddress(result.account.address, 12, 8)})`
        : '';
      setFeedback({
        kind: result.added ? 'ok' : 'error',
        message: `${result.message}${addrSuffix}`,
      });
      if (result.connected && result.account) {
        onConnected?.(result.account);
      } else if (selectedTarget === 'web-vault') {
        onBrowserWalletFocus?.();
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to add Zekko Testnet to wallet.',
      });
    } finally {
      setBusy(false);
    }
  }, [
    addTestnetToWallet,
    clearError,
    handleCopyCli,
    onBrowserWalletFocus,
    onConnected,
    rpcUrl,
    selectedTarget,
  ]);

  const isTargetDetected = (target: TargetPill): boolean => {
    if (target === 'metamask-snap') return isMetaMaskFlask || hasMetaMaskSnaps;
    if (target === 'extension') return hasExtension;
    return false;
  };

  return (
    <section
      aria-label="Add Zekko Testnet to Wallet"
      data-testid={`${idPrefix}-section`}
      className={
        compact
          ? 'space-y-3 rounded-md border border-brand-primary/35 bg-void p-3.5'
          : 'space-y-3.5 rounded-md border border-brand-primary/35 bg-surface p-4 shadow-panel sm:p-5'
      }
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Radio
              className="h-4 w-4 shrink-0 text-brand-primary"
              aria-hidden="true"
            />
            <h2 className="font-display text-sm font-semibold text-ink-primary sm:text-base">
              Add Zekko Testnet to Wallet
            </h2>
            <span className="rounded-xs border border-hairline bg-void px-2 py-0.5 font-mono text-[11px] text-ink-secondary">
              {ZEKKO_CHAIN_ID}
            </span>
          </div>
          {!compact && (
            <p className="text-xs leading-relaxed text-ink-secondary">
              Auto-detects your installed wallet and triggers the network add + connect prompt.
            </p>
          )}
        </div>

        <button
          type="button"
          data-testid={`${idPrefix}-primary-btn`}
          disabled={busy || (isLoading && selectedTarget !== 'cli')}
          onClick={() => void handlePrimaryAction()}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          {selectedTarget === 'cli' ? (
            copiedCli ? (
              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Terminal className="h-4 w-4 shrink-0" aria-hidden="true" />
            )
          ) : (
            <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{busy ? 'Requesting Wallet...' : primaryLabel}</span>
        </button>
      </div>

      <div
        role="group"
        aria-label="Select target wallet"
        className="flex flex-wrap items-center gap-1.5"
      >
        {PILL_OPTIONS.map((pill) => {
          const active = selectedTarget === pill.id;
          const live = isTargetDetected(pill.id);
          return (
            <button
              key={pill.id}
              type="button"
              aria-pressed={active}
              data-testid={`${idPrefix}-pill-${pill.id}`}
              onClick={() => {
                setManualTarget(pill.id);
                setFeedback(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xs border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors duration-150 ${
                active
                  ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                  : 'border-hairline bg-void text-ink-secondary hover:border-border-strong hover:text-ink-primary'
              }`}
            >
              {live && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-semantic-ok"
                />
              )}
              <span>{pill.label}</span>
            </button>
          );
        })}
      </div>

      {selectedTarget === 'cli' && (
        <div className="flex items-center justify-between gap-2 rounded-xs border border-hairline bg-void px-3 py-2">
          <code className="min-w-0 truncate font-mono text-xs text-ink-primary">
            {cliCommand}
          </code>
          <button
            type="button"
            onClick={() => void handleCopyCli()}
            aria-label="Copy zekko-wallet command"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xs border border-hairline bg-surface text-ink-secondary hover:text-ink-primary"
          >
            {copiedCli ? (
              <Check className="h-3.5 w-3.5 text-semantic-ok" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`flex items-start gap-2 rounded-sm border px-3 py-2 text-xs leading-relaxed ${
            feedback.kind === 'ok'
              ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
              : 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="break-words">{feedback.message}</span>
        </div>
      )}
    </section>
  );
}
