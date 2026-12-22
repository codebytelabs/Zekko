// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Layers,
  PlusCircle,
  Radio,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  ZEKKO_CHAIN_ID,
  ZEKKO_CHAIN_NAME,
  ZEKKO_DEFAULT_SCHEME,
  ZEKKO_NATIVE_CURRENCY,
  getDefaultRpcUrl,
  toWsUrl,
  useZekko,
} from '@zekko/provider';

const EVM_CHAIN_ID_DEC = 8_022_785;
const EVM_CHAIN_ID_HEX = '0x7a6b01';
const LOCAL_RPC_URL = 'http://127.0.0.1:26657';
const DEFAULT_EXPLORER_URL = 'https://explorer.zekko.network';
const EXTENSION_RELEASE_URL =
  'https://github.com/codebytelabs/Zekko/releases/tag/v1.0.0-wallet-extension';

interface Eip1193Provider {
  isMetaMask?: boolean;
  isTrust?: boolean;
  isTrustWallet?: boolean;
  isPhantom?: boolean;
  isRabby?: boolean;
  isCoinbaseWallet?: boolean;
  providers?: Eip1193Provider[];
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

interface PhantomWindow {
  ethereum?: Eip1193Provider;
  solana?: { isPhantom?: boolean };
}

interface TrustWalletWindow {
  ethereum?: Eip1193Provider;
}

interface InjectedWindow extends Window {
  ethereum?: Eip1193Provider;
  phantom?: PhantomWindow;
  trustwallet?: TrustWalletWindow;
}

interface NetworkField {
  key: string;
  label: string;
  value: string;
}

interface WalletActionStatus {
  kind: 'ok' | 'info' | 'error';
  message: string;
}

function getInjectedProviders(): {
  metamask: Eip1193Provider | null;
  trustWallet: Eip1193Provider | null;
  phantomEvm: Eip1193Provider | null;
  phantomSolana: boolean;
  anyEvm: Eip1193Provider | null;
} {
  if (typeof window === 'undefined') {
    return {
      metamask: null,
      trustWallet: null,
      phantomEvm: null,
      phantomSolana: false,
      anyEvm: null,
    };
  }
  const win = window as InjectedWindow;
  const phantomEvm = win.phantom?.ethereum ?? null;
  const phantomSolana = Boolean(win.phantom?.solana?.isPhantom);
  const rootEth = win.ethereum ?? null;
  const list = Array.isArray(rootEth?.providers)
    ? rootEth.providers
    : rootEth
      ? [rootEth]
      : [];

  const trustWallet =
    list.find((p) => Boolean(p.isTrust || p.isTrustWallet)) ??
    win.trustwallet?.ethereum ??
    (rootEth && (rootEth.isTrust || rootEth.isTrustWallet) ? rootEth : null);

  const metamask =
    list.find(
      (p) => p.isMetaMask && !p.isPhantom && !p.isRabby && !p.isTrust && !p.isTrustWallet
    ) ??
    (rootEth && rootEth.isMetaMask && !rootEth.isPhantom && !rootEth.isTrust && !rootEth.isTrustWallet
      ? rootEth
      : null);

  const anyEvm = trustWallet ?? metamask ?? rootEth ?? phantomEvm ?? null;
  return { metamask, trustWallet, phantomEvm, phantomSolana, anyEvm };
}

function toWalletErrorMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const rec = err as { code?: unknown; message?: unknown };
    if (rec.code === 4001) {
      return 'Wallet request was rejected by user.';
    }
    if (typeof rec.message === 'string' && rec.message.trim().length > 0) {
      return rec.message.trim();
    }
  }
  return err instanceof Error ? err.message : 'Unable to add Zekko Testnet to wallet.';
}

export function AddTestnetCard(): React.ReactElement {
  const { rpcUrl, hasExtension, connectExtension } = useZekko();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<WalletActionStatus | null>(null);
  const [busyTarget, setBusyTarget] = useState<string | null>(null);
  const [detected, setDetected] = useState<{
    metamask: boolean;
    trustWallet: boolean;
    phantomEvm: boolean;
    phantomSolana: boolean;
    anyEvm: boolean;
  }>({
    metamask: false,
    trustWallet: false,
    phantomEvm: false,
    phantomSolana: false,
    anyEvm: false,
  });

  useEffect(() => {
    const found = getInjectedProviders();
    setDetected({
      metamask: found.metamask !== null,
      trustWallet: found.trustWallet !== null,
      phantomEvm: found.phantomEvm !== null,
      phantomSolana: found.phantomSolana,
      anyEvm: found.anyEvm !== null,
    });
  }, []);

  const publicRpcUrl = useMemo(() => {
    const active = rpcUrl || getDefaultRpcUrl();
    return active.replace(/\/+$/, '');
  }, [rpcUrl]);

  const publicWsUrl = useMemo(() => toWsUrl(publicRpcUrl), [publicRpcUrl]);
  const evmRpcEndpoint = `${publicRpcUrl}/rpc`;
  const explorerUrl = DEFAULT_EXPLORER_URL;

  const networkFields: readonly NetworkField[] = useMemo(
    () => [
      { key: 'chain-name', label: 'Network Name', value: ZEKKO_CHAIN_NAME },
      {
        key: 'chain-id',
        label: 'Native Chain ID / EVM Chain ID',
        value: `${ZEKKO_CHAIN_ID} · EVM ${EVM_CHAIN_ID_DEC} (${EVM_CHAIN_ID_HEX})`,
      },
      { key: 'rpc-url', label: 'Public REST / Native RPC', value: publicRpcUrl },
      { key: 'evm-rpc', label: 'JSON-RPC 2.0 Endpoint (EVM)', value: evmRpcEndpoint },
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
    [publicRpcUrl, evmRpcEndpoint, publicWsUrl, explorerUrl]
  );

  const networkJsonPayload = useMemo(
    () =>
      JSON.stringify(
        {
          chainId: ZEKKO_CHAIN_ID,
          evmChainIdDecimal: EVM_CHAIN_ID_DEC,
          evmChainIdHex: EVM_CHAIN_ID_HEX,
          chainName: ZEKKO_CHAIN_NAME,
          rpcUrl: publicRpcUrl,
          jsonRpcUrl: evmRpcEndpoint,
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
    [publicRpcUrl, evmRpcEndpoint, publicWsUrl, explorerUrl]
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

  async function addToEvmWallet(target: 'metamask' | 'phantom-evm'): Promise<void> {
    setActionStatus(null);
    const providers = getInjectedProviders();
    const provider =
      target === 'phantom-evm'
        ? providers.phantomEvm
        : providers.trustWallet ?? providers.metamask ?? providers.anyEvm;

    const targetLabel =
      target === 'phantom-evm'
        ? 'Phantom (EVM)'
        : providers.trustWallet
          ? 'Trust Wallet'
          : providers.metamask
            ? 'MetaMask'
            : 'your EVM wallet';

    if (!provider) {
      setActionStatus({
        kind: 'info',
        message:
          target === 'phantom-evm'
            ? 'Phantom EVM provider not detected in this browser. Install Phantom (or copy the JSON-RPC URL below to add manually). Note: Phantom cannot sign native NIST FIPS 204 ML-DSA-65 transactions yet — use Zekko Web Vault or Zekko Chrome MV3 Extension for PQ signing.'
            : 'No EVM browser wallet (MetaMask / Trust Wallet / Rabby / Coinbase Wallet) detected. Install one or copy the JSON-RPC URL below. Native NIST FIPS 204 ML-DSA-65 signing requires Zekko Web Vault or Zekko Chrome MV3 Extension today (Chrome Web Store publishing + MetaMask Snap planned post-audit; Trust Wallet Core integration planned post-mainnet).',
      });
      return;
    }

    setBusyTarget(target);
    try {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: EVM_CHAIN_ID_HEX,
            chainName: ZEKKO_CHAIN_NAME,
            nativeCurrency: {
              name: ZEKKO_NATIVE_CURRENCY.name,
              symbol: ZEKKO_NATIVE_CURRENCY.symbol,
              decimals: ZEKKO_NATIVE_CURRENCY.decimals,
            },
            rpcUrls: [evmRpcEndpoint],
            blockExplorerUrls: [explorerUrl],
          },
        ],
      });
      setActionStatus({
        kind: 'ok',
        message: `${ZEKKO_CHAIN_NAME} (Chain ID ${EVM_CHAIN_ID_DEC}) added to ${targetLabel}. Native NIST FIPS 204 ML-DSA-65 signing stays on Zekko Web Vault or Zekko Chrome MV3 Extension.`,
      });
    } catch (err) {
      setActionStatus({
        kind: 'error',
        message: toWalletErrorMessage(err),
      });
    } finally {
      setBusyTarget(null);
    }
  }

  async function handleConnectZekkoExtension(): Promise<void> {
    setActionStatus(null);
    if (!hasExtension) {
      setActionStatus({
        kind: 'info',
        message:
          'Zekko Chrome Extension (window.zekko) is not installed in this browser. Load apps/wallet-extension unpacked in Chrome or use the built-in Web Vault on /wallet for full NIST FIPS 204 ML-DSA-65 signing.',
      });
      return;
    }
    setBusyTarget('zekko-ext');
    try {
      const acct = await connectExtension();
      setActionStatus({
        kind: 'ok',
        message: `Connected Zekko Extension (${acct.address.slice(0, 12)}...${acct.address.slice(-6)}) on ${ZEKKO_CHAIN_ID}.`,
      });
    } catch (err) {
      setActionStatus({
        kind: 'error',
        message: toWalletErrorMessage(err),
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
              One post-quantum hybrid identity ({ZEKKO_CHAIN_ID}) across native, EVM, and Ed25519 curves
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

      {/* Supported Wallets & One-Click Add Buttons */}
      <div className="grid grid-cols-1 gap-4 border-b border-hairline p-5 lg:grid-cols-3">
        {/* Native PQ Wallets */}
        <div className="flex flex-col justify-between rounded-sm border border-brand-primary/40 bg-void p-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-ink-primary">
                <ShieldCheck className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                Zekko Native PQ
              </span>
              <span className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2 py-0.5 font-mono text-[11px] font-medium text-semantic-ok">
                Full PQ Signing
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
              Built-in Web Vault (AES-256-GCM) and Zekko Chrome Extension (
              <code className="font-mono text-ink-primary">window.zekko</code>). Signs native{' '}
              <code className="font-mono text-ink-primary">Ed25519 + ML-DSA-65</code> and{' '}
              <code className="font-mono text-ink-primary">secp256k1 + ML-DSA-65</code> envelopes locally in WASM.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyTarget !== null}
              onClick={() => void handleConnectZekkoExtension()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm bg-brand-primary px-3 py-2 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
            >
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{hasExtension ? 'Connect Zekko Extension' : 'Zekko Extension'}</span>
            </button>
            <a
              href={EXTENSION_RELEASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-sm border border-brand-primary/50 bg-brand-primary-subtle px-3 py-2 font-mono text-xs font-medium text-brand-primary transition-colors duration-150 hover:bg-brand-primary hover:text-ink-on-brand"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download Extension (.zip)</span>
            </a>
            <Link
              href="/wallet"
              prefetch={false}
              className="inline-flex items-center justify-center rounded-sm border border-hairline bg-surface px-3 py-2 font-mono text-xs text-ink-primary hover:border-brand-primary/60"
            >
              Web Vault
            </Link>
          </div>
        </div>

        {/* MetaMask / Trust / EVM Wallets */}
        <div className="flex flex-col justify-between rounded-sm border border-hairline bg-void p-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-display text-sm font-semibold text-ink-primary">
                MetaMask / Trust / EVM Wallets
              </span>
              <span className="rounded-xs border border-brand-signal/40 bg-brand-signal-subtle px-2 py-0.5 font-mono text-[11px] font-medium text-brand-signal">
                EIP-3085 RPC
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
              Add Zekko Testnet (Chain ID{' '}
              <code className="font-mono text-ink-primary">{EVM_CHAIN_ID_DEC}</code>) to MetaMask,
              Trust Wallet, Rabby, or Coinbase Wallet via{' '}
              <code className="font-mono text-ink-primary">wallet_addEthereumChain</code>. Classical
              EVM wallets support <code className="font-mono text-ink-primary">secp256k1</code> only
              — native NIST FIPS 204 ML-DSA-65 signing requires Zekko Web Vault or Zekko Chrome MV3
              Extension today (Chrome Web Store + MetaMask Snap post-audit; Trust Wallet Core
              post-mainnet).
            </p>
          </div>
          <div className="mt-4">
            <button
              type="button"
              data-testid="add-metamask-network-btn"
              disabled={busyTarget !== null}
              onClick={() => void addToEvmWallet('metamask')}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm border border-brand-primary/60 bg-brand-primary-subtle px-3 py-2 font-mono text-xs font-semibold text-brand-primary transition-colors duration-150 hover:bg-brand-primary hover:text-ink-on-brand disabled:opacity-50"
            >
              <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {busyTarget === 'metamask'
                  ? 'Requesting Wallet...'
                  : detected.trustWallet
                    ? 'Add to Trust Wallet'
                    : detected.metamask
                      ? 'Add to MetaMask'
                      : 'Add to MetaMask / Trust / EVM'}
              </span>
            </button>
          </div>
        </div>

        {/* Phantom (EVM + Solana Ed25519 note) */}
        <div className="flex flex-col justify-between rounded-sm border border-hairline bg-void p-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-display text-sm font-semibold text-ink-primary">
                Phantom (EVM / Ed25519)
              </span>
              <span className="rounded-xs border border-hairline bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-ink-secondary">
                {detected.phantomEvm || detected.phantomSolana ? 'Detected' : 'EVM Shim Only'}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
              Phantom&apos;s Solana provider does not allow custom non-Solana chains or native
              ML-DSA-65 signing. If Phantom EVM is enabled, you can add Zekko&apos;s EVM RPC below;
              for <code className="font-mono text-ink-primary">Ed25519 + ML-DSA-65</code> signing,
              use Zekko Web Vault.
            </p>
          </div>
          <div className="mt-4">
            <button
              type="button"
              data-testid="add-phantom-network-btn"
              disabled={busyTarget !== null}
              onClick={() => void addToEvmWallet('phantom-evm')}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-2 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60 disabled:opacity-50"
            >
              <PlusCircle className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
              <span>
                {busyTarget === 'phantom-evm'
                  ? 'Requesting Phantom...'
                  : detected.phantomEvm
                    ? 'Add to Phantom (EVM)'
                    : 'Add via Phantom (EVM)'}
              </span>
            </button>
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

      {/* Why Native / EVM / Ed25519 formats exist */}
      <div className="border-b border-hairline bg-void/60 px-5 py-4">
        <div className="flex items-start gap-2.5">
          <Layers className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary" aria-hidden="true" />
          <div className="space-y-1 text-xs leading-relaxed text-ink-secondary">
            <p className="font-mono font-semibold text-ink-primary">
              Why does Zekko support Native (zk1…), EVM (secp256k1), and Ed25519 formats?
            </p>
            <p>
              It is <strong className="text-ink-primary">one single Zekko network and one hybrid identity</strong>.
              Every Zekko wallet binds a classical public key and a NIST FIPS 204 ML-DSA post-quantum
              key into one canonical <code className="font-mono text-ink-primary">zk1…</code>{' '}
              Bech32m address. Choosing <code className="font-mono text-ink-primary">Ed25519 + ML-DSA-65</code>{' '}
              aligns with Solana/Sui/Cosmos key curves, while choosing{' '}
              <code className="font-mono text-ink-primary">secp256k1 + ML-DSA-65</code> also derives
              a companion EIP-55 <code className="font-mono text-ink-primary">0x…</code> address
              for Ethereum/Bitcoin custody workflows.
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
