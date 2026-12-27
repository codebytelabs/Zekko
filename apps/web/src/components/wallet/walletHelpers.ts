// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  ASSET_DECIMALS,
  countCodePoints,
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  type TestnetAsset,
  type TestnetHybridScheme,
} from '@zekko/provider';

export interface HybridSchemeOption {
  readonly value: TestnetHybridScheme;
  readonly label: string;
  readonly plainDescription: string;
  readonly technicalLabel: string;
  readonly technicalDetail: string;
  readonly publicKeyBytes: string;
  readonly signatureBytes: string;
}

export const HYBRID_SCHEME_OPTIONS: readonly HybridSchemeOption[] = [
  {
    value: 'hybrid-ed25519-mldsa65',
    label: 'Standard (recommended)',
    plainDescription: 'Balanced post-quantum account for everyday testnet use.',
    technicalLabel: 'Ed25519 + ML-DSA-65',
    technicalDetail: '1,984 B public key, 3,373 B hybrid signature',
    publicKeyBytes: '1,984 B',
    signatureBytes: '3,373 B',
  },
  {
    value: 'hybrid-ed25519-mldsa87',
    label: 'Maximum security, larger signatures (ML-DSA-87)',
    plainDescription: 'Larger post-quantum signatures; higher transaction size.',
    technicalLabel: 'Ed25519 + ML-DSA-87',
    technicalDetail: '2,624 B public key, 4,691 B hybrid signature',
    publicKeyBytes: '2,624 B',
    signatureBytes: '4,691 B',
  },
  {
    value: 'hybrid-secp256k1-mldsa65',
    label: 'Ethereum-style key (experimental, does not work in MetaMask)',
    plainDescription:
      'Also derives a companion 0x identifier. Zekko is not an Ethereum chain and MetaMask cannot sign ML-DSA.',
    technicalLabel: 'secp256k1 + ML-DSA-65',
    technicalDetail: '1,985 B public key, 3,373 B hybrid signature, companion 0x hash',
    publicKeyBytes: '1,985 B',
    signatureBytes: '3,373 B',
  },
  {
    value: 'hybrid-secp256k1-mldsa87',
    label:
      'Ethereum-style key, maximum security (experimental, does not work in MetaMask)',
    plainDescription:
      'Larger signatures plus a companion 0x identifier. Does not work in MetaMask.',
    technicalLabel: 'secp256k1 + ML-DSA-87',
    technicalDetail: '2,625 B public key, 4,691 B hybrid signature, companion 0x hash',
    publicKeyBytes: '2,625 B',
    signatureBytes: '4,691 B',
  },
];

export function getSchemeOption(scheme: string): HybridSchemeOption {
  const found = HYBRID_SCHEME_OPTIONS.find((opt) => opt.value === scheme);
  if (found) {
    return found;
  }
  const fallback = HYBRID_SCHEME_OPTIONS[0];
  if (!fallback) {
    throw new Error('HYBRID_SCHEME_OPTIONS cannot be empty');
  }
  return fallback;
}

export interface PasswordStrength {
  readonly score: 0 | 1 | 2 | 3 | 4;
  readonly label: 'Empty' | 'Weak' | 'Fair' | 'Good' | 'Strong';
}

/**
 * Heuristic strength meter for wallet passwords.
 * Respects the 12-code-point minimum without enforcing character-class rules.
 */
export function evaluatePasswordStrength(password: string): PasswordStrength {
  const len = countCodePoints(password);
  if (len === 0) {
    return { score: 0, label: 'Empty' };
  }
  if (len < MIN_NEW_VAULT_PASSPHRASE_LENGTH) {
    return { score: 1, label: 'Weak' };
  }

  let variety = 0;
  if (/[a-z]/.test(password)) variety += 1;
  if (/[A-Z]/.test(password)) variety += 1;
  if (/\d/.test(password)) variety += 1;
  if (/[^a-zA-Z0-9\s]/.test(password)) variety += 1;
  if (/\s/.test(password.trim())) variety += 1;

  const uniqueChars = new Set(Array.from(password)).size;

  if (uniqueChars <= 3) {
    return { score: 1, label: 'Weak' };
  }
  if (len >= 20 || (len >= 16 && variety >= 2) || (len >= 14 && variety >= 3)) {
    return { score: 4, label: 'Strong' };
  }
  if (len >= 15 || variety >= 3) {
    return { score: 3, label: 'Good' };
  }
  return { score: 2, label: 'Fair' };
}

/**
 * Pick 3 distinct sorted 0-based positions in `[0, 23]` using WebCrypto randomness.
 */
export function pickConfirmPositions(): [number, number, number] {
  const chosen = new Set<number>();
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.getRandomValues === 'function'
  ) {
    const buf = new Uint32Array(8);
    while (chosen.size < 3) {
      globalThis.crypto.getRandomValues(buf);
      for (let i = 0; i < buf.length && chosen.size < 3; i++) {
        const val = buf[i];
        if (val !== undefined) {
          chosen.add(val % 24);
        }
      }
    }
  } else {
    chosen.add(3);
    chosen.add(11);
    chosen.add(20);
  }
  const sorted = Array.from(chosen).sort((a, b) => a - b);
  return [sorted[0] ?? 3, sorted[1] ?? 11, sorted[2] ?? 20];
}

/** Trigger a browser download for an encrypted JSON wallet backup. */
export function downloadJsonFile(filename: string, jsonContent: string): void {
  const blob = new Blob([jsonContent], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export const TESTNET_ASSET_OPTIONS: readonly {
  readonly symbol: TestnetAsset;
  readonly name: string;
  readonly maxDisplayDecimals: number;
}[] = [
  { symbol: 'ZKO', name: 'Testnet Zekko', maxDisplayDecimals: 6 },
  { symbol: 'USDC', name: 'Testnet USD Coin', maxDisplayDecimals: 2 },
  { symbol: 'WBTC', name: 'Testnet Wrapped Bitcoin', maxDisplayDecimals: 8 },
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
  bytes.fill(0);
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
 * Truncate a hex string (tx ID, hash, or companion key hash) cleanly for table cells.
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
  return value === 'ZKO' || value === 'USDC' || value === 'WBTC';
}
