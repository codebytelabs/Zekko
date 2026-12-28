// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * MetaMask Snap connector, EIP-6963 / `window.ethereum.providers[]` discovery,
 * and typed `wallet_invokeSnap` wrappers for `@zekko/snap`.
 */

import {
  type AddNetworkTarget,
  type HybridEnvelope,
  type MetaMaskSnapDetection,
  type TestnetHybridScheme,
  type WalletMode,
  type ZekkoAccount,
  type ZekkoSnapNetworkConfig,
  ZEKKO_DEFAULT_SCHEME,
} from './types.js';

/** Default Snap ID for local Developer Preview testing via MetaMask Flask. */
export const DEFAULT_ZEKKO_SNAP_ID = 'local:http://localhost:8080';

/** Published npm Snap ID once `@zekko/snap` is listed on npm / MetaMask Snaps directory. */
export const NPM_ZEKKO_SNAP_ID = 'npm:@zekko/snap';

/** Canonical block explorer URL for `zekko-testnet-2`. */
export const ZEKKO_TESTNET_EXPLORER_URL = 'https://explorer.zekko.network';

const SUPPORTED_HYBRID_SCHEMES: ReadonlySet<TestnetHybridScheme> = new Set([
  'hybrid-ed25519-mldsa65',
  'hybrid-secp256k1-mldsa65',
  'hybrid-ed25519-mldsa87',
  'hybrid-secp256k1-mldsa87',
]);

const METAMASK_RDNS_VALUES: ReadonlySet<string> = new Set([
  'io.metamask',
  'io.metamask.flask',
  'io.metamask.mmi',
]);

const METAMASK_FLASK_REQUIRED_MSG =
  'MetaMask Flask is required for Developer Preview Snaps until snaps.metamask.io audit listing is complete.';

/** Minimal EIP-1193 provider shape used for MetaMask detection and Snap RPC calls. */
export interface Eip1193Provider {
  isMetaMask?: boolean;
  isPhantom?: boolean;
  isRabby?: boolean;
  isTrust?: boolean;
  isTrustWallet?: boolean;
  isCoinbaseWallet?: boolean;
  isBraveWallet?: boolean;
  isOkxWallet?: boolean;
  isTokenPocket?: boolean;
  isBitKeep?: boolean;
  providers?: Eip1193Provider[];
  request<T = unknown>(args: {
    method: string;
    params?: unknown[] | Record<string, unknown>;
  }): Promise<T>;
}

/** EIP-6963 announced wallet metadata. */
export interface Eip6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

/** EIP-6963 `announceProvider` event detail payload. */
export interface Eip6963ProviderDetail {
  info: Eip6963ProviderInfo;
  provider: Eip1193Provider;
}

/** Account response returned by `zekko_getAccount`. */
export interface SnapAccountResponse extends ZekkoAccount {
  classicalPkHex: string;
  pqPkHex: string;
  network?: ZekkoSnapNetworkConfig;
}

/** Response returned by `zekko_addNetwork`. */
export interface SnapAddNetworkResponse {
  added: boolean;
  network: ZekkoSnapNetworkConfig;
}

/** Response returned by `zekko_signEnvelope`. */
export interface SnapSignEnvelopeResponse {
  envelope: HybridEnvelope;
  address: string;
  scheme: string;
}

/** Response returned by `zekko_verifyEnvelope`. */
export interface SnapVerifyEnvelopeResponse {
  valid: boolean;
}

/** Discovered MetaMask provider candidate with optional EIP-6963 metadata. */
export interface DiscoveredMetaMaskProvider {
  provider: Eip1193Provider;
  name?: string;
  rdns?: string;
}

/** Typed error thrown by MetaMask Snap connector helpers. */
export class ZekkoSnapError extends Error {
  readonly code?: number;

  constructor(message: string, code?: number) {
    super(message);
    this.name = 'ZekkoSnapError';
    if (code !== undefined) {
      this.code = code;
    }
  }
}

/**
 * Read the default Snap ID from `NEXT_PUBLIC_ZEKKO_SNAP_ID` when available,
 * falling back to `DEFAULT_ZEKKO_SNAP_ID`.
 */
export function getDefaultSnapId(): string {
  if (
    typeof process !== 'undefined' &&
    process.env &&
    typeof process.env['NEXT_PUBLIC_ZEKKO_SNAP_ID'] === 'string'
  ) {
    const candidate = process.env['NEXT_PUBLIC_ZEKKO_SNAP_ID'].trim();
    if (candidate.length > 0) {
      return candidate;
    }
  }
  return DEFAULT_ZEKKO_SNAP_ID;
}

function isEip1193Provider(value: unknown): value is Eip1193Provider {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return typeof (value as { request?: unknown }).request === 'function';
}

function isEip6963ProviderDetail(value: unknown): value is Eip6963ProviderDetail {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const detail = value as { info?: unknown; provider?: unknown };
  if (typeof detail.info !== 'object' || detail.info === null) {
    return false;
  }
  const info = detail.info as { rdns?: unknown; name?: unknown };
  return (
    typeof info.rdns === 'string' &&
    typeof info.name === 'string' &&
    isEip1193Provider(detail.provider)
  );
}

/**
 * Returns `true` when an EIP-1193 provider belongs to a wallet known to set
 * `isMetaMask: true` for legacy compatibility (e.g. Phantom, Rabby, Trust).
 */
export function isImpersonatorProvider(provider: Eip1193Provider): boolean {
  return Boolean(
    provider.isPhantom ||
      provider.isRabby ||
      provider.isTrust ||
      provider.isTrustWallet ||
      provider.isCoinbaseWallet ||
      provider.isBraveWallet ||
      provider.isOkxWallet ||
      provider.isTokenPocket ||
      provider.isBitKeep
  );
}

function isMetaMaskRdns(rdns: string): boolean {
  return METAMASK_RDNS_VALUES.has(rdns.toLowerCase());
}

/**
 * Discover genuine MetaMask providers via EIP-6963 first, then `window.ethereum`
 * (`providers[]` array aware). Flask providers are sorted before standard MetaMask.
 */
export function discoverMetaMaskProviders(): DiscoveredMetaMaskProvider[] {
  if (typeof globalThis.window === 'undefined') {
    return [];
  }

  const win = globalThis.window as {
    ethereum?: unknown;
    addEventListener?: (type: string, listener: (event: Event) => void) => void;
    removeEventListener?: (type: string, listener: (event: Event) => void) => void;
    dispatchEvent?: (event: Event) => boolean;
  };

  const candidates: DiscoveredMetaMaskProvider[] = [];
  const seen = new Set<Eip1193Provider>();

  const pushCandidate = (entry: DiscoveredMetaMaskProvider): void => {
    if (seen.has(entry.provider)) {
      return;
    }
    seen.add(entry.provider);
    candidates.push(entry);
  };

  if (
    typeof win.addEventListener === 'function' &&
    typeof win.removeEventListener === 'function' &&
    typeof win.dispatchEvent === 'function' &&
    typeof Event === 'function'
  ) {
    const onAnnounce = (event: Event): void => {
      const detail = (event as { detail?: unknown }).detail;
      if (!isEip6963ProviderDetail(detail)) {
        return;
      }
      if (!isMetaMaskRdns(detail.info.rdns)) {
        return;
      }
      if (isImpersonatorProvider(detail.provider)) {
        return;
      }
      pushCandidate({
        provider: detail.provider,
        name: detail.info.name,
        rdns: detail.info.rdns,
      });
    };

    win.addEventListener('eip6963:announceProvider', onAnnounce);
    try {
      win.dispatchEvent(new Event('eip6963:requestProvider'));
    } catch {
      // Ignore synthetic event dispatch errors in restricted runtimes
    } finally {
      win.removeEventListener('eip6963:announceProvider', onAnnounce);
    }
  }

  const eth = win.ethereum;
  if (isEip1193Provider(eth)) {
    if (Array.isArray(eth.providers) && eth.providers.length > 0) {
      for (const entry of eth.providers) {
        if (
          isEip1193Provider(entry) &&
          entry.isMetaMask === true &&
          !isImpersonatorProvider(entry)
        ) {
          pushCandidate({ provider: entry });
        }
      }
    } else if (eth.isMetaMask === true && !isImpersonatorProvider(eth)) {
      pushCandidate({ provider: eth });
    }
  }

  candidates.sort((a, b) => {
    const aFlask = a.rdns?.toLowerCase() === 'io.metamask.flask' ? 0 : 1;
    const bFlask = b.rdns?.toLowerCase() === 'io.metamask.flask' ? 0 : 1;
    return aFlask - bFlask;
  });

  return candidates;
}

/** Return the preferred genuine MetaMask EIP-1193 provider, or `null` if unavailable. */
export function getMetaMaskProvider(): Eip1193Provider | null {
  return discoverMetaMaskProviders()[0]?.provider ?? null;
}

function extractErrorDetails(err: unknown): { code?: number; message: string } {
  if (err instanceof Error) {
    const maybeCode = (err as { code?: unknown }).code;
    return typeof maybeCode === 'number'
      ? { code: maybeCode, message: err.message }
      : { message: err.message };
  }
  if (typeof err === 'object' && err !== null) {
    const obj = err as { code?: unknown; message?: unknown };
    const code = typeof obj.code === 'number' ? obj.code : undefined;
    const message =
      typeof obj.message === 'string' && obj.message.trim().length > 0
        ? obj.message
        : 'MetaMask Snap request failed';
    return code !== undefined ? { code, message } : { message };
  }
  return { message: typeof err === 'string' && err.trim().length > 0 ? err : 'MetaMask Snap request failed' };
}

/** Map raw EIP-1193 / Snap RPC errors into actionable user-facing errors. */
export function mapMetaMaskSnapError(err: unknown, snapId: string): Error {
  const { code, message } = extractErrorDetails(err);
  const lower = message.toLowerCase();

  if (code === 4001 || lower.includes('user rejected')) {
    return new ZekkoSnapError('MetaMask request rejected by user.', 4001);
  }

  const isUnsupportedMethod =
    code === -32601 ||
    code === -32004 ||
    /wallet_(request|invoke|get)snaps.*not (supported|exist|found|available)/i.test(message) ||
    /method .* not (supported|found)/i.test(message) ||
    /does not exist/i.test(message) ||
    /snaps.*not enabled/i.test(message);

  if (isUnsupportedMethod) {
    return new ZekkoSnapError(METAMASK_FLASK_REQUIRED_MSG, code);
  }

  if (snapId.startsWith('local:')) {
    const isUnreachable =
      /failed to fetch|econnrefused|network ?error|unable to reach|fetch failed|could not fetch|cannot reach|connection refused|unreachable|timed? ?out/i.test(
        message
      );
    if (isUnreachable) {
      const url = snapId.slice('local:'.length);
      return new ZekkoSnapError(
        `Local Snap server not running at ${url}. Run 'cd packages/zekko-snap && npm run serve' or switch Snap ID.`,
        code
      );
    }
  }

  return err instanceof ZekkoSnapError ? err : new ZekkoSnapError(message, code);
}

/**
 * Probe installed MetaMask providers for Flask and Snaps API support without
 * throwing on standard MetaMask builds that do not implement `wallet_getSnaps`.
 */
export async function detectMetaMaskSnapSupport(): Promise<MetaMaskSnapDetection> {
  const candidates = discoverMetaMaskProviders();
  if (candidates.length === 0) {
    return {
      hasMetaMask: false,
      supportsSnaps: false,
      isFlask: false,
      providerName: null,
    };
  }

  let fallback: MetaMaskSnapDetection | null = null;

  for (const candidate of candidates) {
    let isFlask = candidate.rdns?.toLowerCase() === 'io.metamask.flask';
    try {
      const version = await candidate.provider.request<unknown>({
        method: 'web3_clientVersion',
      });
      if (typeof version === 'string' && version.toLowerCase().includes('flask')) {
        isFlask = true;
      }
    } catch {
      // Some MetaMask configurations restrict or omit web3_clientVersion
    }

    let supportsSnaps = false;
    try {
      const snaps = await candidate.provider.request<unknown>({
        method: 'wallet_getSnaps',
      });
      if (typeof snaps === 'object' && snaps !== null) {
        supportsSnaps = true;
      }
    } catch {
      supportsSnaps = false;
    }

    const result: MetaMaskSnapDetection = {
      hasMetaMask: true,
      supportsSnaps,
      isFlask,
      providerName: candidate.name ?? (isFlask ? 'MetaMask Flask' : 'MetaMask'),
    };

    if (isFlask || supportsSnaps) {
      return result;
    }
    if (fallback === null) {
      fallback = result;
    }
  }

  return (
    fallback ?? {
      hasMetaMask: false,
      supportsSnaps: false,
      isFlask: false,
      providerName: null,
    }
  );
}

function resolveSnapId(snapId?: string): string {
  const trimmed = snapId?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : getDefaultSnapId();
}

function requireMetaMaskProvider(): Eip1193Provider {
  const provider = getMetaMaskProvider();
  if (!provider) {
    throw new ZekkoSnapError(
      'MetaMask extension is not detected. Install MetaMask Flask to connect the Zekko Snap.'
    );
  }
  return provider;
}

/**
 * Request installation / permission for the Zekko MetaMask Snap via `wallet_requestSnaps`.
 */
export async function requestZekkoSnap(
  snapId?: string
): Promise<Record<string, unknown>> {
  const targetSnapId = resolveSnapId(snapId);
  const provider = requireMetaMaskProvider();
  try {
    const response = await provider.request<unknown>({
      method: 'wallet_requestSnaps',
      params: { [targetSnapId]: {} },
    });
    if (typeof response === 'object' && response !== null) {
      return response as Record<string, unknown>;
    }
    return {};
  } catch (err) {
    throw mapMetaMaskSnapError(err, targetSnapId);
  }
}

/**
 * Invoke an RPC method on the Zekko MetaMask Snap via `wallet_invokeSnap`.
 */
export async function invokeZekkoSnap<T = unknown>(
  method: string,
  params?: Record<string, unknown>,
  snapId?: string
): Promise<T> {
  const targetSnapId = resolveSnapId(snapId);
  const provider = requireMetaMaskProvider();
  try {
    return await provider.request<T>({
      method: 'wallet_invokeSnap',
      params: {
        snapId: targetSnapId,
        request: params !== undefined ? { method, params } : { method },
      },
    });
  } catch (err) {
    throw mapMetaMaskSnapError(err, targetSnapId);
  }
}

/** Fetch the active post-quantum hybrid account derived by `@zekko/snap`. */
export async function getSnapAccount(
  scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
  snapId?: string
): Promise<SnapAccountResponse> {
  return invokeZekkoSnap<SnapAccountResponse>('zekko_getAccount', { scheme }, snapId);
}

/** Read the currently active network config stored inside `@zekko/snap`. */
export async function getSnapNetwork(snapId?: string): Promise<ZekkoSnapNetworkConfig> {
  return invokeZekkoSnap<ZekkoSnapNetworkConfig>('zekko_getNetwork', {}, snapId);
}

/** Register or switch a Zekko network inside `@zekko/snap` (triggers MetaMask popup). */
export async function addNetworkToSnap(
  network: ZekkoSnapNetworkConfig,
  snapId?: string
): Promise<SnapAddNetworkResponse> {
  const params: Record<string, unknown> = {
    chainId: network.chainId,
    chainName: network.chainName,
    rpcUrl: network.rpcUrl,
    ...(network.explorerUrl !== undefined ? { explorerUrl: network.explorerUrl } : {}),
  };
  return invokeZekkoSnap<SnapAddNetworkResponse>('zekko_addNetwork', params, snapId);
}

/** Sign a domain-separated payload inside `@zekko/snap` (triggers MetaMask popup). */
export async function signEnvelopeWithSnap(
  domain: string,
  payload: string,
  scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
  snapId?: string
): Promise<SnapSignEnvelopeResponse> {
  return invokeZekkoSnap<SnapSignEnvelopeResponse>(
    'zekko_signEnvelope',
    { domain, payload, scheme },
    snapId
  );
}

/** Verify a `HybridEnvelope` inside `@zekko/snap`. */
export async function verifyEnvelopeWithSnap(
  envelope: HybridEnvelope,
  snapId?: string
): Promise<SnapVerifyEnvelopeResponse> {
  return invokeZekkoSnap<SnapVerifyEnvelopeResponse>(
    'zekko_verifyEnvelope',
    { envelope },
    snapId
  );
}

/** Normalize a string scheme into a supported `TestnetHybridScheme`. */
export function resolveHybridScheme(scheme: string | undefined): TestnetHybridScheme {
  if (scheme && SUPPORTED_HYBRID_SCHEMES.has(scheme as TestnetHybridScheme)) {
    return scheme as TestnetHybridScheme;
  }
  return ZEKKO_DEFAULT_SCHEME;
}

/** Strip Snap-specific key material metadata into a canonical `ZekkoAccount`. */
export function toZekkoAccount(snapAccount: SnapAccountResponse): ZekkoAccount {
  return {
    address: snapAccount.address,
    scheme: snapAccount.scheme,
    keyIdHex: snapAccount.keyIdHex,
    ...(snapAccount.ethAddress !== undefined
      ? { ethAddress: snapAccount.ethAddress }
      : {}),
  };
}

/** Select the concrete wallet target for `addTestnetToWallet()`. */
export function resolveAddNetworkTarget(
  requested: AddNetworkTarget,
  state: {
    mode: WalletMode;
    hasExtension: boolean;
    hasMetaMask: boolean;
    hasMetaMaskSnaps: boolean;
  }
): 'metamask-snap' | 'extension' | 'web-vault' {
  if (requested !== 'auto') {
    return requested;
  }
  if (state.mode !== null) {
    return state.mode;
  }
  if (state.hasExtension) {
    return 'extension';
  }
  if (state.hasMetaMaskSnaps || state.hasMetaMask) {
    return 'metamask-snap';
  }
  return 'web-vault';
}
