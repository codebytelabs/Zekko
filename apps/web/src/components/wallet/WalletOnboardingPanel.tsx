// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  KeyRound,
  Lock,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  TESTNET_ONLY_WALLET_WARNING,
  shortenZkAddress,
  useZekko,
} from '@zekko/provider';
import { useAppShell } from '@/components/layout/AppProviders';
import {
  WalletSetupFlow,
  type RestoreMethod,
  type SetupFlowMode,
} from './WalletSetupFlow';

type ConnectorTab = 'web-vault' | 'extension';

const EXTENSION_RELEASE_URL =
  'https://github.com/codebytelabs/Zekko/releases/tag/v1.0.0-wallet-extension';

export interface WalletOnboardingPanelProps {
  onSetupReadyChange?: (holdingReadyStep: boolean) => void;
}

export function WalletOnboardingPanel({
  onSetupReadyChange,
}: WalletOnboardingPanelProps): React.ReactElement {
  const {
    hasExtension,
    hasWebVault,
    isLocked,
    isLoading,
    error,
    clearError,
    connectExtension,
    unlockWebWallet,
    disconnect,
    webVault,
  } = useZekko();
  const { markOnboardingStep, resetOnboarding } = useAppShell();

  const [tab, setTab] = useState<ConnectorTab>('web-vault');
  const [passphrase, setPassphrase] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);
  const [showRestoreExisting, setShowRestoreExisting] = useState<boolean>(false);
  const [restoreInitialMode, setRestoreInitialMode] = useState<SetupFlowMode>('restore');
  const [restoreInitialMethod, setRestoreInitialMethod] =
    useState<RestoreMethod>('mnemonic');

  const storedAccount = hasWebVault ? webVault.getStoredAccount() : null;
  const activeError = localError ?? error;

  const handleUnlock = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setLocalError(null);
      clearError();
      if (!passphrase) {
        setLocalError('Enter your wallet password to unlock.');
        return;
      }
      try {
        await unlockWebWallet(passphrase);
        setPassphrase('');
        markOnboardingStep('wallet');
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to unlock wallet.'
        );
      }
    },
    [passphrase, unlockWebWallet, clearError, markOnboardingStep]
  );

  const handleSetupComplete = useCallback((): void => {
    setShowRestoreExisting(false);
    setPassphrase('');
    setLocalError(null);
    markOnboardingStep('wallet');
  }, [markOnboardingStep]);

  const handleConnectExtension = useCallback(async (): Promise<void> => {
    setLocalError(null);
    clearError();
    try {
      await connectExtension();
      markOnboardingStep('wallet');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to connect Chrome Extension.'
      );
    }
  }, [connectExtension, clearError, markOnboardingStep]);

  const handleResetVault = useCallback((): void => {
    webVault.clearVault();
    disconnect();
    resetOnboarding();
    setConfirmReset(false);
    setShowRestoreExisting(false);
    setPassphrase('');
    setLocalError(null);
  }, [webVault, disconnect, resetOnboarding]);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section
        aria-label="Wallet onboarding"
        className="rounded-md border border-hairline bg-surface p-5 shadow-panel sm:p-6 lg:col-span-7"
      >
        <div
          role="tablist"
          aria-label="Choose wallet method"
          className="grid grid-cols-2 gap-1.5 rounded-sm border border-hairline bg-void p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'web-vault'}
            onClick={() => {
              setTab('web-vault');
              setLocalError(null);
            }}
            className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
              tab === 'web-vault'
                ? 'bg-raised text-ink-primary'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Zekko Wallet (this browser)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'extension'}
            onClick={() => {
              setTab('extension');
              setLocalError(null);
            }}
            className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
              tab === 'extension'
                ? 'bg-raised text-ink-primary'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Chrome Extension (window.zekko)
          </button>
        </div>

        <div
          role="note"
          className="mt-4 flex items-start gap-2.5 rounded-sm border border-brand-signal/50 bg-brand-signal-subtle p-3 text-xs leading-relaxed text-ink-primary"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal" aria-hidden="true" />
          <span>{TESTNET_ONLY_WALLET_WARNING}</span>
        </div>

        {tab === 'web-vault' ? (
          hasWebVault && isLocked && storedAccount && !showRestoreExisting ? (
            <div className="mt-5 space-y-5">
              {activeError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3.5 text-xs leading-relaxed text-semantic-danger"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{activeError}</span>
                </div>
              )}

              <div className="rounded-md border border-hairline bg-void p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs text-ink-secondary">
                    <Lock className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
                    <span>Wallet Locked</span>
                  </span>
                  <span className="rounded-xs border border-hairline bg-raised px-2 py-0.5 font-mono text-xs text-ink-secondary">
                    This browser
                  </span>
                </div>
                {storedAccount.label && (
                  <p className="mt-2 text-sm font-semibold text-ink-primary">
                    {storedAccount.label}
                  </p>
                )}
                <p className="mt-1 break-all font-mono text-sm font-medium tabular-nums text-ink-primary">
                  {shortenZkAddress(storedAccount.address, 14, 10)}
                </p>
              </div>

              <form onSubmit={(ev) => void handleUnlock(ev)} className="space-y-4">
                <div>
                  <label
                    htmlFor="wallet-unlock-passphrase"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Wallet Password
                  </label>
                  <input
                    id="wallet-unlock-passphrase"
                    type="password"
                    value={passphrase}
                    onChange={(ev) => setPassphrase(ev.target.value)}
                    placeholder="Enter your wallet password"
                    autoComplete="current-password"
                    className="mt-1.5 w-full rounded-sm border border-hairline bg-void px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  <span>{isLoading ? 'Unlocking Wallet...' : 'Unlock Wallet'}</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShowRestoreExisting(true);
                      setRestoreInitialMode('restore');
                      setRestoreInitialMethod('backup-json');
                      setLocalError(null);
                    }}
                    className="font-mono text-xs text-ink-secondary underline hover:text-ink-primary"
                  >
                    Restore from encrypted backup
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowRestoreExisting(true);
                      setRestoreInitialMode('restore');
                      setRestoreInitialMethod('mnemonic');
                      setLocalError(null);
                    }}
                    className="font-mono text-xs text-ink-secondary underline hover:text-ink-primary"
                  >
                    Restore with 24 words
                  </button>
                </div>
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="font-mono text-xs text-ink-secondary underline hover:text-semantic-danger"
                  >
                    Remove wallet from this browser
                  </button>
                ) : (
                  <div className="w-full rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle p-3.5 text-xs">
                    <p className="text-ink-primary">
                      This removes the encrypted wallet from this browser permanently.
                      Make sure you have your 24 recovery words saved first — without
                      them, any funds in this wallet are gone.
                    </p>
                    <div className="mt-2.5 flex gap-2">
                      <button
                        type="button"
                        onClick={handleResetVault}
                        className="rounded-xs bg-semantic-danger px-3 py-1.5 font-mono text-xs font-semibold text-white"
                      >
                        Remove Wallet
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="rounded-xs border border-hairline bg-raised px-3 py-1.5 font-mono text-xs text-ink-primary"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-5">
              <WalletSetupFlow
                idPrefix="wallet"
                initialMode={showRestoreExisting ? restoreInitialMode : 'create'}
                initialRestoreMethod={showRestoreExisting ? restoreInitialMethod : 'mnemonic'}
                onComplete={handleSetupComplete}
                {...(onSetupReadyChange ? { onCreatingChange: onSetupReadyChange } : {})}
                {...(showRestoreExisting && hasWebVault && isLocked
                  ? {
                      onBackToUnlock: () => {
                        setShowRestoreExisting(false);
                        setLocalError(null);
                      },
                    }
                  : {})}
              />
            </div>
          )
        ) : (
          <div className="mt-5 space-y-5">
            {activeError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-sm border border-semantic-danger/50 bg-semantic-danger-subtle p-3.5 text-xs leading-relaxed text-semantic-danger"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{activeError}</span>
              </div>
            )}

            <div className="rounded-md border border-hairline bg-void p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-ink-primary">
                  window.zekko Provider
                </span>
                <span
                  className={`rounded-xs border px-2 py-0.5 font-mono text-xs ${
                    hasExtension
                      ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                      : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                  }`}
                >
                  {hasExtension ? 'Detected' : 'Not Detected'}
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                {hasExtension
                  ? 'Zekko Chrome Extension is active in this browser. Click below to approve sharing your public zk1... address and signing requests.'
                  : 'No injected window.zekko extension was detected in this tab. Use Zekko Wallet (this browser) for instant zero-install testnet access, or load the developer preview extension below.'}
              </p>
            </div>

            {!hasExtension && (
              <div className="space-y-4 rounded-md border border-brand-primary/35 bg-void p-4">
                <a
                  href={EXTENSION_RELEASE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Download Chrome Extension (Developer Preview)</span>
                </a>
                <div className="space-y-2 text-xs leading-relaxed text-ink-secondary">
                  <p className="font-mono font-semibold text-ink-primary">
                    Install unpacked in Chrome / Brave / Arc / Edge:
                  </p>
                  <ol className="list-inside list-decimal space-y-1.5 pl-1">
                    <li>
                      Download and unzip{' '}
                      <code className="font-mono text-ink-primary">
                        zekko-wallet-extension-v1.0.0.zip
                      </code>{' '}
                      (verify <code className="font-mono text-ink-primary">SHA256SUMS.txt</code>).
                    </li>
                    <li>
                      Open <code className="font-mono text-ink-primary">chrome://extensions</code>{' '}
                      and toggle <strong className="text-ink-primary">Developer mode</strong> ON.
                    </li>
                    <li>
                      Click <strong className="text-ink-primary">Load unpacked</strong>, select the
                      unzipped folder, then refresh <code className="font-mono text-ink-primary">/wallet</code>.
                    </li>
                  </ol>
                  <p className="pt-1 text-ink-secondary">
                    Until an independent audit completes,{' '}
                    <strong className="text-ink-primary">
                      Zekko Wallet (this browser)
                    </strong>{' '}
                    works with zero install.
                  </p>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={isLoading || !hasExtension}
              onClick={() => void handleConnectExtension()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-brand-primary px-4 py-3 font-mono text-sm font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              <span>
                {isLoading ? 'Awaiting Extension Approval...' : 'Connect Chrome Extension'}
              </span>
            </button>
          </div>
        )}
      </section>

      <aside className="space-y-6 lg:col-span-5">
        <section className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
          <h2 className="font-display text-base font-semibold text-ink-primary">
            How Your Keys Are Protected
          </h2>
          <ul className="mt-4 space-y-3 text-xs leading-relaxed text-ink-secondary">
            <li className="flex items-start gap-2.5">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-semantic-ok"
                aria-hidden="true"
              />
              <span>
                Your <strong className="font-medium text-ink-primary">24 recovery words</strong>{' '}
                are your real backup. Write them down offline — anyone with those
                words can restore your account on any device.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Lock
                className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
                aria-hidden="true"
              />
              <span>
                Your <strong className="font-medium text-ink-primary">wallet password</strong>{' '}
                encrypts this wallet only in this browser (AES-256-GCM with PBKDF2,
                600,000 iterations).
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
                aria-hidden="true"
              />
              <span>
                Signing happens locally in WebAssembly using post-quantum hybrid
                signatures. Recovery words and private keys are never sent over the
                network.
              </span>
            </li>
          </ul>
        </section>

        <section className="rounded-md border border-hairline bg-surface p-5 sm:p-6">
          <h2 className="font-display text-base font-semibold text-ink-primary">
            What You Need to Know
          </h2>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-ink-secondary">
            <li>
              Zekko uses one standard account type by default. Other options are
              available under <strong className="text-ink-primary">Advanced</strong>.
            </li>
            <li>
              Zekko is not an Ethereum chain and does not connect to MetaMask.
            </li>
            <li>
              This is a public testnet. Test balances have no real-world value.
            </li>
          </ul>
        </section>
      </aside>
    </div>
  );
}
