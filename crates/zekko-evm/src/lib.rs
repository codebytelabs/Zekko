//! Module M5 — EVM Rollup Track.
//!
//! Sequences EVM transactions into batches, executes them in a Rust EVM, and
//! produces a [`zekko_types::Proof`] that attests to correct execution. Zekko
//! L1 verifies the proof in milliseconds — no 7-day optimistic challenge period.
//!
//! This crate ships with:
//! - A deterministic **mock executor** (default) that maintains an in-memory
//!   account balance map and produces mock STARK proofs. Sufficient for
//!   devnet and protocol integration tests.
//! - A feature-gated **revm** back-end hook (`revm-backend`) for the production
//!   path (real Solidity execution). Full wiring lands in a later sprint.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use thiserror::Error;
use tracing::debug;
use zekko_stark::{MockProver, Prover as _, Statement, Witness};
use zekko_types::{Hash, Proof};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors raised by the rollup layer.
#[derive(Debug, Error)]
pub enum RollupError {
    /// Invalid EVM transaction input.
    #[error("invalid tx: {0}")]
    InvalidTx(String),

    /// Sender does not have enough balance.
    #[error("insufficient balance: have {have}, need {need}")]
    InsufficientBalance {
        /// Sender balance at the time of the check.
        have: u128,
        /// Amount required to execute.
        need: u128,
    },

    /// Proof error bubble-up.
    #[error("proof error: {0}")]
    Proof(#[from] zekko_stark::ProofError),
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/// A simplified EVM address (20 bytes). We keep our own rather than reach into
/// `alloy` so the default build has zero extra deps.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize, Default)]
pub struct EvmAddress(pub [u8; 20]);

impl EvmAddress {
    /// Hex without prefix.
    pub fn to_hex(&self) -> String {
        hex::encode(self.0)
    }
}

/// EVM transaction, simplified. Supports value-transfer in the mock; the
/// `data` field is opaque and carried through for the proof hashing so a
/// future contract-execution path doesn't break wire compat.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct EvmTx {
    /// Sender address.
    pub from: EvmAddress,
    /// Recipient (None = contract creation, not supported in the mock).
    pub to: Option<EvmAddress>,
    /// Value in wei (u128 — sufficient for test scenarios; move to U256 with revm).
    pub value: u128,
    /// Gas limit.
    pub gas_limit: u64,
    /// Nonce.
    pub nonce: u64,
    /// Calldata / init-code.
    pub data: Vec<u8>,
}

/// A batch of EVM transactions handed to the sequencer.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Batch {
    /// Sequencer-assigned id.
    pub id: u64,
    /// Ordered list of EVM txs.
    pub txs: Vec<EvmTx>,
}

/// Per-transaction receipt.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct TxReceipt {
    /// Sender.
    pub from: EvmAddress,
    /// Receiver.
    pub to: Option<EvmAddress>,
    /// Gas used.
    pub gas_used: u64,
    /// Whether it succeeded.
    pub success: bool,
}

/// Batch receipt — per-tx receipts + aggregate state root.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct BatchReceipt {
    /// Batch id.
    pub batch_id: u64,
    /// Receipts for each tx in order.
    pub tx_receipts: Vec<TxReceipt>,
    /// New EVM state root.
    pub state_root: Hash,
    /// STARK validity proof.
    pub proof: Proof,
}

/// Opaque EVM state root as seen by L1.
pub type StateRoot = Hash;

// ---------------------------------------------------------------------------
// Trait
// ---------------------------------------------------------------------------

/// Rollup executor interface.
pub trait RollupExecutor: Send + Sync {
    /// Back-end identifier for telemetry.
    fn backend(&self) -> &'static str;

    /// Execute a batch and produce a receipt + validity proof.
    fn execute_batch(&self, batch: Batch) -> Result<BatchReceipt, RollupError>;

    /// Settle a receipt against L1 (verify proof; update state root).
    fn settle(&self, receipt: BatchReceipt) -> Result<StateRoot, RollupError>;
}

// ---------------------------------------------------------------------------
// Mock executor
// ---------------------------------------------------------------------------

/// Deterministic in-memory EVM executor. Supports only balance transfers.
pub struct MockRollup {
    balances: RwLock<HashMap<EvmAddress, u128>>,
    state_root: RwLock<Hash>,
}

impl std::fmt::Debug for MockRollup {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MockRollup")
            .field("accounts", &self.balances.read().len())
            .finish()
    }
}

impl MockRollup {
    /// Construct with empty state.
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            balances: RwLock::new(HashMap::new()),
            state_root: RwLock::new(Hash::ZERO),
        })
    }

    /// Seed initial balances (test helper).
    pub fn fund(&self, addr: EvmAddress, amount: u128) {
        let mut b = self.balances.write();
        *b.entry(addr).or_insert(0) = b.get(&addr).copied().unwrap_or(0) + amount;
    }

    /// Read a balance.
    pub fn balance_of(&self, addr: &EvmAddress) -> u128 {
        self.balances.read().get(addr).copied().unwrap_or(0)
    }

    /// Compute a deterministic state root from the current balance map.
    fn recompute_root(balances: &HashMap<EvmAddress, u128>) -> Hash {
        let mut entries: Vec<_> = balances.iter().map(|(a, v)| (*a, *v)).collect();
        entries.sort_by(|a, b| a.0 .0.cmp(&b.0 .0));
        let mut h = blake3::Hasher::new();
        for (addr, val) in entries {
            h.update(&addr.0);
            h.update(&val.to_le_bytes());
        }
        let d = h.finalize();
        let mut out = [0u8; 32];
        out.copy_from_slice(d.as_bytes());
        Hash(out)
    }
}

impl RollupExecutor for MockRollup {
    fn backend(&self) -> &'static str {
        "mock"
    }

    fn execute_batch(&self, batch: Batch) -> Result<BatchReceipt, RollupError> {
        let mut balances = self.balances.write();
        let mut receipts = Vec::with_capacity(batch.txs.len());

        for tx in &batch.txs {
            let Some(to) = tx.to else {
                return Err(RollupError::InvalidTx(
                    "contract creation not supported in mock rollup".into(),
                ));
            };
            let from_bal = balances.get(&tx.from).copied().unwrap_or(0);
            let needed = tx
                .value
                .checked_add(tx.gas_limit as u128)
                .ok_or_else(|| RollupError::InvalidTx("gas+value overflow".into()))?;
            if from_bal < needed {
                return Err(RollupError::InsufficientBalance {
                    have: from_bal,
                    need: needed,
                });
            }
            balances.insert(tx.from, from_bal - needed);
            *balances.entry(to).or_insert(0) += tx.value;

            receipts.push(TxReceipt {
                from: tx.from,
                to: Some(to),
                gas_used: tx.gas_limit.min(21_000),
                success: true,
            });
        }

        let state_root = Self::recompute_root(&balances);
        *self.state_root.write() = state_root;

        let stmt = Statement {
            kind: "evm.batch.v1".into(),
            public_inputs: bincode::serialize(&(batch.id, &receipts, state_root))
                .map_err(|e| RollupError::InvalidTx(e.to_string()))?,
        };
        let proof = MockProver.prove(&stmt, &Witness::default())?;

        debug!(
            target = "zekko-evm",
            batch = batch.id,
            n_txs = receipts.len(),
            "executed"
        );

        Ok(BatchReceipt {
            batch_id: batch.id,
            tx_receipts: receipts,
            state_root,
            proof,
        })
    }

    fn settle(&self, receipt: BatchReceipt) -> Result<StateRoot, RollupError> {
        let stmt = Statement {
            kind: "evm.batch.v1".into(),
            public_inputs: bincode::serialize(&(
                receipt.batch_id,
                &receipt.tx_receipts,
                receipt.state_root,
            ))
            .map_err(|e| RollupError::InvalidTx(e.to_string()))?,
        };
        zekko_stark::Verifier::verify(&MockProver, &stmt, &receipt.proof)?;
        Ok(receipt.state_root)
    }
}

// ---------------------------------------------------------------------------
// revm back-end placeholder
// ---------------------------------------------------------------------------

#[cfg(feature = "revm-backend")]
pub mod revm_backend {
    //! Placeholder for the revm-backed production executor. Enabled via
    //! `--features revm-backend`. Full wiring lands in sprint S6+.

    use super::*;

    /// Placeholder type so downstream compile-checks work.
    #[derive(Debug, Default)]
    pub struct RevmRollup;

    impl RollupExecutor for RevmRollup {
        fn backend(&self) -> &'static str {
            "revm"
        }

        fn execute_batch(&self, _batch: Batch) -> Result<BatchReceipt, RollupError> {
            Err(RollupError::InvalidTx("revm backend not yet wired".into()))
        }

        fn settle(&self, _receipt: BatchReceipt) -> Result<StateRoot, RollupError> {
            Err(RollupError::InvalidTx("revm backend not yet wired".into()))
        }
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn addr(b: u8) -> EvmAddress {
        EvmAddress([b; 20])
    }

    #[test]
    fn transfer_updates_balances_and_root() {
        let r = MockRollup::new();
        let alice = addr(1);
        let bob = addr(2);
        r.fund(alice, 1_000_000);

        let batch = Batch {
            id: 42,
            txs: vec![EvmTx {
                from: alice,
                to: Some(bob),
                value: 100,
                gas_limit: 21_000,
                nonce: 0,
                data: vec![],
            }],
        };

        let receipt = r.execute_batch(batch).unwrap();
        assert!(receipt.tx_receipts[0].success);
        assert_eq!(r.balance_of(&bob), 100);
        assert!(r.balance_of(&alice) < 1_000_000);

        // Settlement verifies the proof.
        let root = r.settle(receipt).unwrap();
        assert_ne!(root, Hash::ZERO);
    }

    #[test]
    fn transfer_without_balance_fails() {
        let r = MockRollup::new();
        let batch = Batch {
            id: 1,
            txs: vec![EvmTx {
                from: addr(1),
                to: Some(addr(2)),
                value: 1,
                gas_limit: 21_000,
                nonce: 0,
                data: vec![],
            }],
        };
        assert!(r.execute_batch(batch).is_err());
    }

    #[test]
    fn state_root_changes_with_state() {
        let r = MockRollup::new();
        let a = addr(1);
        let b = addr(2);
        r.fund(a, 1_000_000);

        let receipt1 = r
            .execute_batch(Batch {
                id: 1,
                txs: vec![EvmTx {
                    from: a,
                    to: Some(b),
                    value: 100,
                    gas_limit: 21_000,
                    nonce: 0,
                    data: vec![],
                }],
            })
            .unwrap();
        let receipt2 = r
            .execute_batch(Batch {
                id: 2,
                txs: vec![EvmTx {
                    from: a,
                    to: Some(b),
                    value: 100,
                    gas_limit: 21_000,
                    nonce: 0,
                    data: vec![],
                }],
            })
            .unwrap();

        assert_ne!(receipt1.state_root, receipt2.state_root);
    }
}
