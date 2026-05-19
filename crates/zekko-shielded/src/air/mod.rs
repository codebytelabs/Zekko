//! AIR (Algebraic Intermediate Representation) modules for ZK proofs.

pub mod stake_air;

pub use stake_air::{StakeAir, StakeStatement, StakeWitness, StakeProof, StakeAirError};
