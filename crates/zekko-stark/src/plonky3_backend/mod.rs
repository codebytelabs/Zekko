//! Plonky3 backend for STARK proving and verification.
//!
//! This module provides actual proving/verifying implementation using
//! the Plonky3 toolkit (p3-uni-stark, p3-field, etc.).

pub mod aggregator_air;
pub mod constants;
pub mod dilithium_air;
pub mod plonky3;
pub mod shielded_air;
pub mod transfer_air;
pub mod prover;
pub mod verifier;

pub use aggregator_air::{AggregatorAir, generate_aggregator_trace};
pub use transfer_air::TransferAir;
pub use dilithium_air::DilithiumAir;
pub use shielded_air::{ShieldedTransactionAir, RangeProof};
pub use prover::Plonky3Prover;
pub use verifier::Plonky3Verifier;
