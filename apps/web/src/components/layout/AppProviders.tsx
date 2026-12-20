// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { ZekkoProvider, useZekko } from '@zekko/provider';

export type ZekkoTheme = 'dark' | 'light';

export type OnboardingStepId =
  | 'wallet'
  | 'faucet'
  | 'transfer'
  | 'swap'
  | 'verify';

interface OnboardingPersistedState {
  dismissed: boolean;
  completed: OnboardingStepId[];
}

const THEME_STORAGE_KEY = 'zekko_theme_v1';
const ONBOARDING_STORAGE_KEY = 'zekko_onboarding_v1';

interface AppShellContextValue {
  theme: ZekkoTheme;
  toggleTheme: () => void;
  setTheme: (next: ZekkoTheme) => void;
  isWalletDrawerOpen: boolean;
  openWalletDrawer: () => void;
  closeWalletDrawer: () => void;
  onboardingDismissed: boolean;
  completedSteps: readonly OnboardingStepId[];
  shellHydrated: boolean;
  markOnboardingStep: (step: OnboardingStepId) => void;
  dismissOnboarding: () => void;
  reopenOnboarding: () => void;
  resetOnboarding: () => void;
}

const AppShellContext = createContext<AppShellContextValue | null>(null);

function readPersistedOnboarding(): OnboardingPersistedState {
  if (typeof window === 'undefined') {
    return { dismissed: false, completed: [] };
  }
  try {
    const raw = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return { dismissed: false, completed: [] };
    const parsed = JSON.parse(raw) as Partial<OnboardingPersistedState>;
    const validSteps: OnboardingStepId[] = ['wallet', 'faucet', 'transfer', 'swap', 'verify'];
    const completed = Array.isArray(parsed.completed)
      ? parsed.completed.filter((item): item is OnboardingStepId =>
          validSteps.includes(item as OnboardingStepId)
        )
      : [];
    return {
      dismissed: Boolean(parsed.dismissed),
      completed,
    };
  } catch {
    return { dismissed: false, completed: [] };
  }
}

function writePersistedOnboarding(state: OnboardingPersistedState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

function WalletOnboardingSync({
  shellHydrated,
  completedStepsCount,
  onWalletConnected,
  onResetOnboarding,
}: {
  shellHydrated: boolean;
  completedStepsCount: number;
  onWalletConnected: () => void;
  onResetOnboarding: () => void;
}): null {
  const { account, hasWebVault, hasExtension, rpcReady, webVault } = useZekko();
  useEffect(() => {
    if (account) {
      onWalletConnected();
    }
  }, [account, onWalletConnected]);

  useEffect(() => {
    if (!shellHydrated || !rpcReady) return;
    if (
      !hasWebVault &&
      !webVault.hasVault() &&
      !hasExtension &&
      !account &&
      completedStepsCount > 0
    ) {
      onResetOnboarding();
    }
  }, [
    shellHydrated,
    rpcReady,
    hasWebVault,
    hasExtension,
    webVault,
    account,
    completedStepsCount,
    onResetOnboarding,
  ]);

  return null;
}

export function AppProviders({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const [theme, setThemeState] = useState<ZekkoTheme>('dark');
  const [isWalletDrawerOpen, setIsWalletDrawerOpen] = useState<boolean>(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(false);
  const [completedSteps, setCompletedSteps] = useState<OnboardingStepId[]>([]);
  const [hydrated, setHydrated] = useState<boolean>(false);

  useEffect(() => {
    let initialTheme: ZekkoTheme = 'dark';
    try {
      const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (savedTheme === 'light' || savedTheme === 'dark') {
        initialTheme = savedTheme;
      }
    } catch {
      // Ignore storage restrictions
    }
    setThemeState(initialTheme);
    document.documentElement.dataset.theme = initialTheme;

    const savedOnboarding = readPersistedOnboarding();
    setOnboardingDismissed(savedOnboarding.dismissed);
    setCompletedSteps(savedOnboarding.completed);
    if (savedOnboarding.dismissed) {
      document.documentElement.dataset.onboardingDismissed = 'true';
    } else {
      delete document.documentElement.dataset.onboardingDismissed;
    }
    setHydrated(true);
  }, []);

  const setTheme = useCallback((next: ZekkoTheme): void => {
    setThemeState(next);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = next;
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const toggleTheme = useCallback((): void => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  const openWalletDrawer = useCallback((): void => {
    setIsWalletDrawerOpen(true);
  }, []);

  const closeWalletDrawer = useCallback((): void => {
    setIsWalletDrawerOpen(false);
  }, []);

  const markOnboardingStep = useCallback(
    (step: OnboardingStepId): void => {
      setCompletedSteps((prev) => {
        if (prev.includes(step)) return prev;
        const next = [...prev, step];
        if (hydrated) {
          writePersistedOnboarding({
            dismissed: onboardingDismissed,
            completed: next,
          });
        }
        return next;
      });
    },
    [hydrated, onboardingDismissed]
  );

  const dismissOnboarding = useCallback((): void => {
    setOnboardingDismissed(true);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.onboardingDismissed = 'true';
    }
    writePersistedOnboarding({
      dismissed: true,
      completed: completedSteps,
    });
  }, [completedSteps]);

  const reopenOnboarding = useCallback((): void => {
    setOnboardingDismissed(false);
    if (typeof document !== 'undefined') {
      delete document.documentElement.dataset.onboardingDismissed;
    }
    writePersistedOnboarding({
      dismissed: false,
      completed: completedSteps,
    });
  }, [completedSteps]);

  const resetOnboarding = useCallback((): void => {
    setCompletedSteps([]);
    writePersistedOnboarding({
      dismissed: onboardingDismissed,
      completed: [],
    });
  }, [onboardingDismissed]);

  const markWalletComplete = useCallback((): void => {
    markOnboardingStep('wallet');
  }, [markOnboardingStep]);

  const value = useMemo<AppShellContextValue>(
    () => ({
      theme,
      toggleTheme,
      setTheme,
      isWalletDrawerOpen,
      openWalletDrawer,
      closeWalletDrawer,
      onboardingDismissed,
      completedSteps,
      shellHydrated: hydrated,
      markOnboardingStep,
      dismissOnboarding,
      reopenOnboarding,
      resetOnboarding,
    }),
    [
      theme,
      toggleTheme,
      setTheme,
      isWalletDrawerOpen,
      openWalletDrawer,
      closeWalletDrawer,
      onboardingDismissed,
      completedSteps,
      hydrated,
      markOnboardingStep,
      dismissOnboarding,
      reopenOnboarding,
      resetOnboarding,
    ]
  );

  return (
    <AppShellContext.Provider value={value}>
      <ZekkoProvider>
        <WalletOnboardingSync
          shellHydrated={hydrated}
          completedStepsCount={completedSteps.length}
          onWalletConnected={markWalletComplete}
          onResetOnboarding={resetOnboarding}
        />
        {children}
      </ZekkoProvider>
    </AppShellContext.Provider>
  );
}

export function useAppShell(): AppShellContextValue {
  const ctx = useContext(AppShellContext);
  if (!ctx) {
    throw new Error('useAppShell() must be used inside <AppProviders>');
  }
  return ctx;
}
