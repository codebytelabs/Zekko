// SPDX-License-Identifier: MIT OR Apache-2.0
//! BIP-39 24-word English recovery phrase helpers and `zekko-crypto` key derivation.
//!
//! 256 bits of BIP-39 entropy map directly to the 32-byte Zekko master seed,
//! guaranteeing byte-for-byte parity with `@zekko/provider` (`mnemonic.ts` and
//! `deriveKeypairFromSeed`).

use crate::error::WalletError;
use bip39::{Language, Mnemonic};
use rand::rngs::OsRng;
use rand::RngCore as _;
use zekko_crypto::agility::AgileKeypair;
use zekko_types::{Address, CryptoScheme};
use zeroize::Zeroizing;

/// Exact BIP-39 word count for 256-bit (32-byte) Zekko master seeds.
pub const MNEMONIC_WORD_COUNT: usize = 24;

/// Default CLI scheme alias (`HybridEd25519MlDsa65`).
pub const DEFAULT_SCHEME_NAME: &str = "standard";

/// Parse a CLI scheme alias or canonical name into a post-quantum hybrid [`CryptoScheme`].
///
/// Supported values:
/// - `"standard"` / `"hybrid-ed25519-mldsa65"` (default, Ed25519 + ML-DSA-65)
/// - `"max"` / `"hybrid-ed25519-mldsa87"` (Ed25519 + ML-DSA-87)
/// - `"secp256k1"` / `"hybrid-secp256k1-mldsa65"` (secp256k1 + ML-DSA-65)
/// - `"hybrid-secp256k1-mldsa87"` (secp256k1 + ML-DSA-87)
pub fn parse_scheme(raw: &str) -> Result<CryptoScheme, WalletError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "standard" | "hybrid-ed25519-mldsa65" => Ok(CryptoScheme::HybridEd25519MlDsa65),
        "max" | "hybrid-ed25519-mldsa87" => Ok(CryptoScheme::HybridEd25519MlDsa87),
        "secp256k1" | "hybrid-secp256k1-mldsa65" => Ok(CryptoScheme::HybridSecp256k1MlDsa65),
        "hybrid-secp256k1-mldsa87" => Ok(CryptoScheme::HybridSecp256k1MlDsa87),
        other => Err(WalletError::UnsupportedScheme(other.to_owned())),
    }
}

/// Generate a fresh 32-byte (256-bit) master seed using the OS CSPRNG.
#[must_use]
pub fn generate_seed() -> Zeroizing<[u8; 32]> {
    let mut seed = Zeroizing::new([0u8; 32]);
    OsRng.fill_bytes(seed.as_mut());
    seed
}

/// Encode a 32-byte master seed as a 24-word English BIP-39 recovery phrase.
pub fn seed_to_mnemonic(seed: &[u8; 32]) -> Result<Zeroizing<String>, WalletError> {
    let mnemonic = Mnemonic::from_entropy_in(Language::English, seed)
        .map_err(|e| WalletError::InvalidMnemonic(e.to_string()))?;
    Ok(Zeroizing::new(mnemonic.to_string()))
}

/// Normalize and validate a 24-word English BIP-39 recovery phrase, returning
/// the exact 32-byte (256-bit) master seed wrapped in [`Zeroizing`].
///
/// Error messages never echo the input phrase or derived seed bytes.
pub fn mnemonic_to_seed(phrase: &str) -> Result<Zeroizing<[u8; 32]>, WalletError> {
    let normalized = Zeroizing::new(
        phrase
            .split_whitespace()
            .map(|w| w.to_ascii_lowercase())
            .collect::<Vec<_>>()
            .join(" "),
    );
    let word_count = normalized.split_whitespace().count();
    if word_count != MNEMONIC_WORD_COUNT {
        return Err(WalletError::InvalidMnemonic(format!(
            "expected exactly {MNEMONIC_WORD_COUNT} words, found {word_count}"
        )));
    }
    let mnemonic =
        Mnemonic::parse_in_normalized(Language::English, normalized.as_str()).map_err(|_| {
            WalletError::InvalidMnemonic(
                "check spelling, word order, and BIP-39 checksum".to_owned(),
            )
        })?;
    let entropy = Zeroizing::new(mnemonic.to_entropy());
    if entropy.len() != 32 {
        return Err(WalletError::InvalidMnemonic(format!(
            "expected 32 bytes of entropy, got {}",
            entropy.len()
        )));
    }
    let mut seed = Zeroizing::new([0u8; 32]);
    seed.copy_from_slice(&entropy);
    Ok(seed)
}

/// Parse a 64-character hex string (optional `0x` prefix) into a 32-byte master seed.
///
/// Error messages never echo the input hex string.
pub fn parse_seed_hex(raw: &str) -> Result<Zeroizing<[u8; 32]>, WalletError> {
    let trimmed = raw.trim();
    let clean = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
        .unwrap_or(trimmed);
    if clean.len() != 64 || !clean.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(WalletError::InvalidSeedHex);
    }
    let bytes = Zeroizing::new(hex::decode(clean).map_err(|_| WalletError::InvalidSeedHex)?);
    if bytes.len() != 32 {
        return Err(WalletError::InvalidSeedHex);
    }
    let mut seed = Zeroizing::new([0u8; 32]);
    seed.copy_from_slice(&bytes);
    Ok(seed)
}

/// Derive an [`AgileKeypair`] deterministically from a 32-byte master seed and scheme.
pub fn derive_keypair_from_seed(
    scheme: CryptoScheme,
    seed: &[u8; 32],
) -> Result<AgileKeypair, WalletError> {
    Ok(AgileKeypair::from_master_seed(scheme, *seed)?)
}

/// Derive the canonical `zk1...` Bech32m address for an [`AgileKeypair`].
#[must_use]
pub fn derive_address(keypair: &AgileKeypair) -> String {
    Address(keypair.hybrid_key_id()).to_bech32m()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    const ALL_ZERO_MNEMONIC: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";

    #[test]
    fn all_zero_24_word_bip39_vector_roundtrips() {
        let zero_seed = [0u8; 32];
        let phrase = seed_to_mnemonic(&zero_seed).unwrap();
        assert_eq!(phrase.as_str(), ALL_ZERO_MNEMONIC);

        let recovered = mnemonic_to_seed(ALL_ZERO_MNEMONIC).unwrap();
        assert_eq!(*recovered, zero_seed);
    }

    #[test]
    fn all_zero_mnemonic_derives_deterministic_zk1_address() {
        let seed = mnemonic_to_seed(ALL_ZERO_MNEMONIC).unwrap();
        let kp_std = derive_keypair_from_seed(CryptoScheme::HybridEd25519MlDsa65, &seed).unwrap();
        let addr_std = derive_address(&kp_std);
        assert!(addr_std.starts_with("zk1"));
        assert_eq!(addr_std.len(), 61);
        assert_eq!(
            Address::parse_bech32m(&addr_std).unwrap().to_bech32m(),
            addr_std
        );

        // Repeat derivation matches byte-for-byte.
        let kp_std2 = derive_keypair_from_seed(CryptoScheme::HybridEd25519MlDsa65, &seed).unwrap();
        assert_eq!(addr_std, derive_address(&kp_std2));

        // Distinct schemes yield distinct addresses from the same 24 words.
        let kp_max = derive_keypair_from_seed(CryptoScheme::HybridEd25519MlDsa87, &seed).unwrap();
        let kp_secp =
            derive_keypair_from_seed(CryptoScheme::HybridSecp256k1MlDsa65, &seed).unwrap();
        assert_ne!(addr_std, derive_address(&kp_max));
        assert_ne!(addr_std, derive_address(&kp_secp));
        assert_ne!(derive_address(&kp_max), derive_address(&kp_secp));
    }

    #[test]
    fn mnemonic_rejects_bad_count_and_checksum() {
        let err_short = mnemonic_to_seed("abandon abandon abandon").unwrap_err();
        assert!(err_short.to_string().contains("24 words"));

        let bad_checksum = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon";
        let err_cs = mnemonic_to_seed(bad_checksum).unwrap_err();
        assert!(err_cs.to_string().contains("checksum"));
    }

    #[test]
    fn seed_hex_parses_with_or_without_prefix() {
        let raw = "0x0000000000000000000000000000000000000000000000000000000000000000";
        assert_eq!(*parse_seed_hex(raw).unwrap(), [0u8; 32]);
        assert_eq!(*parse_seed_hex(&raw[2..]).unwrap(), [0u8; 32]);
        assert!(parse_seed_hex("abcd").is_err());
    }

    #[test]
    fn scheme_aliases_map_correctly() {
        assert_eq!(
            parse_scheme("standard").unwrap(),
            CryptoScheme::HybridEd25519MlDsa65
        );
        assert_eq!(
            parse_scheme("max").unwrap(),
            CryptoScheme::HybridEd25519MlDsa87
        );
        assert_eq!(
            parse_scheme("secp256k1").unwrap(),
            CryptoScheme::HybridSecp256k1MlDsa65
        );
        assert!(parse_scheme("ed25519").is_err());
    }
}
