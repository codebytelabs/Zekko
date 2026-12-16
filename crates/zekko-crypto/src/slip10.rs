// SPDX-License-Identifier: MIT OR Apache-2.0
//! SLIP-10 ed25519 hierarchical key derivation.
//!
//! Implements the ed25519 curve variant of [SLIP-0010] used by Solana,
//! Cardano, MetaMask Snaps, and most ed25519-based hardware wallets.
//!
//! The Zekko wallet stack pins the derivation path to
//! `m/44'/1409'/0'/0'/0'` (BIP44 with Zekko coin type 1409). All steps are
//! hardened — non-hardened ed25519 derivation is not defined.
//!
//! [SLIP-0010]: https://github.com/satoshilabs/slips/blob/master/slip-0010.md

use crate::CryptoError;
use hmac::{Hmac, Mac};
use sha2::Sha512;
use zeroize::{Zeroize, Zeroizing};

/// SLIP-10 master key constant for the ed25519 curve.
const ED25519_MASTER_KEY: &[u8] = b"ed25519 seed";

/// Minimum allowed SLIP-10 seed length in bytes (128 bits per SLIP-0010).
pub const MIN_SEED_LEN: usize = 16;

/// Hardened-derivation offset from BIP-32. Every ed25519 child must use it.
const HARDENED_OFFSET: u32 = 0x8000_0000;

/// Canonical Zekko BIP-44 derivation path: `m/44'/1409'/0'/0'/0'` (all
/// hardened). Coin type `1409` is the unregistered Zekko constant; matches
/// the path declared in `wallet-snap/snap.manifest.json`.
pub const ZEKKO_PATH: &[u32] = &[44, 1409, 0, 0, 0];

/// Result of a single SLIP-10 derivation step. Holds the 32-byte private
/// key and the 32-byte chain code so callers can derive further children.
#[derive(Clone)]
pub struct Slip10Node {
    private_key: [u8; 32],
    chain_code: [u8; 32],
}

impl std::fmt::Debug for Slip10Node {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Slip10Node")
            .field("private_key", &"[REDACTED]")
            .field("chain_code", &"[REDACTED]")
            .finish()
    }
}

impl Slip10Node {
    /// Compute the master node `m` from a BIP-39 seed (at least [`MIN_SEED_LEN`] = 16 bytes;
    /// typically 64 bytes).
    pub fn master(seed: &[u8]) -> Result<Self, CryptoError> {
        if seed.len() < MIN_SEED_LEN {
            return Err(CryptoError::InvalidKey(format!(
                "SLIP-10 seed must be at least {MIN_SEED_LEN} bytes, got {}",
                seed.len()
            )));
        }
        let mut mac = <Hmac<Sha512> as Mac>::new_from_slice(ED25519_MASTER_KEY)
            .map_err(|e| CryptoError::InvalidKey(format!("hmac init: {e}")))?;
        mac.update(seed);
        let mut digest = mac.finalize().into_bytes();
        let mut raw = Zeroizing::new([0u8; 64]);
        raw.copy_from_slice(&digest);
        digest.as_mut_slice().zeroize();
        let mut private_key = [0u8; 32];
        let mut chain_code = [0u8; 32];
        private_key.copy_from_slice(&raw[..32]);
        chain_code.copy_from_slice(&raw[32..]);
        Ok(Self {
            private_key,
            chain_code,
        })
    }

    /// Derive a hardened child at `index` (the high bit is always set for
    /// ed25519, regardless of the input value).
    pub fn derive_child(&self, index: u32) -> Result<Self, CryptoError> {
        let hardened = index | HARDENED_OFFSET;
        let mut mac = <Hmac<Sha512> as Mac>::new_from_slice(&self.chain_code)
            .map_err(|e| CryptoError::InvalidKey(format!("hmac init: {e}")))?;
        mac.update(&[0x00]);
        mac.update(&self.private_key);
        mac.update(&hardened.to_be_bytes());
        let mut digest = mac.finalize().into_bytes();
        let mut raw = Zeroizing::new([0u8; 64]);
        raw.copy_from_slice(&digest);
        digest.as_mut_slice().zeroize();
        let mut private_key = [0u8; 32];
        let mut chain_code = [0u8; 32];
        private_key.copy_from_slice(&raw[..32]);
        chain_code.copy_from_slice(&raw[32..]);
        Ok(Self {
            private_key,
            chain_code,
        })
    }

    /// Walk a fully hardened derivation path from this node.
    pub fn derive_path(&self, path: &[u32]) -> Result<Self, CryptoError> {
        let mut node = self.clone();
        for &segment in path {
            node = node.derive_child(segment)?;
        }
        Ok(node)
    }

    /// Borrow the 32-byte ed25519 secret seed for this node.
    pub fn secret(&self) -> &[u8; 32] {
        &self.private_key
    }
}

impl Drop for Slip10Node {
    fn drop(&mut self) {
        self.private_key.zeroize();
        self.chain_code.zeroize();
    }
}

/// Convenience: BIP-39 seed → SLIP-10 master → ed25519 leaf at `path`.
/// Returns the 32-byte private-key seed suitable for `Keypair::from_seed`.
pub fn derive_ed25519_seed(bip39_seed: &[u8], path: &[u32]) -> Result<[u8; 32], CryptoError> {
    let master = Slip10Node::master(bip39_seed)?;
    let leaf = master.derive_path(path)?;
    Ok(*leaf.secret())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    /// SLIP-0010 test vector 1 (ed25519). Seed `000102…0f`, path `m`.
    #[test]
    fn slip10_master_vector_1() {
        let seed = hex::decode("000102030405060708090a0b0c0d0e0f").unwrap();
        let node = Slip10Node::master(&seed).unwrap();
        assert_eq!(
            hex::encode(node.chain_code),
            "90046a93de5380a72b5e45010748567d5ea02bbf6522f979e05c0d8d8ca9fffb"
        );
        assert_eq!(
            hex::encode(node.private_key),
            "2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7"
        );
    }

    /// SLIP-0010 test vector 1, path `m/0'`.
    #[test]
    fn slip10_child_vector_1() {
        let seed = hex::decode("000102030405060708090a0b0c0d0e0f").unwrap();
        let master = Slip10Node::master(&seed).unwrap();
        let child = master.derive_child(0).unwrap();
        assert_eq!(
            hex::encode(child.chain_code),
            "8b59aa11380b624e81507a27fedda59fea6d0b779a778918a2fd3590e16e9c69"
        );
        assert_eq!(
            hex::encode(child.private_key),
            "68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3"
        );
    }

    /// SLIP-0010 test vector 1, full path `m/0'/1'/2'/2'/1000000000'`.
    #[test]
    fn slip10_long_path_vector_1() {
        let seed = hex::decode("000102030405060708090a0b0c0d0e0f").unwrap();
        let leaf = Slip10Node::master(&seed)
            .unwrap()
            .derive_path(&[0, 1, 2, 2, 1_000_000_000])
            .unwrap();
        assert_eq!(
            hex::encode(leaf.chain_code),
            "68789923a0cac2cd5a29172a475fe9e0fb14cd6adb5ad98a3fa70333e7afa230"
        );
        assert_eq!(
            hex::encode(leaf.private_key),
            "8f94d394a8e8fd6b1bc2f3f49f5c47e385281d5c17e65324b0f62483e37e8793"
        );
    }

    #[test]
    fn slip10_master_rejects_short_seeds() {
        assert!(matches!(
            Slip10Node::master(&[]),
            Err(CryptoError::InvalidKey(_))
        ));
        assert!(matches!(
            Slip10Node::master(&[0x42u8; 15]),
            Err(CryptoError::InvalidKey(_))
        ));
        assert!(Slip10Node::master(&[0x42u8; 16]).is_ok());
    }

    #[test]
    fn slip10_debug_redacts_chain_code_and_private_key() {
        let seed = hex::decode("000102030405060708090a0b0c0d0e0f").unwrap();
        let node = Slip10Node::master(&seed).unwrap();
        let dbg = format!("{node:?}");
        assert!(dbg.contains("[REDACTED]"));
        assert!(!dbg.contains(&hex::encode(node.chain_code)));
        assert!(!dbg.contains(&hex::encode(node.private_key)));
    }
}
