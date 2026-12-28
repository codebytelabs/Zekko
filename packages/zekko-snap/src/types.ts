// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Shared types and constants for the Zekko Post-Quantum MetaMask Snap (`@zekko/snap`).
 * Matches `packages/pq-sdk` and `packages/zekko-provider` wire formats byte-for-byte.
 */

/** Post-quantum hybrid signature schemes supported on `zekko-testnet-2`. */
export type TestnetHybridScheme =
  | 'hybrid-ed25519-mldsa65'
  | 'hybrid-secp256k1-mldsa65'
  | 'hybrid-ed25519-mldsa87'
  | 'hybrid-secp256k1-mldsa87';

/** Default post-quantum hybrid signature scheme. */
export const DEFAULT_HYBRID_SCHEME: TestnetHybridScheme = 'hybrid-ed25519-mldsa65';

/** All allowed testnet hybrid schemes. */
export const SUPPORTED_HYBRID_SCHEMES: readonly TestnetHybridScheme[] = [
  'hybrid-ed25519-mldsa65',
  'hybrid-secp256k1-mldsa65',
  'hybrid-ed25519-mldsa87',
  'hybrid-secp256k1-mldsa87',
] as const;

/** Human-readable labels for each supported hybrid scheme. */
export const SCHEME_DISPLAY_LABELS: Readonly<Record<TestnetHybridScheme, string>> = {
  'hybrid-ed25519-mldsa65': 'Ed25519 + ML-DSA-65 (FIPS 204)',
  'hybrid-secp256k1-mldsa65': 'secp256k1 + ML-DSA-65 (FIPS 204)',
  'hybrid-ed25519-mldsa87': 'Ed25519 + ML-DSA-87 (FIPS 204)',
  'hybrid-secp256k1-mldsa87': 'secp256k1 + ML-DSA-87 (FIPS 204)',
};

/** Domain separation salt prefix used with `snap_getEntropy`. */
export const ENTROPY_SALT_PREFIX = 'zekko-pq-v1:';

/** Default Zekko public testnet configuration. */
export const DEFAULT_NETWORK_CONFIG: ZekkoNetworkConfig = {
  chainId: 'zekko-testnet-2',
  chainName: 'Zekko PQ Public Testnet 2',
  rpcUrl: 'https://testnet-rpc.zekko.network',
  explorerUrl: 'https://explorer.zekko.network',
};

/** Domain separation constants matching `packages/zekko-provider`. */
export const ZEKKO_TX_DOMAIN = 'zekko-testnet-2:tx:v1';
export const ZEKKO_SWAP_DOMAIN = 'zekko-testnet-2:swap:v1';
export const ZEKKO_FAUCET_DOMAIN = 'zekko-testnet-2:faucet:v1';

/** Decimal precision per supported testnet asset. */
export const ASSET_DECIMALS: Readonly<Record<string, number>> = {
  ZKO: 18,
  USDC: 6,
  WBTC: 8,
};

/** Limits enforced on RPC inputs before invoking dialogs or WASM. */
export const MAX_CHAIN_ID_LEN = 64;
export const MAX_CHAIN_NAME_LEN = 128;
export const MAX_URL_LEN = 512;
export const MAX_DOMAIN_LEN = 128;
export const MAX_PAYLOAD_BYTES = 65_536;

/** Canonical `ZEKKO_ENV_V1` hybrid signature envelope matching `@zekko/pq-sdk`. */
export interface HybridEnvelope {
  version: number;
  scheme: string;
  domain: string;
  payload: number[];
  classical_pk: number[];
  pq_pk: number[];
  classical_sig: number[];
  pq_sig: number[];
}

/** Configured Zekko network persisted in Snap state. */
export interface ZekkoNetworkConfig {
  chainId: string;
  chainName: string;
  rpcUrl: string;
  explorerUrl?: string;
}

/** Persisted unencrypted Snap state (`snap_manageState` with `encrypted: false`). */
export interface SnapState {
  network?: ZekkoNetworkConfig;
}

/** Public account result returned by `zekko_getAccount` (never contains private material). */
export interface ZekkoAccountResponse {
  address: string;
  scheme: TestnetHybridScheme;
  keyIdHex: string;
  classicalPkHex: string;
  pqPkHex: string;
  ethAddress?: string;
  network: ZekkoNetworkConfig;
}

/** Result returned by `zekko_addNetwork`. */
export interface AddNetworkResponse {
  added: true;
  network: ZekkoNetworkConfig;
}

/** Result returned by `zekko_signEnvelope`. */
export interface SignEnvelopeResponse {
  envelope: HybridEnvelope;
  address: string;
  scheme: TestnetHybridScheme;
}

/** Result returned by `zekko_verifyEnvelope`. */
export interface VerifyEnvelopeResponse {
  valid: boolean;
}

/** Raw keypair returned internally from WASM (discarded immediately after signing/derivation). */
export interface InternalWasmKeypair {
  scheme: TestnetHybridScheme;
  classicalPkHex: string;
  pqPkHex: string;
  classicalSkHex: string;
  pqSkHex: string;
  keyIdHex: string;
  ethAddress?: string;
}

/** Parsed human-readable summary of a signing payload for MetaMask confirmation dialogs. */
export interface ParsedPayloadSummary {
  action: 'Transfer' | 'Swap' | 'Message';
  chainId?: string;
  targetLabel?: string;
  targetValue?: string;
  amountLabel?: string;
  amountValue?: string;
  feeValue?: string;
  nonceValue?: string;
  rawPreview: string;
}
