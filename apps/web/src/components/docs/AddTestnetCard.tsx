// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Layers,
  PlusCircle,
  Radio,
  ShieldCheck,
  Terminal,
  Wallet,
} from 'lucide-react';
import {
  ZEKKO_CHAIN_ID,
  ZEKKO_CHAIN_NAME,
  ZEKKO_DEFAULT_SCHEME,
  ZEKKO_NATIVE_CURRENCY,
  getDefaultRpcUrl,
  shortenZkAddress,
  toWsUrl,
  useZekko,
} from '@zekko/provider';

const LOCAL_RPC_URL = 'http://127.0.0.1:26657';
const DEFAULT_EXPLORER_URL = 'https://explorer.zekko.network';
const METAMASK_FLASK_URL = 'https://metamask.io/flask/';
const EXTENSION_RELEASE_URL =
  'https://github.com/codebytelabs/Zekko/releases/tag/v1.0.0-wallet-extension';

interface NetworkField {
  key: string;
  label: string;
  value: string;
}

interface WalletActionStatus {
  kind: 'ok' | 'info' | 'error';
  message: string;
}

export function AddTestnetCard(): React.ReactElement {
  const {
    rpcUrl,
    hasExtension,
    hasMetaMask,
    hasMetaMaskSnaps,
    isMetaMaskFlask,
    addTestnetToWallet,
  } = useZekko();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<WalletActionStatus | null>(null);
  const [busyTarget, setBusyTarget] = useState<
    'metamask-snap' | 'extension' | 'web-vault' | null
  >(null);

  const flaskReady = isMetaMaskFlask || hasMetaMaskSnaps;

  const publicRpcUrl = useMemo(() => {
    const active = rpcUrl || getDefaultRpcUrl();
    return active.replace(/\/+$/, '');
  }, [rpcUrl]);

  const publicWsUrl = useMemo(() => toWsUrl(publicRpcUrl), [publicRpcUrl]);
  const explorerUrl = DEFAULT_EXPLORER_URL;

  const networkFields: readonly NetworkField[] = useMemo(
    () => [
      { key: 'chain-name', label: 'Network Name', value: ZEKKO_CHAIN_NAME },
      { key: 'chain-id', label: 'Chain ID', value: ZEKKO_CHAIN_ID },
      { key: 'rpc-url', label: 'Public REST / Native RPC', value: publicRpcUrl },
      { key: 'ws-url', label: 'Live WebSocket URL', value: publicWsUrl },
      { key: 'explorer-url', label: 'Block Explorer URL', value: explorerUrl },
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
    ],
    [publicRpcUrl, publicWsUrl, explorerUrl]
  );

  const networkJsonPayload = useMemo(
    () =>
      JSON.stringify(
        {
          chainId: ZEKKO_CHAIN_ID,
          chainName: ZEKKO_CHAIN_NAME,
          rpcUrl: publicRpcUrl,
          wsUrl: publicWsUrl,
          blockExplorerUrl: explorerUrl,
          localRpcUrl: LOCAL_RPC_URL,
          nativeCurrency: ZEKKO_NATIVE_CURRENCY,
          defaultScheme: ZEKKO_DEFAULT_SCHEME,
          minFeeZek: '1000000000000000',
        },
        null,
        2
      ),
    [publicRpcUrl, publicWsUrl, explorerUrl]
  );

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

  async function handleAddTarget(
    target: 'metamask-snap' | 'extension' | 'web-vault'
  ): Promise<void> {
    setActionStatus(null);
    if (target === 'metamask-snap' && !hasMetaMask) {
      setActionStatus({
        kind: 'info',
        message:
          'MetaMask is not detected in this browser. Install MetaMask Flask to run the Zekko MetaMask Snap (Developer Preview) with real FIPS 204 ML-DSA-65 WASM signing.',
      });
      return;
    }
    if (target === 'extension' && !hasExtension) {
      setActionStatus({
        kind: 'info',
        message:
          'Zekko Chrome Extension (window.zekko) is not installed. Download the Developer Preview .zip and load it unpacked via chrome://extensions.',
      });
      return;
    }

    setBusyTarget(target);
    try {
      const res = await addTestnetToWallet(target, { rpcUrl: publicRpcUrl });
      const addrSuffix = res.account
        ? ` (${shortenZkAddress(res.account.address, 12, 8)})`
        : '';
      setActionStatus({
        kind: res.added ? 'ok' : 'error',
        message: `${res.message}${addrSuffix}`,
      });
    } catch (err) {
      setActionStatus({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to add Zekko Testnet to wallet.',
      });
    } finally {
      setBusyTarget(null);
    }
  }

  return (
    <section
      aria-labelledby="add-testnet-heading"
      data-testid="add-network-section"
      className="my-6 overflow-hidden rounded-md border border-border-strong bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline bg-raised px-5 py-4">
        <div className="flex items-center gap-2.5">
          <Radio className="h-4 w-4 text-brand-primary" aria-hidden="true" />
          <div>
            <h2
              id="add-testnet-heading"
              className="font-display text-base font-semibold text-ink-primary"
            >
              Add Zekko Testnet &amp; Supported Wallets
            </h2>
            <p className="font-mono text-xs text-ink-secondary">
              Real FIPS 204 ML-DSA-65 post-quantum signing on {ZEKKO_CHAIN_ID}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            void copyValue('json-bundle', networkJsonPayload);
          }}
          className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-void px-3 py-1.5 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
        >
          {copiedKey === 'json-bundle' ? (
            <>
              <Check className="h-3.5 w-3.5 text-semantic-ok" aria-hidden="true" />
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

      {/* 3 Supported PQ Wallet Paths */}
      <div className="grid grid-cols-1 gap-4 border-b border-hairline p-5 lg:grid-cols-3">
        {/* 1. MetaMask Snap (Flask Developer Preview) */}
        <div className="flex flex-col justify-between rounded-sm border border-brand-primary/40 bg-void p-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-ink-primary">
                <ShieldCheck className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                MetaMask Snap (PQ)
              </span>
              <span
                className={`rounded-xs border px-2 py-0.5 font-mono text-[11px] font-medium ${
                  flaskReady
                    ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                    : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                }`}
              >
                {flaskReady ? 'Flask Ready' : 'Flask Preview'}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
              Runs real FIPS 204 <code className="font-mono text-ink-primary">ML-DSA-65</code>{' '}
              WASM inside MetaMask Flask. Raw MetaMask{' '}
              <code className="font-mono text-ink-primary">wallet_addEthereumChain</code>{' '}
              cannot sign ML-DSA-65; use the Zekko MetaMask Snap for genuine post-quantum
              signing. Public <code className="font-mono text-ink-primary">snaps.metamask.io</code>{' '}
              listing pending third-party audit.
            </p>
          </div>
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              data-testid="add-metamask-snap-btn"
              disabled={busyTarget !== null}
              onClick={() => void handleAddTarget('metamask-snap')}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm bg-brand-primary px-3 py-2 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
            >
              <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {busyTarget === 'metamask-snap'
                  ? 'Requesting Snap...'
                  : 'Add to MetaMask Snap (PQ)'}
              </span>
            </button>
            {!flaskReady && (
              <a
                href={METAMASK_FLASK_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1 rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-[11px] text-ink-secondary hover:border-brand-primary/60 hover:text-ink-primary"
              >
                <span>Get MetaMask Flask</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>

        {/* 2. Zekko Chrome Extension + CLI */}
        <div className="flex flex-col justify-between rounded-sm border border-hairline bg-void p-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-ink-primary">
                <Wallet className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                Zekko Chrome Extension
              </span>
              <span
                className={`rounded-xs border px-2 py-0.5 font-mono text-[11px] font-medium ${
                  hasExtension
                    ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                    : 'border-hairline bg-surface text-ink-secondary'
                }`}
              >
                {hasExtension ? 'Installed' : 'Developer Preview'}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
              Standalone <code className="font-mono text-ink-primary">window.zekko</code> popup
              signer with full <code className="font-mono text-ink-primary">Ed25519 + ML-DSA-65</code>{' '}
              and <code className="font-mono text-ink-primary">secp256k1 + ML-DSA-65</code>{' '}
              signing. Air-gapped CLI users can run{' '}
              <code className="font-mono text-ink-primary">zekko-wallet balance --rpc {publicRpcUrl}</code>.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="add-zekko-extension-btn"
              disabled={busyTarget !== null}
              onClick={() => void handleAddTarget('extension')}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm border border-brand-primary/60 bg-brand-primary-subtle px-3 py-2 font-mono text-xs font-semibold text-brand-primary transition-colors duration-150 hover:bg-brand-primary hover:text-ink-on-brand disabled:opacity-50"
            >
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {busyTarget === 'extension'
                  ? 'Switching RPC...'
                  : hasExtension
                    ? 'Add to Zekko Extension'
                    : 'Zekko Extension'}
              </span>
            </button>
            <a
              href={EXTENSION_RELEASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-2 font-mono text-xs text-ink-primary hover:border-brand-primary/60"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>.zip</span>
            </a>
          </div>
        </div>

        {/* 3. Browser Web Wallet */}
        <div className="flex flex-col justify-between rounded-sm border border-hairline bg-void p-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-ink-primary">
                <Terminal className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                Browser Web Wallet
              </span>
              <span className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2 py-0.5 font-mono text-[11px] font-medium text-semantic-ok">
                Zero Install
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
              Encrypted AES-256-GCM wallet right inside this browser with 24-word BIP-39
              recovery and local WASM post-quantum signing. Switch RPC to{' '}
              <code className="font-mono text-ink-primary">{ZEKKO_CHAIN_ID}</code> instantly
              or open <code className="font-mono text-ink-primary">/wallet</code>.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="add-browser-wallet-btn"
              disabled={busyTarget !== null}
              onClick={() => void handleAddTarget('web-vault')}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-2 font-mono text-xs font-medium text-ink-primary hover:border-brand-primary/60 disabled:opacity-50"
            >
              <PlusCircle className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
              <span>
                {busyTarget === 'web-vault'
                  ? 'Configuring...'
                  : 'Use in Browser Wallet'}
              </span>
            </button>
            <Link
              href="/wallet"
              prefetch={false}
              className="inline-flex items-center justify-center rounded-sm border border-hairline bg-surface px-3 py-2 font-mono text-xs text-ink-primary hover:border-brand-primary/60"
            >
              Open /wallet
            </Link>
          </div>
        </div>
      </div>

      {actionStatus && (
        <div
          role={actionStatus.kind === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`mx-5 mt-4 flex items-start gap-2.5 rounded-sm border p-3 text-xs leading-relaxed ${
            actionStatus.kind === 'ok'
              ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
              : actionStatus.kind === 'error'
                ? 'border-semantic-danger/50 bg-semantic-danger-subtle text-semantic-danger'
                : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
          }`}
        >
          {actionStatus.kind === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{actionStatus.message}</span>
        </div>
      )}

      {/* Why one hybrid identity */}
      <div className="border-b border-hairline bg-void/60 px-5 py-4">
        <div className="flex items-start gap-2.5">
          <Layers className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary" aria-hidden="true" />
          <div className="space-y-1 text-xs leading-relaxed text-ink-secondary">
            <p className="font-mono font-semibold text-ink-primary">
              One post-quantum identity across every wallet
            </p>
            <p>
              Every Zekko wallet binds a classical public key and a NIST FIPS 204 ML-DSA-65
              post-quantum key into one canonical{' '}
              <code className="font-mono text-ink-primary">zk1…</code> Bech32m address.
              Standard MetaMask <code className="font-mono text-ink-primary">wallet_addEthereumChain</code>{' '}
              cannot sign ML-DSA-65 natively — the Zekko MetaMask Snap brings real ML-DSA-65
              WASM signing directly into MetaMask Flask alongside the Zekko Chrome Extension,
              Browser Web Wallet, and <code className="font-mono text-ink-primary">zekko-wallet</code>{' '}
              Rust CLI.
            </p>
          </div>
        </div>
      </div>

      {/* Canonical RPC & Network Configuration Table */}
      <dl className="grid grid-cols-1 divide-y divide-hairline sm:grid-cols-2 sm:divide-y-0">
        {networkFields.map((field, index) => {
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
                <dd className="truncate font-mono text-xs font-medium tabular-nums text-ink-primary">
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
    </section>
  );
}
