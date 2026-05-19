//! DeFi Reference Bundle (R12 of GRAND_PLAN2.md).
//!
//! This crate provides reference implementations for common DeFi primitives:
//! - AMM (Automated Market Maker)
//! - Lending Protocol
//! - Stablecoin

pub mod amm;
pub mod lending;
pub mod stablecoin;

pub use amm::{AmmPool, AmmError};
pub use lending::{LendingManager, LendingMarket, LoanPosition, LendingError};
pub use stablecoin::{Stablecoin, StablecoinError};
