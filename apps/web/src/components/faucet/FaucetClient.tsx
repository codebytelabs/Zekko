// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Droplets,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  clearFaucetCooldown,
  formatAssetAmount,
  formatLastCheckedTime,
  getCooldownRemainingSecs,
  isValidZkAddress,
  readFaucetCooldown,
  shortenZkAddress,
  useZekko,
  writeFaucetCooldown,
  ZekkoRpcError,
  type AddressBalances,
  type FaucetResponse,
  type RateLimitScope,
} from '@zekko/provider';
import { useAppShell } from '@/components/layout/AppProviders';
import {
  formatCooldownTimer,
  formatGroupedDecimal,
} from '@/components/wallet/walletHelpers';

type FaucetReceiptPhase = 'submitted' | 'confirming' | 'confirmed' | 'unknown';
type ReceiptBalanceState = 'idle' | 'updating' | 'ready' | 'failed';

interface FaucetReceipt {
  readonly response: FaucetResponse;
  readonly recipient: string;
  readonly rpcUrl: string;
  readonly phase: FaucetReceiptPhase;
  readonly blockHeight: number | null;
  readonly balanceState: ReceiptBalanceState;
  readonly refreshedBalances: AddressBalances | null;
}

function getBrowserStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function FaucetClient(): React.ReactElement {
  const {
    account,
    rpcClient,
    rpcUrl,
    rpcReady,
    rpcState,
    setRpcUrl,
    retryRpcProbe,
    claimFaucet,
    refreshBalances,
    trackTx,
  } = useZekko();
  const { openWalletDrawer, markOnboardingStep } = useAppShell();

  const [recipient, setRecipient] = useState<string>('');

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [cooldownEndMs, setCooldownEndMs] = useState<number | null>(null);
  const [cooldownScope, setCooldownScope] = useState<RateLimitScope | null>(null);
  const [cooldownAddress, setCooldownAddress] = useState<string>('');
  const [cooldownRemainingSecs, setCooldownRemainingSecs] = useState<number>(0);
  const [receipt, setReceipt] = useState<FaucetReceipt | null>(null);
  const [copiedTxId, setCopiedTxId] = useState<boolean>(false);
  const receiptRunRef = React.useRef<number>(0);
  const rpcUrlRef = React.useRef<string>(rpcUrl);
  const accountAddressRef = React.useRef<string | null>(account?.address ?? null);
  const announcedReceiptTxIdsRef = React.useRef<Set<string>>(new Set());

  rpcUrlRef.current = rpcUrl;
  accountAddressRef.current = account?.address ?? null;

  const chainInfo = rpcState.info;
  const infoLoading = rpcState.status === 'checking';
  const infoUnavailable = rpcState.status === 'unavailable';
  const infoStale = rpcState.status === 'stale';
  const lastCheckedLabel = formatLastCheckedTime(rpcState.lastCheckedAt);

  // Clear receipt & abort pending balance/receipt updates when switching RPC endpoint.
  useEffect(() => {
    receiptRunRef.current += 1;
    setReceipt((prev) => (prev && prev.rpcUrl !== rpcUrl ? null : prev));
  }, [rpcUrl]);

  const trimmedRecipient = recipient.trim();
  const hasInput = trimmedRecipient.length > 0;
  const addressIsValid = hasInput && isValidZkAddress(trimmedRecipient);

  // Restore persisted cooldown strictly for (rpcUrl, trimmedRecipient).
  // Switching recipient clears the lock if the other address has no active cooldown.
  useEffect(() => {
    if (!rpcReady) return;
    if (!addressIsValid) {
      setCooldownEndMs(null);
      setCooldownScope(null);
      setCooldownAddress('');
      setCooldownRemainingSecs(0);
      return;
    }
    const stored = readFaucetCooldown(getBrowserStorage(), rpcUrl, trimmedRecipient);
    if (stored) {
      setCooldownEndMs(stored.expiresAtMs);
      setCooldownScope(stored.scope);
      setCooldownAddress(trimmedRecipient);
      setCooldownRemainingSecs(getCooldownRemainingSecs(stored));
    } else {
      setCooldownEndMs(null);
      setCooldownScope(null);
      setCooldownAddress('');
      setCooldownRemainingSecs(0);
    }
  }, [rpcReady, rpcUrl, trimmedRecipient, addressIsValid]);

  // Live countdown ticker when rate-limited (HTTP 429)
  useEffect(() => {
    if (cooldownEndMs === null) {
      setCooldownRemainingSecs(0);
      return;
    }

    const updateRemaining = (): void => {
      const remaining = Math.ceil((cooldownEndMs - Date.now()) / 1000);
      if (remaining <= 0) {
        if (cooldownAddress) {
          clearFaucetCooldown(getBrowserStorage(), rpcUrl, cooldownAddress);
        }
        setCooldownRemainingSecs(0);
        setCooldownEndMs(null);
        setCooldownScope(null);
        setCooldownAddress('');
      } else {
        setCooldownRemainingSecs(remaining);
      }
    };

    updateRemaining();
    const interval = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(interval);
  }, [cooldownEndMs, cooldownAddress, rpcUrl]);

  useEffect(() => {
    return () => {
      receiptRunRef.current += 1;
    };
  }, []);

  const handleUseConnectedWallet = useCallback((): void => {
    if (!account) return;
    setRecipient(account.address);
    setSubmitError(null);
  }, [account]);

  const handleCopyTxId = useCallback(async (): Promise<void> => {
    if (!receipt) return;
    try {
      await navigator.clipboard.writeText(receipt.response.tx_id);
      setCopiedTxId(true);
      window.setTimeout(() => setCopiedTxId(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  }, [receipt]);

  const handleSubmit = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setSubmitError(null);
      setReceipt(null);

      if (!addressIsValid) {
        setSubmitError(
          'Enter a valid BIP-350 Bech32m zk1... address before requesting funds.'
        );
        return;
      }

      if (cooldownRemainingSecs > 0) {
        return;
      }

      setSubmitting(true);
      const runId = ++receiptRunRef.current;
      const targetRpcUrl = rpcUrl;
      const targetRecipient = trimmedRecipient;
      try {
        const result =
          account && targetRecipient === account.address
            ? await claimFaucet()
            : await rpcClient.requestFaucet(targetRecipient);

        if (receiptRunRef.current !== runId || rpcUrlRef.current !== targetRpcUrl) {
          return;
        }

        setReceipt({
          response: result,
          recipient: targetRecipient,
          rpcUrl: targetRpcUrl,
          phase: 'submitted',
          blockHeight: null,
          balanceState: 'idle',
          refreshedBalances: null,
        });
        clearFaucetCooldown(getBrowserStorage(), targetRpcUrl, targetRecipient);
        setCooldownEndMs(null);
        setCooldownScope(null);
        setCooldownAddress('');
        setCooldownRemainingSecs(0);
        markOnboardingStep('faucet');

        // Transition immediately to confirming while tracker polls every 1 s (or WS confirms).
        const trackPromise = trackTx(result.tx_id, 'faucet');
        setReceipt((prev) =>
          prev &&
          prev.response.tx_id === result.tx_id &&
          prev.rpcUrl === targetRpcUrl &&
          prev.phase === 'submitted'
            ? { ...prev, phase: 'confirming' }
            : prev
        );

        void trackPromise.then((outcome) => {
          if (receiptRunRef.current !== runId || rpcUrlRef.current !== targetRpcUrl) {
            return;
          }
          if (outcome.status === 'confirmed') {
            // Render confirmation immediately regardless of balance fetch speed or failure.
            if (!announcedReceiptTxIdsRef.current.has(result.tx_id)) {
              announcedReceiptTxIdsRef.current.add(result.tx_id);
            }
            setReceipt((prev) =>
              prev &&
              prev.response.tx_id === result.tx_id &&
              prev.rpcUrl === targetRpcUrl
                ? {
                    ...prev,
                    phase: 'confirmed',
                    blockHeight: outcome.blockHeight,
                    balanceState: 'updating',
                    refreshedBalances: null,
                  }
                : prev
            );

            // Independently read balances for matching recipient + endpoint.
            if (
              accountAddressRef.current &&
              targetRecipient === accountAddressRef.current &&
              rpcUrlRef.current === targetRpcUrl
            ) {
              void refreshBalances();
            }
            void rpcClient
              .getAddress(targetRecipient)
              .then((summary) => {
                if (
                  receiptRunRef.current !== runId ||
                  rpcUrlRef.current !== targetRpcUrl
                ) {
                  return;
                }
                setReceipt((prev) =>
                  prev &&
                  prev.response.tx_id === result.tx_id &&
                  prev.recipient === targetRecipient &&
                  prev.rpcUrl === targetRpcUrl
                    ? {
                        ...prev,
                        balanceState: 'ready',
                        refreshedBalances: summary.balances,
                      }
                    : prev
                );
              })
              .catch(() => {
                if (
                  receiptRunRef.current !== runId ||
                  rpcUrlRef.current !== targetRpcUrl
                ) {
                  return;
                }
                // Never show 0 as a newly confirmed total after a failed refresh.
                setReceipt((prev) =>
                  prev &&
                  prev.response.tx_id === result.tx_id &&
                  prev.recipient === targetRecipient &&
                  prev.rpcUrl === targetRpcUrl
                    ? {
                        ...prev,
                        balanceState: 'failed',
                        refreshedBalances: null,
                      }
                    : prev
                );
              });
            retryRpcProbe();
          } else {
            setReceipt((prev) =>
              prev &&
              prev.response.tx_id === result.tx_id &&
              prev.rpcUrl === targetRpcUrl
                ? { ...prev, phase: 'unknown' }
                : prev
            );
          }
        });
      } catch (err) {
        if (err instanceof ZekkoRpcError && err.status === 429) {
          const retrySecs =
            err.retryAfterSecs !== undefined && err.retryAfterSecs > 0
              ? err.retryAfterSecs
              : 60;
          const scope: RateLimitScope | undefined = err.scope;
          const entry = writeFaucetCooldown(
            getBrowserStorage(),
            rpcUrl,
            trimmedRecipient,
            retrySecs,
            scope
          );
          setCooldownEndMs(entry.expiresAtMs);
          setCooldownScope(entry.scope);
          setCooldownAddress(trimmedRecipient);
          setCooldownRemainingSecs(getCooldownRemainingSecs(entry));
          setSubmitError(null);
        } else if (err instanceof ZekkoRpcError && err.status === 400) {
          const detail = err.message.trim();
          setSubmitError(
            detail.length > 0
              ? `Invalid faucet request: ${detail}`
              : 'The testnet node rejected that address format. Verify the zk1... Bech32m checksum and try again.'
          );
        } else {
          setSubmitError(
            'Unable to reach the faucet endpoint right now. Confirm the selected RPC node is online and retry shortly.'
          );
        }
      } finally {
        setSubmitting(false);
      }
    },
    [
      addressIsValid,
      cooldownRemainingSecs,
      account,
      trimmedRecipient,
      claimFaucet,
      rpcClient,
      rpcUrl,
      markOnboardingStep,
      refreshBalances,
      retryRpcProbe,
      trackTx,
    ]
  );

  const formattedTreasury = chainInfo
    ? formatGroupedDecimal(
        formatAssetAmount(chainInfo.faucet_treasury_zek, 'ZKO', 2)
      )
    : null;

  const dispensedZko = receipt
    ? formatGroupedDecimal(formatAssetAmount(receipt.response.amounts.ZKO, 'ZKO', 4))
    : '1,000,000';
  const dispensedUsdc = receipt
    ? formatGroupedDecimal(
        formatAssetAmount(receipt.response.amounts.USDC, 'USDC', 2)
      )
    : '5,000';

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-14">
      <div className="mb-8 flex flex-col gap-4 border-b border-hairline pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-3 inline-flex items-center gap-2 rounded-xs border border-brand-primary/40 bg-brand-primary-subtle px-2.5 py-1 font-mono text-xs font-medium text-brand-primary">
            <Droplets className="h-3.5 w-3.5" aria-hidden="true" />
            <span>zekko-testnet-2 Coin Dispenser</span>
          </div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
            Testnet Faucet
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-secondary sm:text-base">
            Request free post-quantum testnet tokens signed by the network
            faucet using NIST FIPS 204 ML-DSA-65 hybrid custody. Tokens have no
            real-world value and are strictly for testing transfers, swaps, and
            proof verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/wallet"
            prefetch={false}
            className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3.5 py-2 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
          >
            <Wallet className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
            <span>Open Web Wallet</span>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <section
            aria-labelledby="faucet-request-heading"
            className="rounded-md border border-hairline bg-surface p-5 shadow-panel sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
              <h2
                id="faucet-request-heading"
                className="font-display text-lg font-semibold text-ink-primary"
              >
                Request Testnet Drip
              </h2>
              <span className="rounded-xs border border-hairline bg-void px-2.5 py-1 font-mono text-xs tabular-nums text-ink-secondary">
                1,000,000 ZKO + 5,000 USDC
              </span>
            </div>

            <form
              onSubmit={(ev) => void handleSubmit(ev)}
              className="mt-5 space-y-5"
              noValidate
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="faucet-recipient-address"
                    className="text-xs font-medium text-ink-secondary"
                  >
                    Recipient Address (BIP-350 Bech32m)
                  </label>

                  {account ? (
                    <button
                      type="button"
                      onClick={handleUseConnectedWallet}
                      className="inline-flex items-center gap-1.5 rounded-xs border border-brand-primary/40 bg-brand-primary-subtle px-2.5 py-1 font-mono text-xs font-medium text-brand-primary transition-colors duration-150 hover:bg-brand-primary hover:text-ink-on-brand"
                    >
                      <Wallet className="h-3 w-3" aria-hidden="true" />
                      <span>Use Connected Wallet</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={openWalletDrawer}
                      className="inline-flex items-center gap-1.5 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
                    >
                      <Wallet className="h-3 w-3 text-brand-primary" aria-hidden="true" />
                      <span>Connect / Create Wallet</span>
                    </button>
                  )}
                </div>

                <input
                  id="faucet-recipient-address"
                  type="text"
                  value={recipient}
                  onChange={(ev) => {
                    setRecipient(ev.target.value);
                    if (submitError) setSubmitError(null);
                  }}
                  placeholder="zk1..."
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={hasInput && !addressIsValid}
                  aria-describedby="faucet-address-status"
                  className="mt-2 w-full rounded-sm border border-hairline bg-void px-3.5 py-3 font-mono text-sm tabular-nums text-ink-primary placeholder:text-ink-muted"
                />

                <div
                  id="faucet-address-status"
                  className="mt-2 flex min-h-[1.25rem] items-center gap-1.5 font-mono text-xs"
                >
                  {!hasInput ? (
                    <span className="text-ink-secondary">
                      Paste a <code className="text-ink-primary">zk1...</code>{' '}
                      address or fill from your connected hybrid wallet.
                    </span>
                  ) : addressIsValid ? (
                    <>
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0 text-semantic-ok"
                        aria-hidden="true"
                      />
                      <span className="text-semantic-ok">
                        Valid Bech32m checksum ({shortenZkAddress(trimmedRecipient, 10, 8)})
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle
                        className="h-3.5 w-3.5 shrink-0 text-semantic-danger"
                        aria-hidden="true"
                      />
                      <span className="text-semantic-danger">
                        Invalid address. Expected a 32-byte Bech32m{' '}
                        <code className="text-semantic-danger">zk1...</code> string.
                      </span>
                    </>
                  )}
                </div>
              </div>

              {cooldownRemainingSecs > 0 && (
                <div
                  data-testid="faucet-cooldown"
                  role="status"
                  aria-live="polite"
                  className="rounded-md border border-brand-signal/50 bg-brand-signal-subtle p-4"
                >
                  <div className="flex items-start gap-3">
                    <Clock
                      className="mt-0.5 h-5 w-5 shrink-0 text-brand-signal"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-sm font-semibold text-ink-primary">
                        {cooldownScope === 'address'
                          ? 'This address already claimed'
                          : cooldownScope === 'ip'
                            ? 'Too many claims from your network (IP)'
                            : 'Cooldown Window Active'}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                        {cooldownScope === 'address' ? (
                          <>
                            This <strong className="font-medium text-ink-primary">address</strong>{' '}
                            has already received a faucet drip during the current cooldown window.
                            Wait for the timer below or switch to a different{' '}
                            <code className="text-ink-primary">zk1...</code> address.
                          </>
                        ) : cooldownScope === 'ip' ? (
                          <>
                            Too many claims have been made from your{' '}
                            <strong className="font-medium text-ink-primary">network (IP)</strong>{' '}
                            in the past hour. Wait for the countdown below before retrying.
                          </>
                        ) : (
                          <>
                            To keep testnet reserves available for everyone, this
                            address or IP has reached its current drip limit. You can
                            request again when the timer reaches zero.
                          </>
                        )}
                      </p>
                      <div className="mt-3 inline-flex items-center gap-2 rounded-xs border border-brand-signal/40 bg-void px-3 py-1.5 font-mono text-sm font-semibold tabular-nums text-brand-signal">
                        <span>Retry in</span>
                        <span>{formatCooldownTimer(cooldownRemainingSecs)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {submitError && (
                <div
                  role="alert"
                  className="flex flex-wrap items-start justify-between gap-2.5 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3.5 text-xs leading-relaxed text-semantic-danger"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{submitError}</span>
                  </div>
                  {submitError.toLowerCase().includes('read-only follower') && (
                    <button
                      type="button"
                      onClick={() => {
                        void setRpcUrl('https://testnet-rpc.zekko.network').then(() => {
                          setSubmitError(null);
                        });
                      }}
                      className="shrink-0 rounded-xs border border-semantic-danger/50 bg-surface px-2.5 py-1 font-mono text-xs font-medium text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary"
                    >
                      Switch to Leader RPC
                    </button>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={
                  submitting || !addressIsValid || cooldownRemainingSecs > 0
                }
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-5 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Droplets className="h-4 w-4" aria-hidden="true" />
                <span>
                  {submitting
                    ? 'Submitting Dual-Signed Drip...'
                    : cooldownRemainingSecs > 0
                      ? `Available in ${formatCooldownTimer(cooldownRemainingSecs)}`
                      : 'Request 1,000,000 ZKO + 5,000 USDC'}
                </span>
              </button>
            </form>
          </section>

          {receipt && (
            <section
              aria-live="polite"
              aria-label="Faucet confirmation"
              className={`rounded-md border p-5 sm:p-6 ${
                receipt.phase === 'confirmed'
                  ? 'border-semantic-ok/50 bg-semantic-ok-subtle'
                  : 'border-brand-signal/50 bg-brand-signal-subtle'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {receipt.phase === 'confirmed' ? (
                    <CheckCircle2
                      className="h-5 w-5 shrink-0 text-semantic-ok"
                      aria-hidden="true"
                    />
                  ) : receipt.phase === 'unknown' ? (
                    <AlertCircle
                      className="h-5 w-5 shrink-0 text-brand-signal"
                      aria-hidden="true"
                    />
                  ) : (
                    <Loader2
                      className="h-5 w-5 shrink-0 animate-spin text-brand-signal motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  )}
                  <h2 className="font-display text-lg font-semibold text-ink-primary">
                    {receipt.phase === 'confirmed'
                      ? receipt.blockHeight !== null
                        ? `Testnet transaction confirmed in block #${receipt.blockHeight}`
                        : 'Testnet transaction confirmed'
                      : receipt.phase === 'unknown'
                        ? 'Drip Submitted — Status Unknown'
                        : 'Confirming Testnet Drip'}
                  </h2>
                </div>
                <span
                  data-testid="faucet-status"
                  className={`rounded-xs border bg-void px-2.5 py-0.5 font-mono text-xs font-medium ${
                    receipt.phase === 'confirmed'
                      ? 'border-semantic-ok/40 text-semantic-ok'
                      : 'border-brand-signal/40 text-brand-signal'
                  }`}
                >
                  {receipt.phase === 'submitted'
                    ? 'Submitted'
                    : receipt.phase === 'confirming'
                      ? 'Confirming…'
                      : receipt.phase === 'confirmed'
                        ? receipt.blockHeight !== null
                          ? `Confirmed in block #${receipt.blockHeight}`
                          : 'Confirmed'
                        : 'Confirmation timed out'}
                </span>
              </div>

              <ol
                aria-label="Faucet transaction progress"
                className="mt-4 grid grid-cols-3 gap-2 text-xs font-mono"
              >
                <li className="rounded-xs border border-semantic-ok/40 bg-void px-2.5 py-1.5 text-semantic-ok">
                  1. Submitted
                </li>
                <li
                  className={`rounded-xs border bg-void px-2.5 py-1.5 ${
                    receipt.phase === 'submitted'
                      ? 'border-hairline text-ink-muted'
                      : receipt.phase === 'confirming'
                        ? 'border-brand-signal/50 text-brand-signal'
                        : receipt.phase === 'confirmed'
                          ? 'border-semantic-ok/40 text-semantic-ok'
                          : 'border-brand-signal/50 text-brand-signal'
                  }`}
                >
                  2. Confirming…
                </li>
                <li
                  className={`rounded-xs border bg-void px-2.5 py-1.5 ${
                    receipt.phase === 'confirmed'
                      ? 'border-semantic-ok/40 text-semantic-ok'
                      : receipt.phase === 'unknown'
                        ? 'border-brand-signal/50 text-brand-signal'
                        : 'border-hairline text-ink-muted'
                  }`}
                >
                  {receipt.phase === 'confirmed'
                    ? receipt.blockHeight !== null
                      ? `3. Block #${receipt.blockHeight}`
                      : '3. Confirmed'
                    : receipt.phase === 'unknown'
                      ? '3. Unverified'
                      : '3. Confirmed'}
                </li>
              </ol>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-sm border border-hairline bg-void p-3.5">
                  <div className="font-mono text-xs text-ink-secondary">
                    Receipt ZKO
                  </div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-ink-primary">
                    {dispensedZko} ZKO
                  </div>
                </div>
                <div className="rounded-sm border border-hairline bg-void p-3.5">
                  <div className="font-mono text-xs text-ink-secondary">
                    Receipt USDC
                  </div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-ink-primary">
                    {dispensedUsdc} USDC
                  </div>
                </div>
              </div>

              {receipt.phase === 'confirmed' && (
                <div
                  data-testid="faucet-balance-read"
                  className="mt-3 rounded-sm border border-hairline bg-void px-3.5 py-2.5 text-xs"
                >
                  {receipt.balanceState === 'ready' && receipt.refreshedBalances ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-ink-primary">
                      <span className="text-ink-secondary">Current wallet total</span>
                      <span>
                        {formatGroupedDecimal(
                          formatAssetAmount(receipt.refreshedBalances.ZKO, 'ZKO', 4)
                        )}{' '}
                        ZKO ·{' '}
                        {formatGroupedDecimal(
                          formatAssetAmount(receipt.refreshedBalances.USDC, 'USDC', 2)
                        )}{' '}
                        USDC
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 font-mono text-ink-secondary">
                      <span>Balances updating</span>
                      <span className="text-ink-muted">—</span>
                    </div>
                  )}
                </div>
              )}

              <dl className="mt-4 space-y-2.5 rounded-sm border border-hairline bg-void p-3.5 text-xs">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <dt className="text-ink-secondary">Recipient</dt>
                  <dd className="break-all font-mono tabular-nums text-ink-primary">
                    {shortenZkAddress(receipt.recipient, 14, 10)}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <dt className="text-ink-secondary">Transaction ID</dt>
                  <dd className="flex items-center gap-2 font-mono tabular-nums text-ink-primary">
                    <span className="break-all">
                      {receipt.response.tx_id.slice(0, 14)}...
                      {receipt.response.tx_id.slice(-10)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyTxId()}
                      aria-label="Copy faucet transaction ID"
                      className="inline-flex shrink-0 items-center gap-1 rounded-xs border border-hairline bg-raised px-2 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                    >
                      {copiedTxId ? (
                        <Check
                          className="h-3 w-3 text-semantic-ok"
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{copiedTxId ? 'Copied' : 'Copy'}</span>
                    </button>
                  </dd>
                </div>
                {receipt.blockHeight !== null ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-secondary">Confirmed Block</dt>
                    <dd className="font-mono tabular-nums text-ink-primary">
                      #{receipt.blockHeight.toLocaleString()}
                    </dd>
                  </div>
                ) : receipt.response.height_hint !== undefined ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-secondary">Target Height</dt>
                    <dd className="font-mono tabular-nums text-ink-primary">
                      #{receipt.response.height_hint.toLocaleString()}
                    </dd>
                  </div>
                ) : null}
              </dl>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Link
                  href={`/explorer/address/${encodeURIComponent(receipt.recipient)}`}
                  prefetch={false}
                  className="inline-flex items-center gap-1.5 rounded-sm bg-brand-primary px-4 py-2 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
                >
                  <span>View in Explorer</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <Link
                  href={`/explorer/tx/${encodeURIComponent(receipt.response.tx_id)}`}
                  prefetch={false}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-void px-4 py-2 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
                >
                  <span>View Proof</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <Link
                  href="/wallet"
                  prefetch={false}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-void px-4 py-2 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
                >
                  <span>Send Transfer</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <Link
                  href="/swap"
                  prefetch={false}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-void px-4 py-2 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-brand-primary/60"
                >
                  <span>Swap on AMM</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </section>
          )}
        </div>

        <aside className="space-y-6 lg:col-span-5">
          <section
            aria-labelledby="faucet-treasury-heading"
            className="rounded-md border border-hairline bg-surface p-5 sm:p-6"
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                id="faucet-treasury-heading"
                className="font-display text-base font-semibold text-ink-primary"
              >
                Live Faucet Treasury
              </h2>
              <button
                type="button"
                onClick={() => retryRpcProbe()}
                disabled={infoLoading}
                className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-raised px-2.5 py-1 font-mono text-xs text-ink-secondary hover:text-ink-primary disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${infoLoading ? 'animate-spin motion-reduce:animate-none' : ''}`}
                  aria-hidden="true"
                />
                <span>{infoUnavailable ? 'Retry' : 'Refresh'}</span>
              </button>
            </div>

            {infoUnavailable && !chainInfo ? (
              <p className="mt-4 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle p-3 text-xs leading-relaxed text-ink-secondary">
                RPC unavailable — unable to reach the active testnet RPC node to read live treasury reserves.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                {(infoStale || (infoUnavailable && chainInfo)) && (
                  <p className="rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-3 py-2 font-mono text-xs text-brand-signal">
                    {infoStale
                      ? `Stale · last checked ${lastCheckedLabel}`
                      : `RPC unavailable · last-known from ${lastCheckedLabel}`}
                  </p>
                )}
                <div className="rounded-sm border border-hairline bg-void p-4">
                  <div className="font-mono text-xs text-ink-secondary">
                    Available ZKO Reserve
                  </div>
                  <div className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-ink-primary sm:text-2xl">
                    {formattedTreasury ? `${formattedTreasury} ZKO` : '—'}
                  </div>
                </div>

                <dl className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between border-b border-hairline pb-2">
                    <dt className="text-ink-secondary">Chain ID</dt>
                    <dd className="font-mono tabular-nums text-ink-primary">
                      {chainInfo?.chain_id ?? 'zekko-testnet-2'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-hairline pb-2">
                    <dt className="text-ink-secondary">Current Height</dt>
                    <dd className="font-mono tabular-nums text-ink-primary">
                      {chainInfo ? `#${chainInfo.height.toLocaleString()}` : '—'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-hairline pb-2">
                    <dt className="text-ink-secondary">PQ Verified Txs</dt>
                    <dd className="font-mono tabular-nums text-ink-primary">
                      {chainInfo
                        ? chainInfo.pq_verified_txs.toLocaleString()
                        : '—'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-ink-secondary">Active RPC</dt>
                    <dd className="max-w-[210px] truncate font-mono text-ink-secondary">
                      {rpcUrl}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </section>

          <section
            aria-labelledby="faucet-policy-heading"
            className="rounded-md border border-hairline bg-surface p-5 sm:p-6"
          >
            <h2
              id="faucet-policy-heading"
              className="font-display text-base font-semibold text-ink-primary"
            >
              Dispenser Rules
            </h2>
            <ul className="mt-3.5 space-y-3 text-xs leading-relaxed text-ink-secondary">
              <li className="flex items-start gap-2.5">
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
                  aria-hidden="true"
                />
                <span>
                  Every drip is sealed with a{' '}
                  <strong className="font-medium text-ink-primary">
                    ZEKKO_ENV_V1
                  </strong>{' '}
                  hybrid envelope and immediately verifiable in browser WASM on
                  the block explorer.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Droplets
                  className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
                  aria-hidden="true"
                />
                <span>
                  Fixed allocation of{' '}
                  <span className="font-mono tabular-nums text-ink-primary">
                    1,000,000 ZKO
                  </span>{' '}
                  (for fees, transfers, and pools) plus{' '}
                  <span className="font-mono tabular-nums text-ink-primary">
                    5,000 USDC
                  </span>{' '}
                  for AMM swaps.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Clock
                  className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
                  aria-hidden="true"
                />
                <span>
                  Rate-limited per address and IP. If HTTP 429 is returned, an
                  exact live countdown displays when your next claim opens.
                </span>
              </li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
