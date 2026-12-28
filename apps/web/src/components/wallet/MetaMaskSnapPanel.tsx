// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  PlusCircle,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  DEFAULT_ZEKKO_SNAP_ID,
  NPM_ZEKKO_SNAP_ID,
  shortenZkAddress,
  useZekko,
  type ZekkoAccount,
} from '@zekko/provider';

const METAMASK_FLASK_URL = 'https://metamask.io/flask/';

export interface MetaMaskSnapPanelProps {
  idPrefix: string;
  compact?: boolean;
  onConnected?: (account: ZekkoAccount) => void;
}

interface PanelFeedback {
  kind: 'ok' | 'error';
  message: string;
}

export function MetaMaskSnapPanel({
  idPrefix,
  compact = false,
  onConnected,
}: MetaMaskSnapPanelProps): React.ReactElement {
  const {
    account,
    mode,
    hasMetaMask,
    hasMetaMaskSnaps,
    isMetaMaskFlask,
    snapId,
    setSnapId,
    isLoading,
    clearError,
    connectMetaMaskSnap,
    addTestnetToWallet,
  } = useZekko();

  const [selectorOpen, setSelectorOpen] = useState<boolean>(false);
  const [customSnapInput, setCustomSnapInput] = useState<string>(snapId);
  const [busyAction, setBusyAction] = useState<'connect' | 'add' | null>(null);
  const [feedback, setFeedback] = useState<PanelFeedback | null>(null);

  const flaskReady = isMetaMaskFlask || hasMetaMaskSnaps;
  const isSnapActive = mode === 'metamask-snap' && account !== null;

  const badgeLabel = flaskReady
    ? 'MetaMask Flask Ready'
    : hasMetaMask
      ? 'Standard MetaMask Detected (Flask required for Developer Preview)'
      : 'MetaMask Not Detected';

  const badgeClass = flaskReady
    ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
    : hasMetaMask
      ? 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
      : 'border-hairline bg-raised text-ink-secondary';

  const handleSelectSnapPreset = useCallback(
    (nextSnapId: string): void => {
      setSnapId(nextSnapId);
      setCustomSnapInput(nextSnapId);
      setFeedback(null);
    },
    [setSnapId]
  );

  const handleApplyCustomSnapId = useCallback((): void => {
    const trimmed = customSnapInput.trim();
    if (!trimmed) return;
    setSnapId(trimmed);
    setFeedback(null);
  }, [customSnapInput, setSnapId]);

  const handleConnectSnap = useCallback(async (): Promise<void> => {
    setFeedback(null);
    clearError();
    setBusyAction('connect');
    const targetSnapId = customSnapInput.trim() || snapId;
    if (targetSnapId !== snapId) {
      setSnapId(targetSnapId);
    }
    try {
      const connected = await connectMetaMaskSnap(undefined, targetSnapId);
      setFeedback({
        kind: 'ok',
        message: `Connected MetaMask Snap (PQ): ${shortenZkAddress(connected.address, 12, 8)}`,
      });
      onConnected?.(connected);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to connect the Zekko MetaMask Snap.',
      });
    } finally {
      setBusyAction(null);
    }
  }, [
    clearError,
    connectMetaMaskSnap,
    customSnapInput,
    onConnected,
    setSnapId,
    snapId,
  ]);

  const handleAddNetworkAndConnect = useCallback(async (): Promise<void> => {
    setFeedback(null);
    clearError();
    setBusyAction('add');
    const targetSnapId = customSnapInput.trim() || snapId;
    if (targetSnapId !== snapId) {
      setSnapId(targetSnapId);
    }
    try {
      const res = await addTestnetToWallet('metamask-snap', {
        snapId: targetSnapId,
      });
      if (res.connected && res.account) {
        setFeedback({
          kind: 'ok',
          message: `${res.message} (${shortenZkAddress(res.account.address, 12, 8)})`,
        });
        onConnected?.(res.account);
      } else {
        setFeedback({
          kind: res.added ? 'ok' : 'error',
          message: res.message,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to add Zekko Testnet to MetaMask Snap.',
      });
    } finally {
      setBusyAction(null);
    }
  }, [
    addTestnetToWallet,
    clearError,
    customSnapInput,
    onConnected,
    setSnapId,
    snapId,
  ]);

  const busy = isLoading || busyAction !== null;

  return (
    <div
      data-testid={`${idPrefix}-panel`}
      className={compact ? 'space-y-3.5' : 'space-y-4'}
    >
      <div className="rounded-md border border-hairline bg-void p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck
              className="h-4 w-4 shrink-0 text-brand-primary"
              aria-hidden="true"
            />
            <span className="font-mono text-sm font-semibold text-ink-primary">
              MetaMask Snap (PQ)
            </span>
          </div>
          <span
            data-testid={`${idPrefix}-status-badge`}
            className={`rounded-xs border px-2 py-0.5 font-mono text-[11px] font-medium ${badgeClass}`}
          >
            {badgeLabel}
          </span>
        </div>

        <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
          Real FIPS 204 ML-DSA-65 WASM inside MetaMask Flask. Public{' '}
          <code className="font-mono text-ink-primary">snaps.metamask.io</code>{' '}
          listing pending third-party audit.
        </p>

        {isSnapActive && account && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2.5 py-1.5 text-xs text-semantic-ok">
            <span className="font-mono">
              Active: {shortenZkAddress(account.address, 12, 8)}
            </span>
            <span className="font-mono text-[11px]">
              Signed inside MetaMask Snap
            </span>
          </div>
        )}

        {!flaskReady && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <a
              href={METAMASK_FLASK_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-xs border border-brand-primary/50 bg-brand-primary-subtle px-2.5 py-1 font-mono text-xs font-medium text-brand-primary hover:bg-brand-primary hover:text-ink-on-brand"
            >
              <span>Install MetaMask Flask</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <span className="text-ink-secondary">
              Local server:{' '}
              <code className="font-mono text-ink-primary">
                cd packages/zekko-snap &amp;&amp; npm run serve
              </code>
            </span>
          </div>
        )}
      </div>

      {/* Collapsible Snap ID selector */}
      <div className="rounded-sm border border-hairline bg-void">
        <button
          type="button"
          onClick={() => setSelectorOpen((prev) => !prev)}
          aria-expanded={selectorOpen}
          data-testid={`${idPrefix}-snap-id-toggle`}
          className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left font-mono text-xs text-ink-secondary hover:text-ink-primary"
        >
          <span className="truncate">
            Snap ID: <span className="text-ink-primary">{snapId}</span>
          </span>
          {selectorOpen ? (
            <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
        </button>

        {selectorOpen && (
          <div className="space-y-3 border-t border-hairline p-3 text-xs">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleSelectSnapPreset(DEFAULT_ZEKKO_SNAP_ID)}
                className={`rounded-xs border px-2.5 py-1 font-mono text-[11px] ${
                  snapId === DEFAULT_ZEKKO_SNAP_ID
                    ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                    : 'border-hairline bg-surface text-ink-secondary hover:text-ink-primary'
                }`}
              >
                Local Preview ({DEFAULT_ZEKKO_SNAP_ID})
              </button>
              <button
                type="button"
                onClick={() => handleSelectSnapPreset(NPM_ZEKKO_SNAP_ID)}
                className={`rounded-xs border px-2.5 py-1 font-mono text-[11px] ${
                  snapId === NPM_ZEKKO_SNAP_ID
                    ? 'border-brand-primary bg-brand-primary-subtle text-brand-primary'
                    : 'border-hairline bg-surface text-ink-secondary hover:text-ink-primary'
                }`}
              >
                Published ({NPM_ZEKKO_SNAP_ID})
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-snap-id-input`}
                className="block font-medium text-ink-secondary"
              >
                Custom Snap ID
              </label>
              <div className="flex gap-2">
                <input
                  id={`${idPrefix}-snap-id-input`}
                  type="text"
                  value={customSnapInput}
                  onChange={(ev) => setCustomSnapInput(ev.target.value)}
                  placeholder={DEFAULT_ZEKKO_SNAP_ID}
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 rounded-sm border border-hairline bg-surface px-2.5 py-1.5 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
                />
                <button
                  type="button"
                  onClick={handleApplyCustomSnapId}
                  className="shrink-0 rounded-sm border border-hairline bg-raised px-3 py-1.5 font-mono text-xs text-ink-primary hover:border-brand-primary/60"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`flex items-start gap-2 rounded-sm border p-3 text-xs leading-relaxed ${
            feedback.kind === 'ok'
              ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
              : 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span className="break-words">{feedback.message}</span>
        </div>
      )}

      <div
        className={
          compact
            ? 'flex flex-col gap-2'
            : 'grid grid-cols-1 gap-2.5 sm:grid-cols-2'
        }
      >
        <button
          type="button"
          disabled={busy || !hasMetaMask}
          onClick={() => void handleAddNetworkAndConnect()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {busyAction === 'add'
              ? 'Awaiting MetaMask Popup...'
              : 'Add Zekko Testnet & Connect'}
          </span>
        </button>

        <button
          type="button"
          disabled={busy || !hasMetaMask}
          onClick={() => void handleConnectSnap()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-sm border border-brand-primary/60 bg-brand-primary-subtle px-4 py-2.5 font-mono text-xs font-semibold text-brand-primary transition-colors duration-150 hover:bg-brand-primary hover:text-ink-on-brand disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {busyAction === 'connect'
              ? 'Connecting Snap...'
              : 'Install & Connect MetaMask Snap'}
          </span>
        </button>
      </div>
    </div>
  );
}
