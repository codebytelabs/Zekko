// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * BIP-39 24-word English recovery phrase helpers backed by `@scure/bip39`.
 * Maps exactly 256 bits of entropy (32-byte seed) <-> 24 English words.
 *
 * Security note: error messages intentionally avoid echoing mnemonic phrases
 * or seed hex strings, and nothing in this module logs or persists secrets.
 */

import {
  entropyToMnemonic,
  mnemonicToEntropy,
  validateMnemonic,
} from '@scure/bip39';
import { wordlist as englishWordlist } from '@scure/bip39/wordlists/english.js';

/** Required BIP-39 word count for 256-bit (32-byte) Zekko wallet seeds. */
export const MNEMONIC_WORD_COUNT = 24;

/** Canonical English BIP-39 wordlist (2,048 words) for autocomplete and validation. */
export const BIP39_WORDLIST: readonly string[] = englishWordlist;

const SEED_HEX_RE = /^[0-9a-fA-F]{64}$/;

/** Collapse whitespace runs (spaces, tabs, newlines), trim, and lowercase a phrase. */
export function normalizeMnemonic(phrase: string): string {
  return phrase.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Return the normalized words array for a phrase (empty array if blank). */
export function splitMnemonicWords(phrase: string): string[] {
  const normalized = normalizeMnemonic(phrase);
  if (!normalized) {
    return [];
  }
  return normalized.split(' ');
}

function stripHexPrefix(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('0x') || trimmed.startsWith('0X')
    ? trimmed.slice(2)
    : trimmed;
}

function hexToBytes32(seedHex: string): Uint8Array {
  const clean = stripHexPrefix(seedHex);
  if (!SEED_HEX_RE.test(clean)) {
    throw new Error('Seed must be a 64-character (32-byte) hex string.');
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    const byteHex = clean.slice(i * 2, i * 2 + 2);
    bytes[i] = Number.parseInt(byteHex, 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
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
 * Convert a 32-byte (64-character hex, optional `0x` prefix) seed into a
 * 24-word English BIP-39 recovery phrase.
 */
export function seedHexToMnemonic(seedHex: string): string {
  const entropy = hexToBytes32(seedHex);
  try {
    return entropyToMnemonic(entropy, englishWordlist);
  } finally {
    entropy.fill(0);
  }
}

/**
 * Validate a 24-word English BIP-39 recovery phrase (word list + checksum)
 * after normalizing case and whitespace, returning `true` only if valid.
 */
export function isValidMnemonic(phrase: string): boolean {
  const normalized = normalizeMnemonic(phrase);
  if (!normalized) {
    return false;
  }
  const words = normalized.split(' ');
  if (words.length !== MNEMONIC_WORD_COUNT) {
    return false;
  }
  return validateMnemonic(normalized, englishWordlist);
}

/**
 * Convert a 24-word English BIP-39 recovery phrase back into its exact
 * 64-character lowercase hex seed (32 bytes / 256-bit entropy).
 * Validates word count, BIP-39 wordlist membership, and checksum.
 */
export function mnemonicToSeedHex(phrase: string): string {
  const normalized = normalizeMnemonic(phrase);
  const words = normalized ? normalized.split(' ') : [];
  if (words.length !== MNEMONIC_WORD_COUNT) {
    throw new Error(
      `Recovery phrase must contain exactly ${MNEMONIC_WORD_COUNT} words (found ${words.length}).`
    );
  }
  if (!validateMnemonic(normalized, englishWordlist)) {
    throw new Error(
      'Invalid recovery phrase. Check spelling, word order, and checksum.'
    );
  }
  const entropy = mnemonicToEntropy(normalized, englishWordlist);
  if (entropy.length !== 32) {
    entropy.fill(0);
    throw new Error('Recovery phrase must encode exactly 256 bits (32 bytes) of entropy.');
  }
  try {
    return bytesToHex(entropy);
  } finally {
    entropy.fill(0);
  }
}

/** Return up to `limit` BIP-39 wordlist suggestions starting with `prefix`. */
export function suggestMnemonicWords(prefix: string, limit = 6): string[] {
  const clean = prefix.trim().toLowerCase();
  if (!clean) {
    return [];
  }
  const matches: string[] = [];
  for (let i = 0; i < englishWordlist.length; i++) {
    const word = englishWordlist[i];
    if (word !== undefined && word.startsWith(clean)) {
      matches.push(word);
      if (matches.length >= limit) {
        break;
      }
    }
  }
  return matches;
}
