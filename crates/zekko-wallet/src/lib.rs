// SPDX-License-Identifier: MIT OR Apache-2.0
//! Standalone post-quantum wallet library, Argon2id/AES-256-GCM keystore,
//! BIP-39 24-word recovery phrase helpers, and air-gapped offline signer for Zekko.

#![deny(unsafe_code)]
#![warn(missing_docs, rust_2018_idioms)]

pub mod amounts;
pub mod error;
pub mod keystore;
pub mod mnemonic;
pub mod rpc;
pub mod tx;

pub use amounts::{format_amount, parse_amount, Asset, MIN_TX_FEE_ZEK};
pub use error::WalletError;
pub use keystore::{
    read_keystore_metadata, KdfParams, Keystore, KeystoreMetadata, KEYSTORE_FORMAT,
    KEYSTORE_VERSION, MIN_PASSWORD_LEN,
};
pub use mnemonic::{
    derive_address, derive_keypair_from_seed, generate_seed, mnemonic_to_seed, parse_scheme,
    parse_seed_hex, seed_to_mnemonic, DEFAULT_SCHEME_NAME, MNEMONIC_WORD_COUNT,
};
pub use rpc::{
    AddressBalanceResponse, ChainInfoResponse, FaucetResponse, SubmitTxResponse, WalletRpcClient,
};
pub use tx::{
    compute_tx_id, derive_address_from_envelope, sign_transfer_offline, verify_signed_tx_envelope,
    verify_signed_tx_json, SignedTxFile, TransferIntent, DEFAULT_CHAIN_ID, DEFAULT_TTL_SECS,
};
