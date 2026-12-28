// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * `@zekko/provider` — Unified `window.zekko` wallet connector, typed testnet RPC/WS
 * client, canonical `zk1...` Bech32m address & BigInt asset helpers, local AES-256-GCM
 * browser Web Vault, and React `<ZekkoProvider>` / `useZekko()`.
 */

export * from './types.js';
export * from './address.js';
export * from './mnemonic.js';
export * from './faucetCooldown.js';
export * from './liveSync.js';
export * from './rpcClient.js';
export * from './webVault.js';
export * from './metamaskSnap.js';
export {
  detectZekkoExtension,
  ZekkoProvider,
  useZekko,
  type AddTestnetOptions,
  type SendSwapParams,
  type SendTransferParams,
  type ZekkoContextValue,
  type ZekkoProviderProps,
} from './react.js';
