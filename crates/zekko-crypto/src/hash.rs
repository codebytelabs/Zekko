// SPDX-License-Identifier: MIT OR Apache-2.0
//! Hashing primitives.
//!
//! BLAKE3 is the default content hash; SHA‑256 / SHA‑3 are exposed for interop
//! with Bitcoin / Ethereum tooling where a specific digest is mandated.

use sha2::Digest as _;
use zekko_types::Hash;

/// BLAKE3 (default). 32 bytes.
pub fn blake3(data: &[u8]) -> Hash {
    Hash::of(data)
}

/// SHA‑256. 32 bytes.
pub fn sha256(data: &[u8]) -> [u8; 32] {
    let d = sha2::Sha256::digest(data);
    let mut out = [0u8; 32];
    out.copy_from_slice(&d);
    out
}

/// Keccak‑256 (used by Ethereum for tx hashes, addresses, event topics).
pub fn keccak256(data: &[u8]) -> [u8; 32] {
    let d = sha3::Keccak256::digest(data);
    let mut out = [0u8; 32];
    out.copy_from_slice(&d);
    out
}

/// SHA3‑256 (NIST standard).
pub fn sha3_256(data: &[u8]) -> [u8; 32] {
    let d = sha3::Sha3_256::digest(data);
    let mut out = [0u8; 32];
    out.copy_from_slice(&d);
    out
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    #[test]
    fn blake3_is_deterministic() {
        assert_eq!(blake3(b"zekko"), blake3(b"zekko"));
    }

    #[test]
    fn sha256_vs_keccak_are_distinct() {
        let a = sha256(b"zekko");
        let b = keccak256(b"zekko");
        assert_ne!(a, b);
    }

    #[test]
    fn empty_hashes_are_all_nonzero() {
        assert_ne!(blake3(b""), Hash::ZERO);
        assert_ne!(sha256(b""), [0u8; 32]);
        assert_ne!(keccak256(b""), [0u8; 32]);
        assert_ne!(sha3_256(b""), [0u8; 32]);
    }
}
