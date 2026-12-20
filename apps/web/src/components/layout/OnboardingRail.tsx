// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle, X } from 'lucide-react';
import { useAppShell, type OnboardingStepId } from './AppProviders';

interface ChecklistStep {
  id: OnboardingStepId;
  number: number;
  label: string;
  href: string;
}

const CHECKLIST_STEPS: readonly ChecklistStep[] = [
  { id: 'wallet', number: 1, label: 'Create Wallet', href: '/wallet' },
  { id: 'faucet', number: 2, label: 'Claim Faucet', href: '/faucet' },
  { id: 'transfer', number: 3, label: 'Send Transfer', href: '/wallet' },
  { id: 'swap', number: 4, label: 'Swap tZKO', href: '/swap' },
  { id: 'verify', number: 5, label: 'Verify Proof', href: '/explorer' },
];

export function OnboardingRail(): React.ReactElement | null {
  const {
    onboardingDismissed,
    completedSteps,
    shellHydrated,
    dismissOnboarding,
    openWalletDrawer,
  } = useAppShell();

  if (shellHydrated && onboardingDismissed) {
    return null;
  }

  const completedCount = completedSteps.length;
  const counterLabel = shellHydrated ? `${completedCount}/5` : '—/5';

  return (
    <section
      aria-label="5-Step Testnet Tour"
      className="zekko-onboarding-rail border-b border-hairline bg-surface"
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-2.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-xs font-semibold text-brand-primary">
              5-Step Testnet Tour
            </span>
            <span className="min-w-[2.5rem] rounded-xs border border-hairline bg-void px-1.5 py-0.5 text-center font-mono text-xs tabular-nums text-ink-secondary">
              {counterLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={dismissOnboarding}
            aria-label="Dismiss 5-step testnet tour"
            className="rounded-xs p-1 text-ink-secondary hover:text-ink-primary lg:hidden"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <ol className="flex flex-wrap items-center gap-2">
          {CHECKLIST_STEPS.map((step) => {
            const done = shellHydrated && completedSteps.includes(step.id);
            const commonClass = `inline-flex items-center gap-1.5 rounded-xs border px-2.5 py-1 font-mono text-xs transition-colors duration-150 ${
              done
                ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                : 'border-hairline bg-void text-ink-secondary hover:border-brand-primary/50 hover:text-ink-primary'
            }`;

            if (step.id === 'wallet' && !done) {
              return (
                <li key={step.id}>
                  <button
                    type="button"
                    onClick={openWalletDrawer}
                    className={commonClass}
                  >
                    <Circle className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="tabular-nums">
                      {step.number}. {step.label}
                    </span>
                  </button>
                </li>
              );
            }

            return (
              <li key={step.id}>
                <Link href={step.href} prefetch={false} className={commonClass}>
                  {done ? (
                    <CheckCircle2
                      className="h-3 w-3 shrink-0 text-semantic-ok"
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span className="tabular-nums">
                    {step.number}. {step.label}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>

        <button
          type="button"
          onClick={dismissOnboarding}
          aria-label="Dismiss 5-step testnet tour"
          className="hidden rounded-xs border border-hairline bg-void p-1 text-ink-secondary hover:text-ink-primary lg:inline-flex"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
