//! AIR (Algebraic Intermediate Representation) circuits for Plonky3.
//!
//! This module contains the constraint systems that define what statements
//! are provable by the Plonky3 prover.
//!
//! NOTE: The `TransferAir` definition has been moved to `transfer_air.rs`.
//! This file now serves as a compatibility re-export so existing imports remain valid.

pub use super::transfer_air::TransferAir;
