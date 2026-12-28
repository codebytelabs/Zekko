// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Canonical types, network constants, and wire DTOs for `zekko-testnet-2`
 * and the `window.zekko` wallet connector standard.
 */

import type { CryptoScheme, HybridEnvelope } from '@zekko/pq-sdk';

export type { CryptoScheme, HybridEnvelope };

/** Canonical chain identifier for the Zekko Public PQ Testnet. */
export const ZEKKO_CHAIN_ID = 'zekko-testnet-2';

/** Human-readable network name. */
export const ZEKKO_CHAIN_NAME = 'Zekko PQ Public Testnet 2';

/** Domain separation string for transfer intents. */
export const ZEKKO_TX_DOMAIN = 'zekko-testnet-2:tx:v1';

/** Domain separation string for AMM swap intents. */
export const ZEKKO_SWAP_DOMAIN = 'zekko-testnet-2:swap:v1';

/** Domain separation string for faucet attestation envelopes. */
export const ZEKKO_FAUCET_DOMAIN = 'zekko-testnet-2:faucet:v1';

/** Default post-quantum hybrid signature scheme used on testnet. */
export const ZEKKO_DEFAULT_SCHEME: TestnetHybridScheme = 'hybrid-ed25519-mldsa65';

/** Minimum required transaction fee in base units (`0.001 ZKO` = `10^15 zek`). */
export const ZEKKO_MIN_TX_FEE_ZEK = 1_000_000_000_000_000n;

/** Maximum ZKO supply cap in whole ZKO (`21,000,000,000,000`). */
export const ZEKKO_MAX_SUPPLY_ZKO = 21_000_000_000_000n;

/** Native testnet currency metadata. */
export const ZEKKO_NATIVE_CURRENCY = {
  name: 'Testnet Zekko',
  symbol: 'ZKO',
  decimals: 18,
} as const;

/** Post-quantum hybrid signature schemes supported by the Web Vault and Testnet. */
export type TestnetHybridScheme =
  | 'hybrid-ed25519-mldsa65'
  | 'hybrid-secp256k1-mldsa65'
  | 'hybrid-ed25519-mldsa87'
  | 'hybrid-secp256k1-mldsa87';

/** Supported testnet asset symbols. */
export type TestnetAsset = 'ZKO' | 'USDC' | 'WBTC';

/** Decimal precision per supported testnet asset. */
export const ASSET_DECIMALS: Readonly<Record<TestnetAsset, number>> = {
  ZKO: 18,
  USDC: 6,
  WBTC: 8,
};

/** Canonical JSON transfer intent signed inside a client `HybridEnvelope`. */
export interface TransferIntent {
  chain_id: string;
  from: string;
  to: string;
  asset: TestnetAsset;
  amount: string;
  fee_zek: string;
  nonce: number;
  expires_at_unix: number;
}

/** Canonical JSON AMM swap intent signed inside a client `HybridEnvelope`. */
export interface SwapIntent {
  chain_id: string;
  from: string;
  pool_id: string;
  token_in: TestnetAsset;
  amount_in: string;
  min_amount_out: string;
  fee_zek: string;
  nonce: number;
  expires_at_unix: number;
}

/** Swap execution metadata attached to AMM swap transactions. */
export interface SwapSummary {
  pool_id: string;
  token_in: string;
  amount_in: string;
  token_out: string;
  amount_out: string;
  fee_amount: string;
}

/** Explorer-visible transaction record returned by `zekko-testnet-node`. */
export interface TxRecord {
  tx_id: string;
  tx_type: 'transfer' | 'faucet' | 'swap' | string;
  status: 'pending' | 'confirmed' | string;
  block_height: number | null;
  timestamp_unix: number;
  from: string;
  to: string;
  asset: string;
  amount: string;
  fee_zek: string;
  nonce: number;
  scheme: string;
  pq_verified: boolean;
  classical_pk_bytes: number;
  pq_pk_bytes: number;
  classical_sig_bytes: number;
  pq_sig_bytes: number;
  envelope: HybridEnvelope;
  swap_details: SwapSummary | null;
}

/** Health response returned by `GET /health`. */
export interface HealthResponse {
  status: string;
  chain_id: string;
  height: number;
  uptime_secs: number;
  version: string;
}

/** Network-wide chain summary returned by `GET /v1/info` and `zekko_chainInfo`. */
export interface ChainInfo {
  chain_id: string;
  chain_name: string;
  genesis_hash?: string;
  role?: 'leader' | 'follower' | string;
  follow_url?: string;
  height: number;
  state_root: string;
  total_issued_zek: string;
  max_supply_zek: string;
  total_txs: number;
  pq_verified_txs: number;
  avg_block_time_ms: number;
  mempool_depth: number;
  faucet_treasury_zek: string;
}

/** Block header summary returned by `GET /v1/blocks`. */
export interface BlockSummary {
  height: number;
  hash: string;
  prev_hash: string;
  state_root: string;
  timestamp_unix: number;
  tx_count: number;
  pq_tx_count: number;
  block_reward_zek: string;
}

/** Full block detail including ordered `TxRecord[]`. */
export interface BlockDetail extends BlockSummary {
  txs: TxRecord[];
}

/** Paginated list of block summaries. */
export interface BlocksPage {
  blocks: BlockSummary[];
  next_cursor: number | null;
  height: number;
}

/** Recent transactions payload. */
export interface TxsPage {
  txs: TxRecord[];
  total_txs: number;
}

/** Per-asset account balance map (decimal strings in base units). */
export interface AddressBalances {
  ZKO: string;
  USDC: string;
  WBTC: string;
}

/** Account portfolio and transaction history returned by `GET /v1/address/:addr`. */
export interface AddressSummary {
  address: string;
  nonce: number;
  balances: AddressBalances;
  tx_count: number;
  txs: TxRecord[];
  /** Mempool transactions touching this address (status `pending`). */
  pending_txs?: TxRecord[];
  pending_count?: number;
}

/** Scope of a faucet rate limit (HTTP 429). */
export type RateLimitScope = 'address' | 'ip';

/** Category of a submitted transaction tracked while confirming. */
export type PendingTxKind = 'faucet' | 'transfer' | 'swap' | 'other';

/** Lifecycle status for a tracked transaction. */
export type TxTrackStatus = 'pending' | 'confirmed' | 'unknown';

/** Active in-flight transaction entry exposed by `<ZekkoProvider>`. */
export interface PendingTxEntry {
  readonly txId: string;
  readonly kind: PendingTxKind;
  readonly since: number;
}

/** Most recently confirmed tracked transaction metadata. */
export interface ConfirmedTxRecord {
  readonly txId: string;
  readonly kind: PendingTxKind;
  readonly blockHeight: number | null;
  readonly confirmedAt: number;
  readonly tx?: TxRecord;
}

/** Outcome returned by `trackTx()`. */
export interface TxTrackResult {
  readonly txId: string;
  readonly status: TxTrackStatus;
  readonly blockHeight: number | null;
  readonly tx?: TxRecord;
}

/** Response returned on accepted transaction or swap submission. */
export interface SubmitTxResponse {
  tx_id: string;
  status: string;
  quoted_amount_out?: string;
}

/** Faucet drip response returned by `POST /v1/faucet`. */
export interface FaucetResponse {
  tx_id: string;
  height_hint?: number;
  amounts: {
    ZKO: string;
    USDC: string;
  };
  next_allowed_unix?: number;
}

/** Constant-product AMM liquidity pool state returned by `GET /v1/pools`. */
export interface AmmPoolState {
  pool_id: string;
  token_a: string;
  token_b: string;
  reserve_a: string;
  reserve_b: string;
  fee_bps: number;
  volume_a: string;
  swap_count: number;
  spot_price_b_per_a?: string;
  spot_price_a_per_b?: string;
}

/** Deterministic swap quote returned by `GET /v1/swap/quote`. */
export interface SwapQuoteResponse {
  pool_id: string;
  token_in: string;
  token_out: string;
  amount_in: string;
  amount_out: string;
  price_impact_bps: number;
  fee_amount: string;
  min_amount_out_1pct: string;
  fee_bps?: number;
  reserve_in?: string;
  reserve_out?: string;
}

/** Node telemetry metrics returned by `GET /metrics`. */
export interface NodeMetrics {
  height: number;
  uptime_secs: number;
  uptime_seconds?: number;
  mempool_depth: number;
  total_txs: number;
  pq_verified_txs: number;
  avg_block_time_ms?: number;
  total_issued_zek?: string;
  max_supply_zek?: string;
  faucet_treasury_zek?: string;
  faucet_treasury_zko?: string;
  pools?: AmmPoolState[];
  raw?: string;
}

/** Live WebSocket push event from `GET /ws`. */
export type WsEvent =
  | { type: 'block'; data: BlockSummary }
  | { type: 'tx'; data: TxRecord };

/** WebSocket connection status updates. */
export type WsConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

/** Configurable RPC network preset. */
export interface RpcPreset {
  id: string;
  name: string;
  rpcUrl: string;
  wsUrl: string;
  isDefault?: boolean;
}

/** Latency and chain verification result from `pingRpc()`. */
export interface RpcPingResult {
  rpcUrl: string;
  ok: boolean;
  latencyMs: number;
  chainId?: string;
  height?: number;
  error?: string;
}

/** Health probe status for the active RPC endpoint (`GET /v1/info`). */
export type RpcHealthStatus = 'checking' | 'live' | 'stale' | 'unavailable';

/** Active RPC endpoint health snapshot exposed by `<ZekkoProvider>`. */
export interface RpcEndpointState {
  readonly rpcUrl: string;
  readonly status: RpcHealthStatus;
  readonly info: ChainInfo | null;
  readonly latencyMs: number | null;
  /** Unix epoch milliseconds when the last valid sample was observed. */
  readonly lastCheckedAt: number | null;
  /** Consecutive probe failures since the last valid sample (or endpoint switch). */
  readonly consecutiveFailures: number;
  /** True when the endpoint returned a chain_id different from the expected chain ID. */
  readonly chainIdMismatch: boolean;
  /** Latest probe error message, if any. */
  readonly error: string | null;
}

/** Read lifecycle status for the active account's balances. */
export type BalanceReadStatus = 'idle' | 'loading' | 'fresh' | 'updating' | 'error';

/** Deduplicated confirmation announcement for a single transaction ID. */
export interface TxConfirmationAnnouncement {
  readonly txId: string;
  readonly kind: PendingTxKind;
  readonly blockHeight: number | null;
  readonly message: string;
}

/** Public Zekko account descriptor exposed by `window.zekko` and `ZekkoWebVault`. */
export interface ZekkoAccount {
  address: string;
  scheme: string;
  keyIdHex: string;
  ethAddress?: string;
  /** Optional local display label chosen when creating or restoring the wallet. */
  label?: string;
}

/** Standard RPC methods supported by `window.zekko`. */
export type ZekkoRpcMethod =
  | 'zekko_requestAccounts'
  | 'zekko_accounts'
  | 'zekko_chainId'
  | 'zekko_signEnvelope'
  | 'zekko_switchRpc';

/** Events emitted by `window.zekko`. */
export type ZekkoProviderEvent = 'accountsChanged' | 'chainChanged' | 'disconnect';

/** Standardized EIP-1193/6963-style `window.zekko` injected provider interface. */
export interface ZekkoInjectedProvider {
  readonly isZekko: true;
  readonly version: '1.0.0';
  request<T = unknown>(args: {
    method: ZekkoRpcMethod;
    params?: unknown[] | Record<string, unknown>;
  }): Promise<T>;
  on(event: ZekkoProviderEvent, handler: (...args: unknown[]) => void): void;
  removeListener(event: string, handler: (...args: unknown[]) => void): void;
}

/** Active wallet connection mode in `<ZekkoProvider>`. */
export type WalletMode = 'extension' | 'metamask-snap' | 'web-vault' | null;

/** Network configuration registered inside the Zekko MetaMask Snap. */
export interface ZekkoSnapNetworkConfig {
  chainId: string;
  chainName: string;
  rpcUrl: string;
  explorerUrl?: string;
}

/** Detection result returned by `detectMetaMaskSnapSupport()`. */
export interface MetaMaskSnapDetection {
  hasMetaMask: boolean;
  supportsSnaps: boolean;
  isFlask: boolean;
  providerName: string | null;
}

/** Wallet target accepted by `addTestnetToWallet()`. */
export type AddNetworkTarget = 'auto' | 'metamask-snap' | 'extension' | 'web-vault';

/** Outcome returned by `addTestnetToWallet()`. */
export interface AddNetworkResult {
  target: 'metamask-snap' | 'extension' | 'web-vault';
  added: boolean;
  connected: boolean;
  account: ZekkoAccount | null;
  rpcUrl: string;
  message: string;
}

declare global {
  interface Window {
    zekko?: ZekkoInjectedProvider;
  }
}
