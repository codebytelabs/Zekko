// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * React `<ZekkoProvider>` and `useZekko()` hook unifying the Chrome MV3 `window.zekko`
 * extension connector and the zero-install local `ZekkoWebVault`.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isValidZkAddress } from './address.js';
import {
  assertSigningSessionUnchanged,
  computeEffectiveNonce,
  createInitialRpcEndpointState,
  DEFAULT_RPC_PROBE_INTERVAL_MS,
  DEFAULT_RPC_PROBE_TIMEOUT_MS,
  formatConfirmedTxAnnouncement,
  LiveBalanceController,
  PendingTxTracker,
  RpcHealthMonitor,
  runGuardedSubmission,
  type SigningSessionSnapshot,
} from './liveSync.js';
import {
  DEFAULT_RPC_PRESETS,
  getDefaultRpcUrl,
  normalizeRpcUrl,
  ZekkoRpcClient,
} from './rpcClient.js';
import {
  addNetworkToSnap,
  detectMetaMaskSnapSupport,
  getDefaultSnapId,
  getSnapAccount,
  requestZekkoSnap,
  resolveAddNetworkTarget,
  resolveHybridScheme,
  signEnvelopeWithSnap,
  toZekkoAccount,
  ZEKKO_TESTNET_EXPLORER_URL,
} from './metamaskSnap.js';
import {
  type AddNetworkResult,
  type AddNetworkTarget,
  type AddressBalances,
  type AddressSummary,
  type BalanceReadStatus,
  type ChainInfo,
  type ConfirmedTxRecord,
  type FaucetResponse,
  type HybridEnvelope,
  type PendingTxEntry,
  type PendingTxKind,
  type RpcEndpointState,
  type RpcHealthStatus,
  type RpcPreset,
  type SubmitTxResponse,
  type SwapIntent,
  type TestnetAsset,
  type TestnetHybridScheme,
  type TransferIntent,
  type TxConfirmationAnnouncement,
  type TxTrackResult,
  type WalletMode,
  type ZekkoAccount,
  type ZekkoInjectedProvider,
  ZEKKO_CHAIN_ID,
  ZEKKO_CHAIN_NAME,
  ZEKKO_DEFAULT_SCHEME,
  ZEKKO_MIN_TX_FEE_ZEK,
  ZEKKO_SWAP_DOMAIN,
  ZEKKO_TX_DOMAIN,
} from './types.js';
import { ZekkoWebVault } from './webVault.js';

const ZERO_BALANCES: AddressBalances = {
  ZKO: '0',
  USDC: '0',
  WBTC: '0',
};

const RPC_STORAGE_KEY = 'zekko_active_rpc_url_v1';
const SNAP_STORAGE_KEY = 'zekko_snap_id_v1'; // gitleaks:allow

/** Detect an injected `window.zekko` provider (Chrome MV3 Extension). */
export function detectZekkoExtension(): ZekkoInjectedProvider | null {
  if (typeof globalThis.window === 'undefined') {
    return null;
  }
  const candidate = globalThis.window.zekko;
  if (candidate && candidate.isZekko === true && typeof candidate.request === 'function') {
    return candidate;
  }
  return null;
}

export interface SendTransferParams {
  to: string;
  asset?: TestnetAsset;
  amount: string | bigint;
  feeZek?: string | bigint;
  expiresAtUnix?: number;
}

export interface SendSwapParams {
  poolId: string;
  tokenIn: TestnetAsset;
  amountIn: string | bigint;
  minAmountOut: string | bigint;
  feeZek?: string | bigint;
  expiresAtUnix?: number;
}

export interface AddTestnetOptions {
  rpcUrl?: string;
  snapId?: string;
  scheme?: TestnetHybridScheme;
}

/** Build and validate a canonical `TransferIntent` ready for signing. */
export function buildTransferIntent(
  from: string,
  params: SendTransferParams,
  nonce: number
): TransferIntent {
  const feeStr = toBaseUnitString(params.feeZek ?? ZEKKO_MIN_TX_FEE_ZEK, 'feeZek');
  if (BigInt(feeStr) < ZEKKO_MIN_TX_FEE_ZEK) {
    throw new Error(
      `Fee ${feeStr} zek is below minimum ${ZEKKO_MIN_TX_FEE_ZEK.toString()} zek`
    );
  }
  return {
    chain_id: ZEKKO_CHAIN_ID,
    from,
    to: params.to.trim(),
    asset: params.asset ?? 'ZKO',
    amount: toBaseUnitString(params.amount, 'amount'),
    fee_zek: feeStr,
    nonce,
    expires_at_unix: params.expiresAtUnix ?? Math.floor(Date.now() / 1000) + 300,
  };
}

/** Build and validate a canonical `SwapIntent` ready for signing. */
export function buildSwapIntent(
  from: string,
  params: SendSwapParams,
  nonce: number
): SwapIntent {
  const feeStr = toBaseUnitString(params.feeZek ?? ZEKKO_MIN_TX_FEE_ZEK, 'feeZek');
  if (BigInt(feeStr) < ZEKKO_MIN_TX_FEE_ZEK) {
    throw new Error(
      `Fee ${feeStr} zek is below minimum ${ZEKKO_MIN_TX_FEE_ZEK.toString()} zek`
    );
  }
  return {
    chain_id: ZEKKO_CHAIN_ID,
    from,
    pool_id: params.poolId.trim(),
    token_in: params.tokenIn,
    amount_in: toBaseUnitString(params.amountIn, 'amountIn'),
    min_amount_out: toBaseUnitString(params.minAmountOut, 'minAmountOut'),
    fee_zek: feeStr,
    nonce,
    expires_at_unix: params.expiresAtUnix ?? Math.floor(Date.now() / 1000) + 300,
  };
}

/** Dependencies injected into `executeAddTestnetToWallet()` for testable dispatch. */
export interface AddTestnetOrchestrationDeps {
  mode: WalletMode;
  account: ZekkoAccount | null;
  hasExtension: boolean;
  hasMetaMask: boolean;
  hasMetaMaskSnaps: boolean;
  hasWebVault: boolean;
  rpcUrl: string;
  snapId: string;
  applyRpcUrl: (nextUrl: string) => void;
  setRpcUrl: (nextUrl: string) => Promise<void>;
  applySnapSession: (
    account: ZekkoAccount,
    targetRpc: string,
    targetSnapId: string
  ) => Promise<void>;
  connectExtension: () => Promise<ZekkoAccount>;
  refreshBalancesForAddress: (
    address: string,
    expectedRpcUrl?: string
  ) => Promise<AddressSummary | null>;
}

/**
 * Smart-dispatch `addTestnetToWallet()` across MetaMask Snap, Zekko Chrome
 * Extension, and Browser Web Vault.
 */
export async function executeAddTestnetToWallet(
  target: AddNetworkTarget,
  options: AddTestnetOptions | undefined,
  deps: AddTestnetOrchestrationDeps
): Promise<AddNetworkResult> {
  const targetRpc = options?.rpcUrl ? normalizeRpcUrl(options.rpcUrl) : deps.rpcUrl;
  const targetSnapId = options?.snapId?.trim() || deps.snapId || getDefaultSnapId();
  const targetScheme = options?.scheme ?? ZEKKO_DEFAULT_SCHEME;

  let resolvedTarget: 'metamask-snap' | 'extension' | 'web-vault';
  if (target === 'auto') {
    const extLive = detectZekkoExtension() !== null;
    let mmLive = deps.hasMetaMask;
    let mmSnapsLive = deps.hasMetaMaskSnaps;
    if (deps.mode === null && !deps.hasExtension && !extLive && !mmLive && !mmSnapsLive) {
      const detection = await detectMetaMaskSnapSupport();
      mmLive = detection.hasMetaMask;
      mmSnapsLive = detection.supportsSnaps;
    }
    resolvedTarget = resolveAddNetworkTarget('auto', {
      mode: deps.mode,
      hasExtension: deps.hasExtension || extLive,
      hasMetaMask: mmLive,
      hasMetaMaskSnaps: mmSnapsLive,
    });
  } else {
    resolvedTarget = target;
  }

  if (resolvedTarget === 'metamask-snap') {
    await requestZekkoSnap(targetSnapId);
    const addRes = await addNetworkToSnap(
      {
        chainId: ZEKKO_CHAIN_ID,
        chainName: ZEKKO_CHAIN_NAME,
        rpcUrl: targetRpc,
        explorerUrl: ZEKKO_TESTNET_EXPLORER_URL,
      },
      targetSnapId
    );
    if (!addRes.added) {
      const isSnapConnected = deps.mode === 'metamask-snap' && deps.account !== null;
      return {
        target: 'metamask-snap',
        added: false,
        connected: isSnapConnected,
        account: isSnapConnected ? deps.account : null,
        rpcUrl: targetRpc,
        message: 'Network addition was declined in MetaMask.',
      };
    }
    const snapAccount = await getSnapAccount(targetScheme, targetSnapId);
    const acct = toZekkoAccount(snapAccount);
    await deps.applySnapSession(acct, targetRpc, targetSnapId);
    return {
      target: 'metamask-snap',
      added: true,
      connected: true,
      account: acct,
      rpcUrl: targetRpc,
      message: `${ZEKKO_CHAIN_NAME} added and connected via MetaMask Snap.`,
    };
  }

  if (resolvedTarget === 'extension') {
    const ext = detectZekkoExtension();
    if (!ext) {
      throw new Error('Zekko Chrome Extension (window.zekko) is not installed');
    }
    await ext.request({
      method: 'zekko_switchRpc',
      params: { rpcUrl: targetRpc },
    });
    deps.applyRpcUrl(targetRpc);
    if (deps.mode !== 'extension' || !deps.account) {
      const connectedAccount = await deps.connectExtension();
      return {
        target: 'extension',
        added: true,
        connected: true,
        account: connectedAccount,
        rpcUrl: targetRpc,
        message: `${ZEKKO_CHAIN_NAME} configured and connected via Zekko Extension.`,
      };
    }
    await deps.refreshBalancesForAddress(deps.account.address, targetRpc);
    return {
      target: 'extension',
      added: true,
      connected: true,
      account: deps.account,
      rpcUrl: targetRpc,
      message: `${ZEKKO_CHAIN_NAME} RPC updated in Zekko Extension.`,
    };
  }

  await deps.setRpcUrl(targetRpc);
  if (deps.mode === 'web-vault' && deps.account) {
    return {
      target: 'web-vault',
      added: true,
      connected: true,
      account: deps.account,
      rpcUrl: targetRpc,
      message: `${ZEKKO_CHAIN_NAME} RPC configured for your Browser Wallet.`,
    };
  }
  return {
    target: 'web-vault',
    added: true,
    connected: false,
    account: null,
    rpcUrl: targetRpc,
    message: deps.hasWebVault
      ? `${ZEKKO_CHAIN_NAME} RPC configured. Unlock your Browser Wallet to continue.`
      : `${ZEKKO_CHAIN_NAME} RPC configured. Create or restore a Browser Wallet to continue.`,
  };
}

export interface ZekkoProviderProps {
  defaultRpcUrl?: string;
  expectedChainId?: string;
  presets?: readonly RpcPreset[];
  children: React.ReactNode;
}

export interface ZekkoContextValue {
  account: ZekkoAccount | null;
  mode: WalletMode;
  hasExtension: boolean;
  hasMetaMask: boolean;
  hasMetaMaskSnaps: boolean;
  isMetaMaskFlask: boolean;
  snapId: string;
  setSnapId: (next: string) => void;
  hasWebVault: boolean;
  isLocked: boolean;
  rpcUrl: string;
  rpcReady: boolean;
  setRpcUrl: (url: string) => Promise<void>;
  presets: readonly RpcPreset[];
  rpcLatencyMs: number | null;
  rpcState: RpcEndpointState;
  rpcHealthStatus: RpcHealthStatus;
  retryRpcProbe: () => void;
  balances: AddressBalances;
  balanceStatus: BalanceReadStatus;
  balancesLoaded: boolean;
  nonce: number;
  addressSummary: AddressSummary | null;
  pendingTxs: readonly PendingTxEntry[];
  pendingTxIds: readonly string[];
  lastConfirmed: ConfirmedTxRecord | null;
  lastAnnouncement: TxConfirmationAnnouncement | null;
  lastConfirmedAnnouncement: string;
  trackTx: (txId: string, kind?: PendingTxKind) => Promise<TxTrackResult>;
  isLoading: boolean;
  error: string | null;
  clearError: () => void;
  connectExtension: () => Promise<ZekkoAccount>;
  connectMetaMaskSnap: (
    scheme?: TestnetHybridScheme,
    overrideSnapId?: string
  ) => Promise<ZekkoAccount>;
  addTestnetToWallet: (
    target?: AddNetworkTarget,
    options?: AddTestnetOptions
  ) => Promise<AddNetworkResult>;
  createWebWallet: (
    passphrase: string,
    scheme?: TestnetHybridScheme,
    label?: string
  ) => Promise<ZekkoAccount>;
  importWebWallet: (
    seedHex: string,
    passphrase: string,
    scheme?: TestnetHybridScheme,
    label?: string
  ) => Promise<ZekkoAccount>;
  importMnemonicWallet: (
    phrase: string,
    passphrase: string,
    scheme?: TestnetHybridScheme,
    label?: string
  ) => Promise<ZekkoAccount>;
  revealMnemonic: (passphrase: string) => Promise<string>;
  unlockWebWallet: (passphrase: string) => Promise<ZekkoAccount>;
  lockWallet: () => void;
  disconnect: () => void;
  signAndSendTransfer: (params: SendTransferParams) => Promise<SubmitTxResponse>;
  signAndSendSwap: (params: SendSwapParams) => Promise<SubmitTxResponse>;
  claimFaucet: () => Promise<FaucetResponse>;
  refreshBalances: () => Promise<AddressSummary | null>;
  rpcClient: ZekkoRpcClient;
  webVault: ZekkoWebVault;
}

const ZekkoContext = createContext<ZekkoContextValue | null>(null);

function resolveSsrRpcUrl(defaultRpcUrl?: string): string {
  if (defaultRpcUrl) {
    return normalizeRpcUrl(defaultRpcUrl);
  }
  return getDefaultRpcUrl();
}

function readPersistedRpcUrl(): string | null {
  if (typeof globalThis.window === 'undefined') {
    return null;
  }
  try {
    const saved = globalThis.window.localStorage?.getItem(RPC_STORAGE_KEY);
    if (saved) {
      return normalizeRpcUrl(saved);
    }
  } catch {
    // Ignore storage access restrictions
  }
  return null;
}

function readPersistedSnapId(): string | null {
  if (typeof globalThis.window === 'undefined') {
    return null;
  }
  try {
    const saved = globalThis.window.localStorage?.getItem(SNAP_STORAGE_KEY)?.trim();
    if (saved && saved.length > 0) {
      return saved;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return null;
}

function toBaseUnitString(value: string | bigint, label: string): string {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new Error(`${label} cannot be negative`);
    return value.toString();
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid integer string for ${label}: "${value}"`);
  }
  return trimmed;
}

async function fetchInfoForEndpoint(
  endpointUrl: string,
  signal: AbortSignal
): Promise<ChainInfo> {
  if (typeof globalThis.fetch !== 'function') {
    throw new Error('No fetch implementation available');
  }
  const response = await globalThis.fetch(`${normalizeRpcUrl(endpointUrl)}/v1/info`, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  }
  const text = await response.text();
  if (!text) {
    throw new Error('Empty /v1/info response');
  }
  return JSON.parse(text) as ChainInfo;
}

/**
 * Top-level React provider managing Zekko wallet connection, Web Vault state,
 * RPC switching, single active-endpoint `/v1/info` health probing, and testnet
 * transaction signing & submission.
 */
export function ZekkoProvider({
  defaultRpcUrl,
  expectedChainId = ZEKKO_CHAIN_ID,
  presets = DEFAULT_RPC_PRESETS,
  children,
}: ZekkoProviderProps): React.ReactElement {
  const ssrRpc = useMemo(() => resolveSsrRpcUrl(defaultRpcUrl), [defaultRpcUrl]);

  const rpcClientRef = useRef<ZekkoRpcClient | null>(null);
  if (rpcClientRef.current === null) {
    rpcClientRef.current = new ZekkoRpcClient(ssrRpc);
  }
  const rpcClient = rpcClientRef.current;

  const webVaultRef = useRef<ZekkoWebVault | null>(null);
  if (webVaultRef.current === null) {
    webVaultRef.current = new ZekkoWebVault();
  }
  const webVault = webVaultRef.current;

  const [rpcUrl, setRpcUrlState] = useState<string>(ssrRpc);
  const [rpcReady, setRpcReady] = useState<boolean>(Boolean(defaultRpcUrl));
  const [rpcState, setRpcState] = useState<RpcEndpointState>(() =>
    createInitialRpcEndpointState(ssrRpc)
  );
  const [account, setAccount] = useState<ZekkoAccount | null>(null);
  const [mode, setMode] = useState<WalletMode>(null);
  const [hasExtension, setHasExtension] = useState<boolean>(false);
  const [hasMetaMask, setHasMetaMask] = useState<boolean>(false);
  const [hasMetaMaskSnaps, setHasMetaMaskSnaps] = useState<boolean>(false);
  const [isMetaMaskFlask, setIsMetaMaskFlask] = useState<boolean>(false);
  const [snapId, setSnapIdState] = useState<string>(() => getDefaultSnapId());
  const [hasWebVault, setHasWebVault] = useState<boolean>(false);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [balances, setBalances] = useState<AddressBalances>(ZERO_BALANCES);
  const [balanceStatus, setBalanceStatus] = useState<BalanceReadStatus>('idle');
  const [balancesLoaded, setBalancesLoaded] = useState<boolean>(false);
  const [nonce, setNonce] = useState<number>(0);
  const [addressSummary, setAddressSummary] = useState<AddressSummary | null>(null);
  const [pendingTxs, setPendingTxs] = useState<readonly PendingTxEntry[]>([]);
  const [pendingTxIds, setPendingTxIds] = useState<readonly string[]>([]);
  const [lastConfirmed, setLastConfirmed] = useState<ConfirmedTxRecord | null>(null);
  const [lastAnnouncement, setLastAnnouncement] =
    useState<TxConfirmationAnnouncement | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const pendingNonceHintRef = useRef<number>(0);
  const balanceGenRef = useRef<number>(0);
  const balancesLoadedRef = useRef<boolean>(false);
  const rpcUrlRef = useRef<string>(ssrRpc);
  const snapIdRef = useRef<string>(snapId);
  const modeRef = useRef<WalletMode>(null);
  const announcedTxIdsRef = useRef<Set<string>>(new Set());
  const refreshRef = useRef<
    (address: string, expectedRpcUrl?: string) => Promise<AddressSummary | null>
  >(async () => null);
  const accountAddressRef = useRef<string | null>(null);

  const healthMonitorRef = useRef<RpcHealthMonitor | null>(null);
  if (healthMonitorRef.current === null) {
    healthMonitorRef.current = new RpcHealthMonitor(ssrRpc, {
      probeInfo: fetchInfoForEndpoint,
      expectedChainId,
      intervalMs: DEFAULT_RPC_PROBE_INTERVAL_MS,
      timeoutMs: DEFAULT_RPC_PROBE_TIMEOUT_MS,
      onStateChange: (nextState) => {
        setRpcState(nextState);
      },
    });
  }
  const healthMonitor = healthMonitorRef.current;

  const trackerRef = useRef<PendingTxTracker | null>(null);
  if (trackerRef.current === null) {
    trackerRef.current = new PendingTxTracker({
      rpcClient,
      onConfirmed: (confirmed) => {
        if (!announcedTxIdsRef.current.has(confirmed.txId)) {
          announcedTxIdsRef.current.add(confirmed.txId);
          setLastAnnouncement({
            txId: confirmed.txId,
            kind: confirmed.kind,
            blockHeight: confirmed.blockHeight,
            message: formatConfirmedTxAnnouncement(confirmed),
          });
        }
        const addr = accountAddressRef.current;
        const activeRpc = rpcUrlRef.current;
        if (addr) {
          setBalanceStatus('updating');
          void refreshRef.current(addr, activeRpc);
        }
      },
      onUpdate: (snapshot) => {
        setPendingTxs(snapshot.pendingTxs);
        setPendingTxIds(snapshot.pendingTxIds);
        setLastConfirmed(snapshot.lastConfirmed);
      },
    });
  }
  const tracker = trackerRef.current;

  const liveControllerRef = useRef<LiveBalanceController | null>(null);
  if (liveControllerRef.current === null) {
    liveControllerRef.current = new LiveBalanceController({
      rpcClient,
      tracker,
      onRefresh: (address) => refreshRef.current(address, rpcUrlRef.current),
    });
  }
  const liveController = liveControllerRef.current;

  accountAddressRef.current = account?.address ?? null;
  rpcUrlRef.current = rpcUrl;
  snapIdRef.current = snapId;
  modeRef.current = mode;
  balancesLoadedRef.current = balancesLoaded;

  const setSnapId = useCallback((next: string): void => {
    const trimmed = next.trim();
    const resolved = trimmed.length > 0 ? trimmed : getDefaultSnapId();
    snapIdRef.current = resolved;
    setSnapIdState(resolved);
    if (typeof globalThis.window !== 'undefined') {
      try {
        if (trimmed.length > 0) {
          globalThis.window.localStorage?.setItem(SNAP_STORAGE_KEY, resolved);
        } else {
          globalThis.window.localStorage?.removeItem(SNAP_STORAGE_KEY);
        }
      } catch {
        // Ignore storage access restrictions
      }
    }
  }, []);

  const clearError = useCallback((): void => {
    setError(null);
  }, []);

  const retryRpcProbe = useCallback((): void => {
    healthMonitor.retry();
  }, [healthMonitor]);

  const refreshBalancesForAddress = useCallback(
    async (
      address: string,
      expectedRpcUrl?: string
    ): Promise<AddressSummary | null> => {
      const targetRpcUrl = expectedRpcUrl ?? rpcUrlRef.current;
      const reqGen = balanceGenRef.current;
      if (rpcClient.getRpcUrl() !== targetRpcUrl) {
        return null;
      }
      setBalanceStatus((prev) =>
        prev === 'fresh' || prev === 'updating' ? 'updating' : 'loading'
      );
      try {
        const summary = await rpcClient.getAddress(address);
        if (
          reqGen !== balanceGenRef.current ||
          rpcUrlRef.current !== targetRpcUrl ||
          (accountAddressRef.current !== null && accountAddressRef.current !== address)
        ) {
          return null;
        }
        setBalances(summary.balances);
        setBalancesLoaded(true);
        balancesLoadedRef.current = true;
        setBalanceStatus('fresh');
        setAddressSummary(summary);
        const nextNonce = computeEffectiveNonce(
          summary,
          address,
          pendingNonceHintRef.current
        );
        setNonce(nextNonce);
        return summary;
      } catch (err) {
        if (
          reqGen === balanceGenRef.current &&
          rpcUrlRef.current === targetRpcUrl &&
          (accountAddressRef.current === null || accountAddressRef.current === address)
        ) {
          setBalanceStatus('error');
          setError(err instanceof Error ? err.message : 'Failed to fetch account balances');
        }
        return null;
      }
    },
    [rpcClient]
  );

  refreshRef.current = refreshBalancesForAddress;

  const resetAccountChainState = useCallback((): void => {
    balanceGenRef.current += 1;
    pendingNonceHintRef.current = 0;
    announcedTxIdsRef.current.clear();
    tracker.reset();
    setBalances(ZERO_BALANCES);
    setBalancesLoaded(false);
    balancesLoadedRef.current = false;
    setBalanceStatus('idle');
    setNonce(0);
    setAddressSummary(null);
    setLastAnnouncement(null);
  }, [tracker]);

  const trackTx = useCallback(
    (txId: string, kind: PendingTxKind = 'other'): Promise<TxTrackResult> => {
      return tracker.trackTx(txId, kind);
    },
    [tracker]
  );

  const refreshBalances = useCallback(async (): Promise<AddressSummary | null> => {
    if (!account) return null;
    return refreshBalancesForAddress(account.address);
  }, [account, refreshBalancesForAddress]);

  // Clean up timers, health probes, and WebSocket subscriptions on unmount
  useEffect(() => {
    return () => {
      healthMonitor.stop();
      liveController.stop();
      tracker.dispose();
    };
  }, [healthMonitor, liveController, tracker]);

  // Live 4 s balance polling (visibility-aware), focus refresh, and WS event subscription
  const activeAccountAddress = account?.address ?? null;
  useEffect(() => {
    if (!rpcReady || !activeAccountAddress) {
      liveController.stop();
      return;
    }
    liveController.start(activeAccountAddress);
    return () => {
      liveController.stop();
    };
  }, [liveController, rpcReady, activeAccountAddress, rpcUrl]);

  // Hydrate persisted RPC URL and Snap ID from localStorage post-mount (prevents SSR/client hydration mismatch)
  useEffect(() => {
    if (!defaultRpcUrl) {
      const saved = readPersistedRpcUrl();
      if (saved && saved !== rpcClient.getRpcUrl()) {
        rpcClient.setRpcUrl(saved);
        rpcUrlRef.current = saved;
        setRpcUrlState(saved);
      }
    }
    const savedSnap = readPersistedSnapId();
    if (savedSnap) {
      snapIdRef.current = savedSnap;
      setSnapIdState(savedSnap);
    }
    setRpcReady(true);
  }, [defaultRpcUrl, rpcClient]);

  // Single active-endpoint `/v1/info` health probe & wallet detection once RPC URL is hydrated
  useEffect(() => {
    if (!rpcReady) return;
    const ext = detectZekkoExtension();
    setHasExtension(ext !== null);
    setHasWebVault(webVault.hasVault());
    setIsLocked(webVault.hasVault() && !webVault.isUnlocked());

    healthMonitor.start(rpcUrl);

    let cancelled = false;
    void detectMetaMaskSnapSupport()
      .then((detection) => {
        if (cancelled) return;
        setHasMetaMask(detection.hasMetaMask);
        setHasMetaMaskSnaps(detection.supportsSnaps);
        setIsMetaMaskFlask(detection.isFlask);
      })
      .catch(() => {
        // Silent MetaMask / Flask probe failure
      });

    if (ext && modeRef.current === null) {
      void ext
        .request<ZekkoAccount[]>({ method: 'zekko_accounts' })
        .then((accounts) => {
          if (cancelled || modeRef.current !== null) return;
          const first = accounts[0];
          if (first) {
            setAccount(first);
            setMode('extension');
            modeRef.current = 'extension';
            setIsLocked(false);
            pendingNonceHintRef.current = 0;
            void refreshBalancesForAddress(first.address, rpcUrl);
          }
        })
        .catch(() => {
          // Silent auto-check: user has not connected extension yet
        });
    }

    return () => {
      cancelled = true;
    };
  }, [healthMonitor, rpcReady, rpcUrl, webVault, refreshBalancesForAddress]);

  // Subscribe to window.zekko EIP-1193 events when extension mode is active
  useEffect(() => {
    const ext = detectZekkoExtension();
    if (!ext || mode !== 'extension') return;

    const handleAccountsChanged = (accountsArg: unknown): void => {
      const list = Array.isArray(accountsArg) ? (accountsArg as ZekkoAccount[]) : [];
      const first = list[0];
      if (!first) {
        accountAddressRef.current = null;
        setAccount(null);
        setMode(null);
        resetAccountChainState();
      } else {
        accountAddressRef.current = first.address;
        setAccount(first);
        resetAccountChainState();
        void refreshBalancesForAddress(first.address);
      }
    };

    const handleDisconnect = (): void => {
      accountAddressRef.current = null;
      setAccount(null);
      setMode(null);
      resetAccountChainState();
    };

    const handleChainChanged = (): void => {
      if (account) {
        void refreshBalancesForAddress(account.address);
      }
    };

    ext.on('accountsChanged', handleAccountsChanged);
    ext.on('disconnect', handleDisconnect);
    ext.on('chainChanged', handleChainChanged);

    return () => {
      ext.removeListener('accountsChanged', handleAccountsChanged);
      ext.removeListener('disconnect', handleDisconnect);
      ext.removeListener('chainChanged', handleChainChanged);
    };
  }, [mode, account, refreshBalancesForAddress, resetAccountChainState]);

  const applyRpcUrl = useCallback(
    (nextUrl: string): string => {
      const normalized = normalizeRpcUrl(nextUrl);
      rpcClient.setRpcUrl(normalized);
      rpcUrlRef.current = normalized;
      resetAccountChainState();
      setRpcUrlState(normalized);
      healthMonitor.switchEndpoint(normalized);

      if (typeof globalThis.window !== 'undefined') {
        try {
          globalThis.window.localStorage?.setItem(RPC_STORAGE_KEY, normalized);
        } catch {
          // Ignore storage error
        }
      }
      return normalized;
    },
    [rpcClient, healthMonitor, resetAccountChainState]
  );

  const setRpcUrl = useCallback(
    async (nextUrl: string): Promise<void> => {
      setError(null);
      const normalized = applyRpcUrl(nextUrl);

      const ext = detectZekkoExtension();
      if (ext && mode === 'extension') {
        try {
          await ext.request({
            method: 'zekko_switchRpc',
            params: { rpcUrl: normalized },
          });
        } catch {
          // Extension may keep its own RPC setting; web client still switches cleanly
        }
      } else if (mode === 'metamask-snap') {
        try {
          await addNetworkToSnap(
            {
              chainId: ZEKKO_CHAIN_ID,
              chainName: ZEKKO_CHAIN_NAME,
              rpcUrl: normalized,
              explorerUrl: ZEKKO_TESTNET_EXPLORER_URL,
            },
            snapIdRef.current
          );
        } catch {
          // Snap may reject or keep its own RPC setting; web client still switches cleanly
        }
      }

      if (account && rpcUrlRef.current === normalized) {
        void refreshBalancesForAddress(account.address, normalized);
      }
    },
    [applyRpcUrl, mode, account, refreshBalancesForAddress]
  );

  const connectExtension = useCallback(async (): Promise<ZekkoAccount> => {
    setError(null);
    setIsLoading(true);
    try {
      const ext = detectZekkoExtension();
      setHasExtension(ext !== null);
      if (!ext) {
        throw new Error('Zekko Chrome Extension (window.zekko) is not installed');
      }
      const accounts = await ext.request<ZekkoAccount[]>({
        method: 'zekko_requestAccounts',
      });
      const first = accounts[0];
      if (!first) {
        throw new Error('Extension returned no accounts');
      }
      webVault.lock();
      resetAccountChainState();
      accountAddressRef.current = first.address;
      setAccount(first);
      setMode('extension');
      modeRef.current = 'extension';
      setIsLocked(false);
      await refreshBalancesForAddress(first.address);
      return first;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect extension';
      setError(msg);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [webVault, refreshBalancesForAddress, resetAccountChainState]);

  const applySnapSession = useCallback(
    async (
      acct: ZekkoAccount,
      targetRpc: string,
      targetSnapId: string
    ): Promise<void> => {
      if (targetRpc !== rpcUrlRef.current) {
        applyRpcUrl(targetRpc);
      } else {
        resetAccountChainState();
      }
      if (targetSnapId !== snapIdRef.current) {
        setSnapId(targetSnapId);
      }
      setHasMetaMask(true);
      setHasMetaMaskSnaps(true);
      webVault.lock();
      accountAddressRef.current = acct.address;
      setAccount(acct);
      setMode('metamask-snap');
      modeRef.current = 'metamask-snap';
      setIsLocked(false);
      await refreshBalancesForAddress(acct.address, targetRpc);
    },
    [applyRpcUrl, resetAccountChainState, setSnapId, webVault, refreshBalancesForAddress]
  );

  const connectMetaMaskSnap = useCallback(
    async (
      scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
      overrideSnapId?: string
    ): Promise<ZekkoAccount> => {
      setError(null);
      setIsLoading(true);
      try {
        const targetSnapId =
          overrideSnapId?.trim() || snapIdRef.current || getDefaultSnapId();
        await requestZekkoSnap(targetSnapId);
        const snapAccount = await getSnapAccount(scheme, targetSnapId);
        if (!snapAccount || !snapAccount.address || !snapAccount.keyIdHex) {
          throw new Error('Zekko MetaMask Snap returned an invalid account payload');
        }
        const acct = toZekkoAccount(snapAccount);
        await applySnapSession(acct, rpcUrlRef.current, targetSnapId);
        return acct;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to connect MetaMask Snap';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [applySnapSession]
  );

  const addTestnetToWallet = useCallback(
    async (
      target: AddNetworkTarget = 'auto',
      options?: AddTestnetOptions
    ): Promise<AddNetworkResult> => {
      setError(null);
      setIsLoading(true);
      try {
        return await executeAddTestnetToWallet(target, options, {
          mode,
          account,
          hasExtension,
          hasMetaMask,
          hasMetaMaskSnaps,
          hasWebVault,
          rpcUrl: rpcUrlRef.current,
          snapId: snapIdRef.current,
          applyRpcUrl,
          setRpcUrl,
          applySnapSession,
          connectExtension,
          refreshBalancesForAddress,
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to add Zekko Testnet to wallet';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [
      mode,
      account,
      hasExtension,
      hasMetaMask,
      hasMetaMaskSnaps,
      hasWebVault,
      applyRpcUrl,
      setRpcUrl,
      applySnapSession,
      connectExtension,
      refreshBalancesForAddress,
    ]
  );

  const createWebWallet = useCallback(
    async (
      passphrase: string,
      scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
      label?: string
    ): Promise<ZekkoAccount> => {
      setError(null);
      setIsLoading(true);
      try {
        const created = await webVault.createWallet(passphrase, scheme, label);
        setHasWebVault(true);
        setIsLocked(false);
        accountAddressRef.current = created.address;
        setAccount(created);
        setMode('web-vault');
        modeRef.current = 'web-vault';
        resetAccountChainState();
        await refreshBalancesForAddress(created.address);
        return created;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create wallet';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [webVault, refreshBalancesForAddress, resetAccountChainState]
  );

  const importWebWallet = useCallback(
    async (
      seedHex: string,
      passphrase: string,
      scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
      label?: string
    ): Promise<ZekkoAccount> => {
      setError(null);
      setIsLoading(true);
      try {
        const imported = await webVault.importSeedHex(seedHex, passphrase, scheme, label);
        setHasWebVault(true);
        setIsLocked(false);
        accountAddressRef.current = imported.address;
        setAccount(imported);
        setMode('web-vault');
        modeRef.current = 'web-vault';
        resetAccountChainState();
        await refreshBalancesForAddress(imported.address);
        return imported;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to import seed';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [webVault, refreshBalancesForAddress, resetAccountChainState]
  );

  const importMnemonicWallet = useCallback(
    async (
      phrase: string,
      passphrase: string,
      scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
      label?: string
    ): Promise<ZekkoAccount> => {
      setError(null);
      setIsLoading(true);
      try {
        const imported = await webVault.importMnemonic(phrase, passphrase, scheme, label);
        setHasWebVault(true);
        setIsLocked(false);
        accountAddressRef.current = imported.address;
        setAccount(imported);
        setMode('web-vault');
        modeRef.current = 'web-vault';
        resetAccountChainState();
        await refreshBalancesForAddress(imported.address);
        return imported;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to restore from recovery phrase';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [webVault, refreshBalancesForAddress, resetAccountChainState]
  );

  const revealMnemonic = useCallback(
    async (passphrase: string): Promise<string> => {
      return webVault.revealMnemonic(passphrase);
    },
    [webVault]
  );

  const unlockWebWallet = useCallback(
    async (passphrase: string): Promise<ZekkoAccount> => {
      setError(null);
      setIsLoading(true);
      try {
        const unlocked = await webVault.unlock(passphrase);
        setHasWebVault(true);
        setIsLocked(false);
        accountAddressRef.current = unlocked.address;
        setAccount(unlocked);
        setMode('web-vault');
        modeRef.current = 'web-vault';
        resetAccountChainState();
        await refreshBalancesForAddress(unlocked.address);
        return unlocked;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to unlock web vault';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [webVault, refreshBalancesForAddress, resetAccountChainState]
  );

  const lockWallet = useCallback((): void => {
    webVault.lock();
    if (mode === 'web-vault') {
      liveController.stop();
      accountAddressRef.current = null;
      resetAccountChainState();
      setAccount(null);
      setIsLocked(webVault.hasVault());
    }
  }, [webVault, mode, liveController, resetAccountChainState]);

  const disconnect = useCallback((): void => {
    webVault.lock();
    liveController.stop();
    accountAddressRef.current = null;
    resetAccountChainState();
    setAccount(null);
    setMode(null);
    modeRef.current = null;
    setIsLocked(webVault.hasVault());
    setError(null);
  }, [webVault, liveController, resetAccountChainState]);

  const resolveNextNonce = useCallback(
    async (address: string, endpointUrl?: string): Promise<number> => {
      const client = new ZekkoRpcClient(endpointUrl ?? rpcClient.getRpcUrl());
      try {
        const summary = await client.getAddress(address);
        return computeEffectiveNonce(summary, address, pendingNonceHintRef.current);
      } catch {
        return Math.max(nonce, pendingNonceHintRef.current);
      }
    },
    [rpcClient, nonce]
  );

  const captureSessionSnapshot = useCallback(
    (): SigningSessionSnapshot => ({
      gen: balanceGenRef.current,
      rpcUrl: rpcUrlRef.current,
      address: accountAddressRef.current,
    }),
    []
  );

  const signAndSendTransfer = useCallback(
    async (params: SendTransferParams): Promise<SubmitTxResponse> => {
      if (!account || !mode) {
        throw new Error('No wallet connected');
      }
      if (!isValidZkAddress(params.to)) {
        throw new Error(`Invalid recipient zk1... address: "${params.to}"`);
      }

      const targetAddress = account.address;
      setError(null);
      setIsLoading(true);
      try {
        const { result, nonce: activeNonce, session } = await runGuardedSubmission({
          getSession: captureSessionSnapshot,
          resolveNonce: (pinnedRpcUrl) => resolveNextNonce(targetAddress, pinnedRpcUrl),
          sign: async (activeNonce): Promise<HybridEnvelope> => {
            if (mode === 'web-vault') {
              const signed = await webVault.signTransferIntent({
                to: params.to,
                asset: params.asset ?? 'ZKO',
                amount: params.amount,
                feeZek: params.feeZek ?? ZEKKO_MIN_TX_FEE_ZEK,
                nonce: activeNonce,
                ...(params.expiresAtUnix !== undefined
                  ? { expiresAtUnix: params.expiresAtUnix }
                  : {}),
              });
              return signed.envelope;
            }
            const intent = buildTransferIntent(targetAddress, params, activeNonce);
            if (mode === 'metamask-snap') {
              const signed = await signEnvelopeWithSnap(
                ZEKKO_TX_DOMAIN,
                JSON.stringify(intent),
                resolveHybridScheme(account.scheme),
                snapIdRef.current
              );
              return signed.envelope;
            }
            const ext = detectZekkoExtension();
            if (!ext) {
              throw new Error('Zekko Chrome Extension disconnected');
            }
            return ext.request<HybridEnvelope>({
              method: 'zekko_signEnvelope',
              params: {
                domain: ZEKKO_TX_DOMAIN,
                payloadUtf8: JSON.stringify(intent),
              },
            });
          },
          submit: (pinnedRpcUrl, envelope) =>
            new ZekkoRpcClient(pinnedRpcUrl).submitTransfer(envelope),
        });

        if (
          session.gen === balanceGenRef.current &&
          rpcUrlRef.current === session.rpcUrl &&
          accountAddressRef.current === targetAddress
        ) {
          pendingNonceHintRef.current = activeNonce + 1;
          setNonce(activeNonce + 1);
          void trackTx(result.tx_id, 'transfer');
          void refreshBalancesForAddress(targetAddress, session.rpcUrl);
        }
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Transfer submission failed';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [
      account,
      mode,
      webVault,
      captureSessionSnapshot,
      resolveNextNonce,
      refreshBalancesForAddress,
      trackTx,
    ]
  );

  const signAndSendSwap = useCallback(
    async (params: SendSwapParams): Promise<SubmitTxResponse> => {
      if (!account || !mode) {
        throw new Error('No wallet connected');
      }

      const targetAddress = account.address;
      setError(null);
      setIsLoading(true);
      try {
        const { result, nonce: activeNonce, session } = await runGuardedSubmission({
          getSession: captureSessionSnapshot,
          resolveNonce: (pinnedRpcUrl) => resolveNextNonce(targetAddress, pinnedRpcUrl),
          sign: async (activeNonce): Promise<HybridEnvelope> => {
            if (mode === 'web-vault') {
              const signed = await webVault.signSwapIntent({
                poolId: params.poolId,
                tokenIn: params.tokenIn,
                amountIn: params.amountIn,
                minAmountOut: params.minAmountOut,
                feeZek: params.feeZek ?? ZEKKO_MIN_TX_FEE_ZEK,
                nonce: activeNonce,
                ...(params.expiresAtUnix !== undefined
                  ? { expiresAtUnix: params.expiresAtUnix }
                  : {}),
              });
              return signed.envelope;
            }
            const intent = buildSwapIntent(targetAddress, params, activeNonce);
            if (mode === 'metamask-snap') {
              const signed = await signEnvelopeWithSnap(
                ZEKKO_SWAP_DOMAIN,
                JSON.stringify(intent),
                resolveHybridScheme(account.scheme),
                snapIdRef.current
              );
              return signed.envelope;
            }
            const ext = detectZekkoExtension();
            if (!ext) {
              throw new Error('Zekko Chrome Extension disconnected');
            }
            return ext.request<HybridEnvelope>({
              method: 'zekko_signEnvelope',
              params: {
                domain: ZEKKO_SWAP_DOMAIN,
                payloadUtf8: JSON.stringify(intent),
              },
            });
          },
          submit: (pinnedRpcUrl, envelope) =>
            new ZekkoRpcClient(pinnedRpcUrl).submitSwap(envelope),
        });

        if (
          session.gen === balanceGenRef.current &&
          rpcUrlRef.current === session.rpcUrl &&
          accountAddressRef.current === targetAddress
        ) {
          pendingNonceHintRef.current = activeNonce + 1;
          setNonce(activeNonce + 1);
          void trackTx(result.tx_id, 'swap');
          void refreshBalancesForAddress(targetAddress, session.rpcUrl);
        }
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Swap submission failed';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [
      account,
      mode,
      webVault,
      captureSessionSnapshot,
      resolveNextNonce,
      refreshBalancesForAddress,
      trackTx,
    ]
  );

  const claimFaucet = useCallback(async (): Promise<FaucetResponse> => {
    if (!account) {
      throw new Error('Connect or create a wallet before claiming from the faucet');
    }
    const targetAddress = account.address;
    const origin = captureSessionSnapshot();
    setError(null);
    setIsLoading(true);
    try {
      assertSigningSessionUnchanged(origin, captureSessionSnapshot());
      const pinnedClient = new ZekkoRpcClient(origin.rpcUrl);
      const res = await pinnedClient.requestFaucet(targetAddress);
      if (
        origin.gen === balanceGenRef.current &&
        rpcUrlRef.current === origin.rpcUrl &&
        accountAddressRef.current === targetAddress
      ) {
        void trackTx(res.tx_id, 'faucet');
        void refreshBalancesForAddress(targetAddress, origin.rpcUrl);
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Faucet request failed';
      setError(msg);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [account, captureSessionSnapshot, refreshBalancesForAddress, trackTx]);

  const rpcLatencyMs = rpcState.status === 'live' ? rpcState.latencyMs : null;
  const lastConfirmedAnnouncement = lastAnnouncement?.message ?? '';

  const value = useMemo<ZekkoContextValue>(
    () => ({
      account,
      mode,
      hasExtension,
      hasMetaMask,
      hasMetaMaskSnaps,
      isMetaMaskFlask,
      snapId,
      setSnapId,
      hasWebVault,
      isLocked,
      rpcUrl,
      rpcReady,
      setRpcUrl,
      presets,
      rpcLatencyMs,
      rpcState,
      rpcHealthStatus: rpcState.status,
      retryRpcProbe,
      balances,
      balanceStatus,
      balancesLoaded,
      nonce,
      addressSummary,
      pendingTxs,
      pendingTxIds,
      lastConfirmed,
      lastAnnouncement,
      lastConfirmedAnnouncement,
      trackTx,
      isLoading,
      error,
      clearError,
      connectExtension,
      connectMetaMaskSnap,
      addTestnetToWallet,
      createWebWallet,
      importWebWallet,
      importMnemonicWallet,
      revealMnemonic,
      unlockWebWallet,
      lockWallet,
      disconnect,
      signAndSendTransfer,
      signAndSendSwap,
      claimFaucet,
      refreshBalances,
      rpcClient,
      webVault,
    }),
    [
      account,
      mode,
      hasExtension,
      hasMetaMask,
      hasMetaMaskSnaps,
      isMetaMaskFlask,
      snapId,
      setSnapId,
      hasWebVault,
      isLocked,
      rpcUrl,
      rpcReady,
      setRpcUrl,
      presets,
      rpcLatencyMs,
      rpcState,
      retryRpcProbe,
      balances,
      balanceStatus,
      balancesLoaded,
      nonce,
      addressSummary,
      pendingTxs,
      pendingTxIds,
      lastConfirmed,
      lastAnnouncement,
      lastConfirmedAnnouncement,
      trackTx,
      isLoading,
      error,
      clearError,
      connectExtension,
      connectMetaMaskSnap,
      addTestnetToWallet,
      createWebWallet,
      importWebWallet,
      importMnemonicWallet,
      revealMnemonic,
      unlockWebWallet,
      lockWallet,
      disconnect,
      signAndSendTransfer,
      signAndSendSwap,
      claimFaucet,
      refreshBalances,
      rpcClient,
      webVault,
    ]
  );

  return <ZekkoContext.Provider value={value}>{children}</ZekkoContext.Provider>;
}

/** Consume the Zekko wallet & testnet RPC context inside `<ZekkoProvider>`. */
export function useZekko(): ZekkoContextValue {
  const ctx = useContext(ZekkoContext);
  if (!ctx) {
    throw new Error('useZekko() must be called inside a <ZekkoProvider>');
  }
  return ctx;
}
