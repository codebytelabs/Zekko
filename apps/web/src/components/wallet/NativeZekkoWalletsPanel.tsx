// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  PlusCircle,
  Terminal,
  Wallet,
} from 'lucide-react';
import {
  shortenZkAddress,
  useZekko,
  type ZekkoAccount,
} from '@zekko/provider';

const EXTENSION_RELEASE_URL =
  'https://github.com/codebytelabs/Zekko/releases/tag/v1.0.0-wallet-extension';

const CLI_COMMANDS: readonly { key: string; label: string; cmd: string }[] = [
  { key: 'new', label: 'Generate offline keypair', cmd: 'zekko-wallet new' },
  {
    key: 'balance',
    label: 'Query testnet balance',
    cmd: 'zekko-wallet balance --rpc https://testnet-rpc.zekko.network',
  },
  {
    key: 'sign',
    label: 'Air-gapped offline signing',
    cmd: 'zekko-wallet sign --offline',
  },
];

export interface NativeZekkoWalletsPanelProps {
  idPrefix: string;
  compact?: boolean;
  onConnected?: (account: ZekkoAccount) => void;
}

interface PanelFeedback {
  kind: 'ok' | 'error';
  message: string;
}

export function NativeZekkoWalletsPanel({
  idPrefix,
  compact = false,
  onConnected,
}: NativeZekkoWalletsPanelProps): React.ReactElement {
  const {
    account,
    mode,
    hasExtension,
    isLoading,
    clearError,
    connectExtension,
    addTestnetToWallet,
  } = useZekko();

  const [busyAction, setBusyAction] = useState<'connect' | 'add' | null>(null);
  const [feedback, setFeedback] = useState<PanelFeedback | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isExtensionActive = mode === 'extension' && account !== null;

  const handleCopyCommand = useCallback(
    async (key: string, cmd: string): Promise<void> => {
      try {
        await navigator.clipboard.writeText(cmd);
        setCopiedKey(key);
        window.setTimeout(() => {
          setCopiedKey((current) => (current === key ? null : current));
        }, 1800);
      } catch {
        // Clipboard unavailable
      }
    },
    []
  );

  const handleConnectExtension = useCallback(async (): Promise<void> => {
    setFeedback(null);
    clearError();
    setBusyAction('connect');
    try {
      const connected = await connectExtension();
      setFeedback({
        kind: 'ok',
        message: `Connected Zekko Extension: ${shortenZkAddress(connected.address, 12, 8)}`,
      });
      onConnected?.(connected);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to connect Zekko Chrome Extension.',
      });
    } finally {
      setBusyAction(null);
    }
  }, [clearError, connectExtension, onConnected]);

  const handleAddNetworkPopup = useCallback(async (): Promise<void> => {
    setFeedback(null);
    clearError();
    setBusyAction('add');
    try {
      const res = await addTestnetToWallet('extension');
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
            : 'Unable to configure Zekko Testnet in Chrome Extension.',
      });
    } finally {
      setBusyAction(null);
    }
  }, [addTestnetToWallet, clearError, onConnected]);

  const busy = isLoading || busyAction !== null;

  return (
    <div
      data-testid={`${idPrefix}-panel`}
      className={compact ? 'space-y-3.5' : 'space-y-4'}
    >
      {/* 1. Zekko Chrome Extension */}
      <div className="space-y-3 rounded-md border border-hairline bg-void p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet
              className="h-4 w-4 shrink-0 text-brand-primary"
              aria-hidden="true"
            />
            <span className="font-mono text-sm font-semibold text-ink-primary">
              Zekko Chrome Extension
            </span>
          </div>
          <span
            data-testid={`${idPrefix}-extension-badge`}
            className={`rounded-xs border px-2 py-0.5 font-mono text-[11px] font-medium ${
              hasExtension
                ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
            }`}
          >
            {hasExtension ? 'Installed' : 'Not Installed'}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-ink-secondary">
          {hasExtension
            ? 'Injected window.zekko provider detected. Approve the popup to share your zk1… address and sign post-quantum transactions locally.'
            : 'Install the Zekko Chrome Extension (Developer Preview) for a dedicated popup signer with real FIPS 204 ML-DSA-65 keys.'}
        </p>

        {isExtensionActive && account && (
          <div className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2.5 py-1.5 font-mono text-xs text-semantic-ok">
            Active: {shortenZkAddress(account.address, 12, 8)}
          </div>
        )}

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
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {hasExtension ? (
          <div
            className={
              compact
                ? 'flex flex-col gap-2'
                : 'grid grid-cols-1 gap-2.5 sm:grid-cols-2'
            }
          >
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConnectExtension()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {busyAction === 'connect'
                  ? 'Awaiting Approval...'
                  : 'Connect Zekko Extension'}
              </span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAddNetworkPopup()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-sm border border-brand-primary/60 bg-brand-primary-subtle px-4 py-2.5 font-mono text-xs font-semibold text-brand-primary transition-colors duration-150 hover:bg-brand-primary hover:text-ink-on-brand disabled:cursor-not-allowed disabled:opacity-50"
            >
              <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {busyAction === 'add'
                  ? 'Switching RPC...'
                  : 'Add Zekko Testnet (Popup)'}
              </span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <a
              href={EXTENSION_RELEASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Download Chrome Extension (Developer Preview)</span>
            </a>
            <ol className="list-inside list-decimal space-y-1 text-xs leading-relaxed text-ink-secondary">
              <li>
                Unzip{' '}
                <code className="font-mono text-ink-primary">
                  zekko-wallet-extension-v1.0.0.zip
                </code>{' '}
                (verify <code className="font-mono text-ink-primary">SHA256SUMS.txt</code>).
              </li>
              <li>
                Open <code className="font-mono text-ink-primary">chrome://extensions</code>{' '}
                and turn <strong className="text-ink-primary">Developer mode</strong> ON.
              </li>
              <li>
                Click <strong className="text-ink-primary">Load unpacked</strong>, pick the
                unzipped folder, and reload this page.
              </li>
            </ol>
          </div>
        )}
      </div>

      {/* 2. Standalone Rust CLI (Offline Cold Signer) */}
      <div className="space-y-3 rounded-md border border-hairline bg-void p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal
              className="h-4 w-4 shrink-0 text-brand-primary"
              aria-hidden="true"
            />
            <span className="font-mono text-sm font-semibold text-ink-primary">
              zekko-wallet Rust CLI
            </span>
          </div>
          <span className="rounded-xs border border-hairline bg-raised px-2 py-0.5 font-mono text-[11px] text-ink-secondary">
            Offline Cold Signer
          </span>
        </div>

        <p className="text-xs leading-relaxed text-ink-secondary">
          Air-gapped standalone Rust binary for sovereign key generation and
          offline ML-DSA-65 transaction signing.
        </p>

        <div className="space-y-2">
          {CLI_COMMANDS.map((item) => {
            const isCopied = copiedKey === item.key;
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 rounded-xs border border-hairline bg-surface px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="text-[11px] text-ink-secondary">
                    {item.label}
                  </div>
                  <code className="block truncate font-mono text-xs text-ink-primary">
                    {item.cmd}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyCommand(item.key, item.cmd)}
                  aria-label={`Copy ${item.cmd}`}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xs border border-hairline bg-void text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                >
                  {isCopied ? (
                    <Check
                      className="h-3.5 w-3.5 text-semantic-ok"
                      aria-hidden="true"
                    />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
