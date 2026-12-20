// SPDX-License-Identifier: MIT OR Apache-2.0
// Synthetic fixture file for `zekko-scan` launch repository tests.

// Synthetic uncompressed secp256k1 public key (not a secret).
export const DEMO_UNCOMPRESSED_PUBKEY =
  '0433333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333';

// Ordinary similarly named non-crypto helper — must not trigger any finding.
export function recoverDisplayName(fallback: string): string {
  return fallback.trim() || 'anonymous';
}
