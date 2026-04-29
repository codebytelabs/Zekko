//! Zekko client SDK.
//!
//! Typed Rust helpers for wallets and dApps: keypair management, transaction
//! construction, fee estimation. No network I/O yet — an HTTP RPC client is
//! added in a later sprint once the node's RPC surface stabilises.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use thiserror::Error;
use zekko_crypto::signing::{Keypair, Signatur};
use zekko_types::{Address, Amount, Hash, Tx, TxIn, TxKind, TxOut};

/// Errors produced by SDK helpers.
#[derive(Debug, Error)]
pub enum SdkError {
    /// Attempted to build a tx with unsatisfiable preconditions.
    #[error("invalid transaction: {0}")]
    InvalidTx(String),

    /// Propagated crypto error.
    #[error("crypto: {0}")]
    Crypto(#[from] zekko_crypto::CryptoError),
}

// ---------------------------------------------------------------------------
// Wallet
// ---------------------------------------------------------------------------

/// Simple wallet: one keypair, one on-chain address.
#[derive(Debug)]
pub struct Wallet {
    /// Owned keypair.
    pub keypair: Keypair,
}

impl Wallet {
    /// Generate a fresh wallet from OS randomness.
    pub fn generate() -> Self {
        Self {
            keypair: Keypair::generate(),
        }
    }

    /// Construct deterministically from a seed (test helper).
    pub fn from_seed(seed: [u8; 32]) -> Self {
        Self {
            keypair: Keypair::from_seed(seed),
        }
    }

    /// On-chain address for this wallet.
    pub fn address(&self) -> Address {
        self.keypair.address()
    }
}

// ---------------------------------------------------------------------------
// Transaction builder
// ---------------------------------------------------------------------------

/// Fluent builder for native Zekko transfers.
#[derive(Debug, Clone)]
pub struct TxBuilder {
    /// Declared kind. Defaults to `Transfer`.
    pub kind: TxKind,
    /// UTXO inputs (typically resolved from a wallet scanner).
    pub inputs: Vec<TxIn>,
    /// Outputs to emit.
    pub outputs: Vec<TxOut>,
    /// Fee in base units.
    pub fee: Amount,
    /// `valid_until` block height.
    pub valid_until: u64,
    /// Protocol version.
    pub version: u32,
}

impl Default for TxBuilder {
    fn default() -> Self {
        Self {
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
            version: 1,
        }
    }
}

impl TxBuilder {
    /// Start a new builder with a given kind.
    pub fn new(kind: TxKind) -> Self {
        Self {
            kind,
            ..Self::default()
        }
    }

    /// Add a UTXO input.
    pub fn spend(mut self, prev_tx: Hash, prev_idx: u32) -> Self {
        self.inputs.push(TxIn {
            prev_tx,
            prev_idx,
            pubkey: vec![],
            signature: vec![],
        });
        self
    }

    /// Add an output paying `amount` to `to`.
    pub fn pay(mut self, to: Address, amount: Amount) -> Self {
        self.outputs.push(TxOut {
            value: amount,
            owner: to,
        });
        self
    }

    /// Declare the fee.
    pub fn fee(mut self, fee: Amount) -> Self {
        self.fee = fee;
        self
    }

    /// Set the block-height expiry.
    pub fn expires_at(mut self, height: u64) -> Self {
        self.valid_until = height;
        self
    }

    /// Finalize into a [`Tx`]. Sums are not yet checked against the UTXO set
    /// (caller responsibility); the ledger will reject any inconsistency.
    pub fn build(self) -> Tx {
        Tx {
            version: self.version,
            kind: self.kind,
            inputs: self.inputs,
            outputs: self.outputs,
            fee: self.fee,
            valid_until: self.valid_until,
        }
    }

    /// Build + sign all inputs with the wallet's key. Returns the signed tx.
    pub fn build_and_sign(self, wallet: &Wallet) -> Result<Tx, SdkError> {
        let mut tx = self.build();
        let msg = tx.signing_hash().0;
        let sig: Signatur = wallet.keypair.sign(&msg);
        let pk = wallet.keypair.verifying().to_bytes().to_vec();
        for input in &mut tx.inputs {
            input.pubkey = pk.clone();
            input.signature = sig.to_bytes().to_vec();
        }
        Ok(tx)
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wallet_from_seed_is_deterministic() {
        let a = Wallet::from_seed([7u8; 32]);
        let b = Wallet::from_seed([7u8; 32]);
        assert_eq!(a.address(), b.address());
    }

    #[test]
    fn builder_produces_consistent_tx() {
        let to = Address([1u8; 32]);
        let tx = TxBuilder::default()
            .pay(to, Amount::from_zko(10))
            .fee(Amount::from_zek(1))
            .expires_at(42)
            .build();
        assert_eq!(tx.outputs.len(), 1);
        assert_eq!(tx.outputs[0].owner, to);
        assert_eq!(tx.valid_until, 42);
    }

    #[test]
    fn signing_populates_input_signatures() {
        let wallet = Wallet::from_seed([9u8; 32]);
        let tx = TxBuilder::default()
            .spend(Hash::ZERO, 0)
            .pay(Address::default(), Amount::from_zek(1))
            .build_and_sign(&wallet)
            .unwrap();
        assert_eq!(tx.inputs.len(), 1);
        assert!(!tx.inputs[0].signature.is_empty());
    }
}
