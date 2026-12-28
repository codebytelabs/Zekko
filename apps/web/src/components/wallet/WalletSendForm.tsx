// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Send,
} from 'lucide-react';
import {
  ZEKKO_MIN_TX_FEE_ZEK,
  formatAssetAmount,
  isValidZkAddress,
  parseAssetAmount,
  shortenZkAddress,
  useZekko,
  type SubmitTxResponse,
  type TestnetAsset,
} from '@zekko/provider';
import { useAppShell } from '@/components/layout/AppProviders';
import {
  TESTNET_ASSET_OPTIONS,
  baseUnitsToInputString,
  formatGroupedDecimal,
  safeParseBigInt,
} from './walletHelpers';

type TransferPhase = 'submitted' | 'confirming' | 'confirmed' | 'unknown';

interface TransferReceipt {
  readonly response: SubmitTxResponse;
  readonly to: string;
  readonly asset: TestnetAsset;
  readonly amountDisplay: string;
  readonly totalElapsedMs: number;
  readonly phase: TransferPhase;
  readonly blockHeight: number | null;
}

interface WalletSendFormProps {
  onTransferSubmitted: () => void;
}

export function WalletSendForm({
  onTransferSubmitted,
}: WalletSendFormProps): React.ReactElement {
  const {
    account,
    mode,
    balances,
    isLoading,
    setRpcUrl,
    signAndSendTransfer,
    trackTx,
  } = useZekko();
  const { markOnboardingStep } = useAppShell();

  const [recipient, setRecipient] = useState<string>('');
  const [asset, setAsset] = useState<TestnetAsset>('ZKO');
  const [amountInput, setAmountInput] = useState<string>('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<TransferReceipt | null>(null);
  const [copiedTxId, setCopiedTxId] = useState<boolean>(false);
  const receiptRunRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      receiptRunRef.current += 1;
    };
  }, []);

  const zkoBalance = safeParseBigInt(balances.ZKO);
  const activeAssetBalance = safeParseBigInt(balances[asset]);
  const feeDisplay = formatAssetAmount(ZEKKO_MIN_TX_FEE_ZEK, 'ZKO', 6);

  const trimmedRecipient = recipient.trim();
  const recipientValid =
    trimmedRecipient.length > 0 && isValidZkAddress(trimmedRecipient);

  const handleSetMax = useCallback((): void => {
    setSubmitError(null);
    if (asset === 'ZKO') {
      const spendable =
        zkoBalance > ZEKKO_MIN_TX_FEE_ZEK
          ? zkoBalance - ZEKKO_MIN_TX_FEE_ZEK
          : 0n;
      setAmountInput(baseUnitsToInputString(spendable, 'ZKO'));
    } else {
      setAmountInput(baseUnitsToInputString(activeAssetBalance, asset));
    }
  }, [asset, zkoBalance, activeAssetBalance]);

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
      if (!account) return;
      setSubmitError(null);
      setReceipt(null);

      if (!recipientValid) {
        setSubmitError('Enter a valid BIP-350 Bech32m zk1... recipient address.');
        return;
      }

      let parsedUnits: bigint;
      try {
        parsedUnits = parseAssetAmount(amountInput, asset);
      } catch (err) {
        setSubmitError(
          err instanceof Error ? err.message : 'Enter a valid decimal transfer amount.'
        );
        return;
      }

      if (parsedUnits <= 0n) {
        setSubmitError('Transfer amount must be greater than zero.');
        return;
      }

      if (zkoBalance < ZEKKO_MIN_TX_FEE_ZEK) {
        setSubmitError(
          `Insufficient ZKO to cover the ${feeDisplay} ZKO network fee.`
        );
        return;
      }

      if (asset === 'ZKO') {
        if (parsedUnits + ZEKKO_MIN_TX_FEE_ZEK > zkoBalance) {
          setSubmitError(
            `Amount plus ${feeDisplay} ZKO fee exceeds your available ZKO balance.`
          );
          return;
        }
      } else if (parsedUnits > activeAssetBalance) {
        setSubmitError(`Amount exceeds your available ${asset} balance.`);
        return;
      }

      const runId = ++receiptRunRef.current;
      try {
        const start = performance.now();
        const response = await signAndSendTransfer({
          to: trimmedRecipient,
          asset,
          amount: parsedUnits,
          feeZek: ZEKKO_MIN_TX_FEE_ZEK,
        });
        const totalElapsedMs = Math.max(0, Math.round(performance.now() - start));

        setReceipt({
          response,
          to: trimmedRecipient,
          asset,
          amountDisplay: formatGroupedDecimal(
            formatAssetAmount(parsedUnits, asset)
          ),
          totalElapsedMs,
          phase: 'confirming',
          blockHeight: null,
        });
        setAmountInput('');
        markOnboardingStep('transfer');
        onTransferSubmitted();

        void trackTx(response.tx_id, 'transfer').then((outcome) => {
          if (receiptRunRef.current !== runId) return;
          if (outcome.status === 'confirmed') {
            setReceipt((prev) =>
              prev && prev.response.tx_id === response.tx_id
                ? { ...prev, phase: 'confirmed', blockHeight: outcome.blockHeight }
                : prev
            );
            onTransferSubmitted();
          } else {
            setReceipt((prev) =>
              prev && prev.response.tx_id === response.tx_id
                ? { ...prev, phase: 'unknown' }
                : prev
            );
          }
        });
      } catch (err) {
        setSubmitError(
          err instanceof Error ? err.message : 'Failed to sign and submit transfer.'
        );
      }
    },
    [
      account,
      recipientValid,
      amountInput,
      asset,
      zkoBalance,
      activeAssetBalance,
      feeDisplay,
      trimmedRecipient,
      signAndSendTransfer,
      trackTx,
      markOnboardingStep,
      onTransferSubmitted,
    ]
  );

  const activeAssetMeta = TESTNET_ASSET_OPTIONS.find((item) => item.symbol === asset);
  const activeBalanceDisplay = formatGroupedDecimal(
    formatAssetAmount(
      activeAssetBalance,
      asset,
      activeAssetMeta?.maxDisplayDecimals ?? 6
    )
  );

  return (
    <section
      aria-labelledby="wallet-send-heading"
      className="rounded-md border border-hairline bg-surface p-5 shadow-panel sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-4">
        <h2
          id="wallet-send-heading"
          className="font-display text-lg font-semibold text-ink-primary"
        >
          Send Post-Quantum Transfer
        </h2>
        <span className="rounded-xs border border-hairline bg-void px-2.5 py-1 font-mono text-xs text-ink-secondary">
          {mode === 'metamask-snap'
            ? 'MetaMask Snap ML-DSA-65'
            : mode === 'extension'
              ? 'Extension PQ Sign'
              : 'Local WASM Dual Sign'}
        </span>
      </div>

      <form
        onSubmit={(ev) => void handleSubmit(ev)}
        className="mt-5 space-y-4"
        noValidate
      >
        <div>
          <label
            htmlFor="wallet-send-recipient"
            className="block text-xs font-medium text-ink-secondary"
          >
            Recipient Address (zk1...)
          </label>
          <input
            id="wallet-send-recipient"
            type="text"
            value={recipient}
            onChange={(ev) => {
              setRecipient(ev.target.value);
              if (submitError) setSubmitError(null);
            }}
            placeholder="zk1..."
            autoComplete="off"
            spellCheck={false}
            aria-invalid={trimmedRecipient.length > 0 && !recipientValid}
            className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 font-mono text-sm tabular-nums text-ink-primary placeholder:text-ink-muted"
          />
          {trimmedRecipient.length > 0 && (
            <p
              className={`mt-1.5 flex items-center gap-1.5 font-mono text-xs ${
                recipientValid ? 'text-semantic-ok' : 'text-semantic-danger'
              }`}
            >
              {recipientValid ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Valid Bech32m checksum ({shortenZkAddress(trimmedRecipient, 10, 8)})
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Invalid zk1... address checksum</span>
                </>
              )}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <label
              htmlFor="wallet-send-asset"
              className="block text-xs font-medium text-ink-secondary"
            >
              Asset
            </label>
            <select
              id="wallet-send-asset"
              value={asset}
              onChange={(ev) => {
                setAsset(ev.target.value as TestnetAsset);
                setSubmitError(null);
              }}
              className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3 py-2.5 font-mono text-sm text-ink-primary"
            >
              {TESTNET_ASSET_OPTIONS.map((opt) => (
                <option key={opt.symbol} value={opt.symbol}>
                  {opt.symbol}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-8">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="wallet-send-amount"
                className="text-xs font-medium text-ink-secondary"
              >
                Amount
              </label>
              <button
                type="button"
                onClick={handleSetMax}
                className="font-mono text-xs text-brand-primary hover:underline"
              >
                Max ({activeBalanceDisplay} {asset})
              </button>
            </div>
            <input
              id="wallet-send-amount"
              type="text"
              inputMode="decimal"
              value={amountInput}
              onChange={(ev) => {
                setAmountInput(ev.target.value);
                if (submitError) setSubmitError(null);
              }}
              placeholder="0.00"
              autoComplete="off"
              className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 font-mono text-sm tabular-nums text-ink-primary placeholder:text-ink-muted"
            />
          </div>
        </div>

        <dl className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-hairline bg-void px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <dt className="text-ink-secondary">Network Fee</dt>
            <dd className="font-mono font-medium tabular-nums text-ink-primary">
              {feeDisplay} ZKO
            </dd>
          </div>
          <div className="flex items-center gap-2">
            <dt className="text-ink-secondary">Domain</dt>
            <dd className="font-mono text-ink-secondary">zekko-testnet-2:tx:v1</dd>
          </div>
        </dl>

        {submitError && (
          <div
            role="alert"
            className="flex flex-wrap items-start justify-between gap-2.5 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3.5 text-xs leading-relaxed text-semantic-danger"
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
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
          disabled={isLoading || !recipientValid || !amountInput.trim()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-5 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          <span>
            {isLoading
              ? mode === 'metamask-snap'
                ? 'Awaiting Snap Approval...'
                : mode === 'extension'
                  ? 'Awaiting Extension Approval...'
                  : 'Signing in WASM & Submitting...'
              : `Sign & Send ${asset}`}
          </span>
        </button>
      </form>

      {receipt && (
        <div
          role="status"
          aria-live="polite"
          className={`mt-5 rounded-md border p-4 ${
            receipt.phase === 'confirmed'
              ? 'border-semantic-ok/50 bg-semantic-ok-subtle'
              : 'border-brand-signal/50 bg-brand-signal-subtle'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {receipt.phase === 'confirmed' ? (
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-semantic-ok"
                  aria-hidden="true"
                />
              ) : receipt.phase === 'unknown' ? (
                <AlertCircle
                  className="h-4 w-4 shrink-0 text-brand-signal"
                  aria-hidden="true"
                />
              ) : (
                <Loader2
                  className="h-4 w-4 shrink-0 animate-spin text-brand-signal motion-reduce:animate-none"
                  aria-hidden="true"
                />
              )}
              <span className="font-display text-sm font-semibold text-ink-primary">
                {receipt.phase === 'confirmed'
                  ? `Transfer Confirmed (${receipt.amountDisplay} ${receipt.asset})`
                  : receipt.phase === 'unknown'
                    ? `Transfer Submitted — Status Unknown (${receipt.amountDisplay} ${receipt.asset})`
                    : `Confirming Transfer… (${receipt.amountDisplay} ${receipt.asset})`}
              </span>
            </div>
            <span
              className={`rounded-xs border bg-void px-2 py-0.5 font-mono text-xs tabular-nums ${
                receipt.phase === 'confirmed'
                  ? 'border-semantic-ok/40 text-semantic-ok'
                  : 'border-brand-signal/40 text-brand-signal'
              }`}
            >
              {receipt.phase === 'confirmed'
                ? receipt.blockHeight !== null
                  ? `Block #${receipt.blockHeight}`
                  : 'Confirmed'
                : receipt.phase === 'unknown'
                  ? 'Timed out'
                  : `${receipt.totalElapsedMs} ms sign + submit`}
            </span>
          </div>

          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <dt className="text-ink-secondary">Recipient</dt>
              <dd className="font-mono tabular-nums text-ink-primary">
                {shortenZkAddress(receipt.to, 12, 8)}
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <dt className="text-ink-secondary">Transaction ID</dt>
              <dd className="flex items-center gap-2 font-mono tabular-nums text-ink-primary">
                <span>
                  {receipt.response.tx_id.slice(0, 12)}...
                  {receipt.response.tx_id.slice(-8)}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyTxId()}
                  aria-label="Copy transfer transaction ID"
                  className="inline-flex items-center gap-1 rounded-xs border border-hairline bg-void px-2 py-0.5 font-mono text-xs text-ink-secondary hover:text-ink-primary"
                >
                  {copiedTxId ? (
                    <Check className="h-3 w-3 text-semantic-ok" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>{copiedTxId ? 'Copied' : 'Copy'}</span>
                </button>
              </dd>
            </div>
          </dl>

          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <Link
              href={`/explorer/tx/${encodeURIComponent(receipt.response.tx_id)}`}
              prefetch={false}
              className="inline-flex items-center gap-1.5 rounded-sm bg-brand-primary px-3 py-1.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
            >
              <span>Verify Proof in Explorer</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}
