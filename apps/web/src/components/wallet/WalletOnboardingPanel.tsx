// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  ShieldCheck,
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
import { MetaMaskSnapPanel } from './MetaMaskSnapPanel';
import { NativeZekkoWalletsPanel } from './NativeZekkoWalletsPanel';

export type OnboardingConnectorTab = 'web-vault' | 'metamask-snap' | 'native';

export interface WalletOnboardingPanelProps {
  onSetupReadyChange?: (holdingReadyStep: boolean) => void;
  activeTab?: OnboardingConnectorTab;
  onTabChange?: (tab: OnboardingConnectorTab) => void;
}

export function WalletOnboardingPanel({
  onSetupReadyChange,
  activeTab,
  onTabChange,
}: WalletOnboardingPanelProps): React.ReactElement {
  const {
    hasWebVault,
    isLocked,
    isLoading,
    error,
    clearError,
    unlockWebWallet,
    disconnect,
    webVault,
  } = useZekko();
  const { markOnboardingStep, resetOnboarding } = useAppShell();

  const [internalTab, setInternalTab] = useState<OnboardingConnectorTab>('web-vault');
  const tab: OnboardingConnectorTab = activeTab ?? internalTab;

  const setTab = useCallback(
    (next: OnboardingConnectorTab): void => {
      if (onTabChange) {
        onTabChange(next);
      } else {
        setInternalTab(next);
      }
    },
    [onTabChange]
  );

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

  const handleExternalConnected = useCallback((): void => {
    setLocalError(null);
    markOnboardingStep('wallet');
  }, [markOnboardingStep]);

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
          className="grid grid-cols-1 gap-1.5 rounded-sm border border-hairline bg-void p-1 sm:grid-cols-3"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'web-vault'}
            data-testid="onboarding-tab-web-vault"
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
            aria-selected={tab === 'metamask-snap'}
            data-testid="onboarding-tab-metamask-snap"
            onClick={() => {
              setTab('metamask-snap');
              setLocalError(null);
            }}
            className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
              tab === 'metamask-snap'
                ? 'bg-raised text-ink-primary'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            MetaMask Snap (PQ)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'native'}
            data-testid="onboarding-tab-native"
            onClick={() => {
              setTab('native');
              setLocalError(null);
            }}
            className={`rounded-xs px-3 py-2 font-mono text-xs font-medium transition-colors duration-150 ${
              tab === 'native'
                ? 'bg-raised text-ink-primary'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Native Zekko Wallets
          </button>
        </div>

        <div
          role="note"
          className="mt-4 flex items-start gap-2.5 rounded-sm border border-brand-signal/50 bg-brand-signal-subtle p-3 text-xs leading-relaxed text-ink-primary"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal" aria-hidden="true" />
          <span>{TESTNET_ONLY_WALLET_WARNING}</span>
        </div>

        {tab === 'web-vault' && (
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
        )}

        {tab === 'metamask-snap' && (
          <div className="mt-5">
            <MetaMaskSnapPanel
              idPrefix="onboarding-snap"
              onConnected={handleExternalConnected}
            />
          </div>
        )}

        {tab === 'native' && (
          <div className="mt-5">
            <NativeZekkoWalletsPanel
              idPrefix="onboarding-native"
              onConnected={handleExternalConnected}
            />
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
                encrypts this browser wallet (AES-256-GCM with PBKDF2, 600,000
                iterations).
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
                aria-hidden="true"
              />
              <span>
                Signing happens locally in WebAssembly using FIPS 204 ML-DSA-65
                post-quantum hybrid signatures — in this browser, inside the Zekko
                MetaMask Snap, or inside the Zekko Chrome Extension / CLI.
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
              Raw MetaMask (<code className="font-mono text-ink-primary">wallet_addEthereumChain</code>)
              cannot sign ML-DSA-65. Use the{' '}
              <strong className="text-ink-primary">Zekko MetaMask Snap</strong> inside
              MetaMask Flask, <strong className="text-ink-primary">Native Zekko Wallets</strong>,
              or the <strong className="text-ink-primary">Browser Wallet</strong> for
              real post-quantum signing.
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
