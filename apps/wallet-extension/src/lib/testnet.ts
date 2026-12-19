// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Canonical `zk1...` address derivation, RPC endpoint persistence,
 * and Explorer URL helpers backed by `@zekko/provider`.
 */

import {
  DEFAULT_RPC_PRESETS,
  ZekkoRpcClient,
  formatAssetAmount,
  isValidZkAddress,
  keyIdHexToZkAddress,
  normalizeRpcUrl,
  parseAssetAmount,
  type RpcPreset,
  type TestnetAsset,
  type ZekkoAccount,
  ZEKKO_CHAIN_ID,
  ZEKKO_MIN_TX_FEE_ZEK,
  ZEKKO_TX_DOMAIN,
} from '@zekko/provider';
import type { DecryptedWallet } from './wallet';

export {
  DEFAULT_RPC_PRESETS,
  ZekkoRpcClient,
  formatAssetAmount,
  isValidZkAddress,
  keyIdHexToZkAddress,
  parseAssetAmount,
  ZEKKO_CHAIN_ID,
  ZEKKO_MIN_TX_FEE_ZEK,
  ZEKKO_TX_DOMAIN,
};
export type { RpcPreset, TestnetAsset, ZekkoAccount };

export const RPC_CONFIG_STORAGE_KEY = 'zekko_rpc_config';
export const PUBLIC_EXPLORER_BASE = 'https://zekko.network';
export const LOCAL_EXPLORER_BASE = 'http://localhost:3000';

export interface StoredRpcConfig {
  presetId: string;
  rpcUrl: string;
}

/** Derive the canonical `zk1...` Bech32m address from a decrypted wallet's 32-byte `keyIdHex`. */
export function getZkAddress(wallet: Pick<DecryptedWallet, 'keyIdHex'>): string {
  return keyIdHexToZkAddress(wallet.keyIdHex);
}

/** Build the public `ZekkoAccount` descriptor (zero secret fields). */
export function toPublicZekkoAccount(wallet: DecryptedWallet): ZekkoAccount {
  const account: ZekkoAccount = {
    address: getZkAddress(wallet),
    scheme: wallet.scheme,
    keyIdHex: wallet.keyIdHex,
  };
  if (wallet.ethAddress) {
    account.ethAddress = wallet.ethAddress;
  }
  return account;
}

/** Validate an RPC endpoint URL (HTTPS anywhere, or HTTP strictly on localhost / 127.0.0.1). */
export function isAllowedRpcUrl(rawUrl: string): boolean {
  try {
    const normalized = normalizeRpcUrl(rawUrl);
    const parsed = new URL(normalized);
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (parsed.protocol === 'http:') {
      return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    }
    return false;
  } catch {
    return false;
  }
}

/** Resolve default RPC config pointing to Zekko Public Testnet. */
export function getDefaultRpcConfig(): StoredRpcConfig {
  const def = DEFAULT_RPC_PRESETS[0];
  return {
    presetId: def?.id ?? 'zekko-public-testnet',
    rpcUrl: def?.rpcUrl ?? 'https://testnet-rpc.zekko.network',
  };
}

/** Load active RPC config from `chrome.storage.local` (falls back to default if unset/invalid). */
export function loadRpcConfig(): Promise<StoredRpcConfig> {
  const fallback = getDefaultRpcConfig();
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return Promise.resolve(fallback);
  }
  return new Promise((resolve) => {
    chrome.storage.local.get([RPC_CONFIG_STORAGE_KEY], (res) => {
      const saved = res[RPC_CONFIG_STORAGE_KEY] as Partial<StoredRpcConfig> | undefined;
      if (
        saved &&
        typeof saved.rpcUrl === 'string' &&
        isAllowedRpcUrl(saved.rpcUrl)
      ) {
        resolve({
          presetId: typeof saved.presetId === 'string' ? saved.presetId : 'custom',
          rpcUrl: normalizeRpcUrl(saved.rpcUrl),
        });
        return;
      }
      resolve(fallback);
    });
  });
}

/** Persist active RPC config to `chrome.storage.local`. */
export function saveRpcConfig(config: StoredRpcConfig): Promise<void> {
  if (!isAllowedRpcUrl(config.rpcUrl)) {
    return Promise.reject(
      new Error('RPC URL must use HTTPS, or HTTP on localhost / 127.0.0.1')
    );
  }
  const clean: StoredRpcConfig = {
    presetId: config.presetId,
    rpcUrl: normalizeRpcUrl(config.rpcUrl),
  };
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    chrome.storage.local.set({ [RPC_CONFIG_STORAGE_KEY]: clean }, () => {
      if (chrome.runtime?.lastError) {
        reject(chrome.runtime.lastError);
      } else {
        resolve();
      }
    });
  });
}

/** Build the clickable Block Explorer transaction URL for the active RPC network. */
export function getExplorerTxUrl(rpcUrl: string, txId: string): string {
  const cleanTx = encodeURIComponent(txId.trim());
  try {
    const parsed = new URL(rpcUrl);
    const isLocal = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    const base = isLocal ? LOCAL_EXPLORER_BASE : PUBLIC_EXPLORER_BASE;
    return `${base}/explorer/tx/${cleanTx}`;
  } catch {
    return `${PUBLIC_EXPLORER_BASE}/explorer/tx/${cleanTx}`;
  }
}
