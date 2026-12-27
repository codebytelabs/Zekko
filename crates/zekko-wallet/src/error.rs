// SPDX-License-Identifier: MIT OR Apache-2.0
//! Error types returned by `zekko-wallet` library operations.

use thiserror::Error;

/// Unified error type for keystore, mnemonic, amount parsing, offline signing, and RPC operations.
#[derive(Debug, Error)]
pub enum WalletError {
    /// Invalid or unsupported cryptographic scheme identifier.
    #[error("unsupported scheme `{0}` (expected standard, max, or secp256k1)")]
    UnsupportedScheme(String),

    /// Invalid BIP-39 24-word recovery phrase (word count, wordlist, or checksum).
    #[error("invalid recovery phrase: {0}")]
    InvalidMnemonic(String),

    /// Invalid 32-byte (64-character hex) seed string.
    #[error("invalid seed hex: expected 64 hex characters (32 bytes)")]
    InvalidSeedHex,

    /// Password does not meet minimum requirements.
    #[error("invalid wallet password: {0}")]
    InvalidPassword(String),

    /// Keystore schema, metadata, or KDF parameters are invalid or unsupported.
    #[error("invalid keystore: {0}")]
    InvalidKeystore(String),

    /// Keystore decryption or authentication tag verification failed.
    #[error("failed to decrypt keystore (wrong password or tampered metadata/ciphertext)")]
    DecryptFailed,

    /// Keystore KDF or AEAD cryptographic operation failed.
    #[error("keystore cryptographic error: {0}")]
    Crypto(String),

    /// Unsupported asset symbol.
    #[error("unsupported asset `{0}` (expected ZKO, USDC, or WBTC)")]
    UnsupportedAsset(String),

    /// Invalid human-readable decimal amount.
    #[error("invalid amount `{value}`: {reason}")]
    InvalidAmount {
        /// Offending input string.
        value: String,
        /// Human-readable reason.
        reason: String,
    },

    /// Invalid Bech32m `zk1...` address.
    #[error("invalid zk1 address `{address}`: {reason}")]
    InvalidAddress {
        /// Offending address string.
        address: String,
        /// Underlying parse error.
        reason: String,
    },

    /// Transaction fee is below the network minimum (`0.001 ZKO`).
    #[error("fee {actual} zek is below minimum {min} zek (0.001 ZKO)")]
    FeeTooLow {
        /// Provided fee in `zek`.
        actual: u128,
        /// Minimum allowed fee in `zek`.
        min: u128,
    },

    /// Offline signature verification failed.
    #[error("signature verification failed: {0}")]
    VerificationFailed(String),

    /// Underlying `zekko-crypto` error.
    #[error("crypto error: {0}")]
    ZekkoCrypto(#[from] zekko_crypto::CryptoError),

    /// JSON serialization or deserialization failed.
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),

    /// Filesystem I/O error.
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    /// RPC HTTP or response error.
    #[error("rpc error: {0}")]
    Rpc(String),

    /// Missing required CLI argument or environment variable.
    #[error("{0}")]
    MissingInput(String),
}
