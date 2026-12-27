// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Shared BIP-39 recovery phrase, password strength, and account-type helpers
 * for the Zekko Chrome extension, aligned with `@zekko/provider` and web W1 UX.
 */

import {
  BIP39_WORDLIST,
  isValidMnemonic,
  MNEMONIC_WORD_COUNT,
  mnemonicToSeedHex,
  normalizeMnemonic,
  seedHexToMnemonic,
  splitMnemonicWords,
  suggestMnemonicWords,
} from '@zekko/provider';
import type { LocalHybridScheme } from './sign';
import { countCodePoints, MIN_NEW_VAULT_PASSPHRASE_LENGTH } from './wallet';

export {
  BIP39_WORDLIST,
  isValidMnemonic,
  MNEMONIC_WORD_COUNT,
  mnemonicToSeedHex,
  normalizeMnemonic,
  seedHexToMnemonic,
  splitMnemonicWords,
  suggestMnemonicWords,
};

export interface AccountSchemeOption {
  readonly value: LocalHybridScheme;
  readonly label: string;
  readonly plainDescription: string;
  readonly technicalLabel: string;
  readonly technicalDetail: string;
}

export const ACCOUNT_SCHEME_OPTIONS: readonly AccountSchemeOption[] = [
  {
    value: 'hybrid-ed25519-mldsa65',
    label: 'Standard (recommended)',
    plainDescription: 'Balanced post-quantum account for everyday testnet use.',
    technicalLabel: 'Ed25519 + ML-DSA-65',
    technicalDetail: '1,984 B public key, 3,373 B hybrid signature',
  },
  {
    value: 'hybrid-ed25519-mldsa87',
    label: 'Maximum security, larger signatures (ML-DSA-87)',
    plainDescription: 'Larger post-quantum signatures; higher transaction size.',
    technicalLabel: 'Ed25519 + ML-DSA-87',
    technicalDetail: '2,624 B public key, 4,691 B hybrid signature',
  },
  {
    value: 'hybrid-secp256k1-mldsa65',
    label: 'Ethereum-style key (experimental, does not work in MetaMask)',
    plainDescription:
      'Also derives a companion 0x identifier. Zekko is not an Ethereum chain and MetaMask cannot sign ML-DSA.',
    technicalLabel: 'secp256k1 + ML-DSA-65',
    technicalDetail: '1,985 B public key, 3,373 B hybrid signature, companion 0x hash',
  },
  {
    value: 'hybrid-secp256k1-mldsa87',
    label:
      'Ethereum-style key, maximum security (experimental, does not work in MetaMask)',
    plainDescription:
      'Larger signatures plus a companion 0x identifier. Does not work in MetaMask.',
    technicalLabel: 'secp256k1 + ML-DSA-87',
    technicalDetail: '2,625 B public key, 4,691 B hybrid signature, companion 0x hash',
  },
];

export function isSecp256k1Scheme(scheme: string): boolean {
  return scheme === 'hybrid-secp256k1-mldsa65' || scheme === 'hybrid-secp256k1-mldsa87';
}

export function getSchemeOption(scheme: string): AccountSchemeOption {
  const found = ACCOUNT_SCHEME_OPTIONS.find((opt) => opt.value === scheme);
  if (found) {
    return found;
  }
  const fallback = ACCOUNT_SCHEME_OPTIONS[0];
  if (!fallback) {
    throw new Error('ACCOUNT_SCHEME_OPTIONS cannot be empty');
  }
  return fallback;
}

export interface PasswordStrength {
  readonly score: 0 | 1 | 2 | 3 | 4;
  readonly label: 'Empty' | 'Weak' | 'Fair' | 'Good' | 'Strong';
}

/**
 * Heuristic strength meter for wallet passwords.
 * Respects the 12-code-point minimum without imposing character-class rules.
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
 * Generate a fresh 32-byte cryptographically random seed as 64 lowercase hex chars.
 * Uses WebCrypto `crypto.getRandomValues`; zeros temporary buffer before returning.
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
 * Pick 3 distinct sorted 0-based word positions in `[0, 23]` using WebCrypto randomness.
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

/** Strip optional `0x` prefix and whitespace from a legacy 64-hex seed string. */
export function cleanSeedHexInput(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('0x') || trimmed.startsWith('0X')
    ? trimmed.slice(2)
    : trimmed;
}

/**
 * Resolve an optional wallet name into a clean unique stored name.
 * If blank, picks `Wallet 1`, `Wallet 2`, etc. avoiding collisions.
 */
export function resolveWalletName(rawName: string, existingNames: readonly string[]): string {
  const trimmed = rawName.trim();
  if (trimmed.length > 0) {
    return trimmed;
  }
  const taken = new Set(existingNames);
  let idx = 1;
  while (taken.has(`Wallet ${idx}`)) {
    idx += 1;
  }
  return `Wallet ${idx}`;
}
