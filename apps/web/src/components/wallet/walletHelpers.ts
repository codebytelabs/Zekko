// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  ASSET_DECIMALS,
  type TestnetAsset,
  type TestnetHybridScheme,
} from '@zekko/provider';

export interface HybridSchemeOption {
  readonly value: TestnetHybridScheme;
  readonly label: string;
  readonly shortLabel: string;
  readonly detail: string;
  readonly nistLevel: string;
}

export const HYBRID_SCHEME_OPTIONS: readonly HybridSchemeOption[] = [
  {
    value: 'hybrid-ed25519-mldsa65',
    label: 'Ed25519 + ML-DSA-65 (Recommended)',
    shortLabel: 'Ed25519 + ML-DSA-65',
    detail: 'NIST Cat 3, 1,984 B public key, 3,373 B hybrid signature',
    nistLevel: 'Cat 3',
  },
  {
    value: 'hybrid-secp256k1-mldsa65',
    label: 'secp256k1 + ML-DSA-65 (EVM-Compatible)',
    shortLabel: 'secp256k1 + ML-DSA-65',
    detail: 'Derives 0x EVM address + zk1 address, 3,373 B signature',
    nistLevel: 'Cat 3',
  },
  {
    value: 'hybrid-ed25519-mldsa87',
    label: 'Ed25519 + ML-DSA-87 (Cat 5 Maximum)',
    shortLabel: 'Ed25519 + ML-DSA-87',
    detail: 'NIST Cat 5, 2,624 B public key, 4,691 B hybrid signature',
    nistLevel: 'Cat 5',
  },
  {
    value: 'hybrid-secp256k1-mldsa87',
    label: 'secp256k1 + ML-DSA-87 (EVM Cat 5)',
    shortLabel: 'secp256k1 + ML-DSA-87',
    detail: 'NIST Cat 5 with secp256k1 EVM key binding',
    nistLevel: 'Cat 5',
  },
];

export const TESTNET_ASSET_OPTIONS: readonly {
  readonly symbol: TestnetAsset;
  readonly name: string;
  readonly maxDisplayDecimals: number;
}[] = [
  { symbol: 'tZKO', name: 'Testnet Zekko', maxDisplayDecimals: 6 },
  { symbol: 'tUSDC', name: 'Testnet USD Coin', maxDisplayDecimals: 2 },
  { symbol: 'tWBTC', name: 'Testnet Wrapped Bitcoin', maxDisplayDecimals: 8 },
];

/**
 * Generate a fresh 32-byte cryptographically random recovery seed as 64 lowercase hex chars.
 * Uses WebCrypto `crypto.getRandomValues`; never logged or transmitted.
 */
export function generateRandomSeedHex(): string {
  if (
    typeof globalThis.crypto === 'undefined' ||
    typeof globalThis.crypto.getRandomValues !== 'function'
  ) {
    throw new Error('Secure WebCrypto randomness is unavailable in this browser.');
  }
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte !== undefined) {
      hex += byte.toString(16).padStart(2, '0');
    }
  }
  return hex;
}

/**
 * Insert comma thousand separators into a decimal string produced by `formatAssetAmount`.
 * Uses pure string operations (zero floating-point rounding).
 */
export function formatGroupedDecimal(value: string): string {
  const parts = value.split('.');
  const intPart = parts[0] ?? '0';
  const fracPart = parts[1];
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fracPart !== undefined && fracPart.length > 0
    ? `${grouped}.${fracPart}`
    : grouped;
}

/**
 * Convert integer base units to an exact editable decimal string for `Max` inputs.
 */
export function baseUnitsToInputString(
  baseUnits: bigint,
  asset: TestnetAsset
): string {
  if (baseUnits <= 0n) return '0';
  const decimals = ASSET_DECIMALS[asset];
  const divisor = 10n ** BigInt(decimals);
  const whole = baseUnits / divisor;
  const frac = baseUnits % divisor;
  if (frac === 0n) return whole.toString();
  const fracStr = frac.toString().padStart(decimals, '0').replace(/0+$/, '');
  return fracStr.length > 0 ? `${whole.toString()}.${fracStr}` : whole.toString();
}

/**
 * Format a countdown duration in seconds as `mm:ss` (or `hh:mm:ss` for >= 1 hour).
 */
export function formatCooldownTimer(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Truncate a hex string (tx ID, hash, or EVM address) cleanly for table cells.
 */
export function shortenHex(value: string, head = 10, tail = 8): string {
  const trimmed = value.trim();
  if (trimmed.length <= head + tail + 3) {
    return trimmed;
  }
  return `${trimmed.slice(0, head)}...${trimmed.slice(-tail)}`;
}

/**
 * Format a Unix timestamp (seconds) into a compact human-readable string.
 */
export function formatTimestamp(unixSecs: number): string {
  if (!Number.isFinite(unixSecs) || unixSecs <= 0) {
    return 'Pending';
  }
  const date = new Date(unixSecs * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  const seconds = String(date.getUTCSeconds()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds} UTC`;
}

/**
 * Safely parse an unsigned decimal base-unit string into BigInt, returning `0n` on invalid input.
 */
export function safeParseBigInt(raw: string | undefined): bigint {
  if (!raw) return 0n;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0n;
  try {
    return BigInt(trimmed);
  } catch {
    return 0n;
  }
}

/**
 * Check whether a string looks like a known `TestnetAsset`.
 */
export function isTestnetAsset(value: string): value is TestnetAsset {
  return value === 'tZKO' || value === 'tUSDC' || value === 'tWBTC';
}
