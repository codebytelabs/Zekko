// SPDX-License-Identifier: MIT OR Apache-2.0
//! Synthetic fixture file for `zekko-scan` launch repository tests.

/// Synthetic compressed secp256k1 public key (not a secret).
pub const DEMO_COMPRESSED_PUBKEY: &str = "022222222222222222222222222222222222222222222222222222222222222222";

/// Ordinary 64-hex digest constant — must not trigger secp256k1 pubkey detection.
pub const DEMO_CONTENT_DIGEST: &str = "02aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

/// Similarly named non-crypto helper in Rust (not Solidity) — must not trigger ecrecover rule.
pub fn ecrecover_label(code: u32) -> &'static str {
    if code == 0 { "none" } else { "legacy" }
}
