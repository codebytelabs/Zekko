//! Stablecoin Reference Implementation (R12 of GRAND_PLAN2.md).
//!
//! This module provides a simple stablecoin implementation with
//! collateralization and minting/burning capabilities.

use serde::{Deserialize, Serialize};
use zekko_types::Amount;

// ---------------------------------------------------------------------------
// Stablecoin
// ---------------------------------------------------------------------------

/// A stablecoin backed by collateral (e.g., ZKO).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stablecoin {
    /// Token name.
    pub name: String,
    /// Token symbol.
    pub symbol: String,
    /// Total supply.
    pub total_supply: Amount,
    /// Collateral requirement in percent (100 = 100%, 150 = 150%).
    pub collateral_ratio_pct: u16,
    /// Total collateral locked.
    pub total_collateral: Amount,
}

impl Stablecoin {
    /// Create a new stablecoin.
    pub fn new(name: String, symbol: String, collateral_ratio_pct: u16) -> Self {
        Self {
            name,
            symbol,
            total_supply: Amount(0),
            collateral_ratio_pct,
            total_collateral: Amount(0),
        }
    }

    /// Calculate required collateral for minting given amount.
    pub fn required_collateral(&self, amount: Amount) -> Amount {
        // required = amount * collateral_ratio / 100
        Amount((amount.0 * self.collateral_ratio_pct as u128) / 100)
    }

    /// Mint stablecoin with collateral.
    pub fn mint(&mut self, amount: Amount, collateral: Amount) -> Result<(), StablecoinError> {
        let required = self.required_collateral(amount);

        if collateral.0 < required.0 {
            return Err(StablecoinError::InsufficientCollateral);
        }

        self.total_supply.0 += amount.0;
        self.total_collateral.0 += collateral.0;

        Ok(())
    }

    /// Burn stablecoin and return collateral.
    pub fn burn(&mut self, amount: Amount) -> Result<Amount, StablecoinError> {
        if amount.0 > self.total_supply.0 {
            return Err(StablecoinError::InsufficientSupply);
        }

        let collateral_return = self.required_collateral(amount);

        self.total_supply.0 -= amount.0;
        self.total_collateral.0 = self.total_collateral.0.saturating_sub(collateral_return.0);

        Ok(collateral_return)
    }

    /// Check if the stablecoin is sufficiently collateralized.
    pub fn is_collateralized(&self) -> bool {
        if self.total_supply.0 == 0 {
            return true;
        }
        // Collateralized if: total_collateral >= total_supply * collateral_ratio_pct / 100
        let required = self.required_collateral(self.total_supply);
        self.total_collateral.0 >= required.0
    }

    /// Get the current collateralization ratio.
    pub fn collateralization_ratio(&self) -> f64 {
        if self.total_supply.0 == 0 {
            return 100.0;
        }
        (self.total_collateral.0 as f64 / self.total_supply.0 as f64) * 100.0
    }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors during stablecoin operations.
#[derive(Debug, thiserror::Error)]
pub enum StablecoinError {
    /// Insufficient collateral for minting.
    #[error("insufficient collateral")]
    InsufficientCollateral,

    /// Insufficient supply for burning.
    #[error("insufficient supply")]
    InsufficientSupply,
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;

    #[test]
    fn test_stablecoin_creation() {
        let stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
        
        assert_eq!(stablecoin.name, "Zekko USD");
        assert_eq!(stablecoin.symbol, "ZUSD");
        assert_eq!(stablecoin.collateral_ratio_pct, 100);
    }

    #[test]
    fn test_required_collateral() {
        let stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
        
        let required = stablecoin.required_collateral(Amount(1000));
        assert_eq!(required.0, 1000); // 100% collateralization
    }

    #[test]
    fn test_mint() {
        let mut stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
        
        stablecoin.mint(Amount(1000), Amount(1000)).unwrap();
        assert_eq!(stablecoin.total_supply.0, 1000);
        assert_eq!(stablecoin.total_collateral.0, 1000);
    }

    #[test]
    fn test_mint_insufficient_collateral() {
        let mut stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
        
        let result = stablecoin.mint(Amount(1000), Amount(500));
        assert!(matches!(result, Err(StablecoinError::InsufficientCollateral)));
    }

    #[test]
    fn test_burn() {
        let mut stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
        
        stablecoin.mint(Amount(1000), Amount(1000)).unwrap();
        let collateral_return = stablecoin.burn(Amount(500)).unwrap();
        
        assert_eq!(collateral_return.0, 500);
        assert_eq!(stablecoin.total_supply.0, 500);
        assert_eq!(stablecoin.total_collateral.0, 500);
    }

    #[test]
    fn test_is_collateralized() {
        let mut stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
        
        assert!(stablecoin.is_collateralized());
        
        stablecoin.mint(Amount(1000), Amount(1000)).unwrap();
        assert!(stablecoin.is_collateralized());
    }

    #[test]
    fn test_collateralization_ratio() {
        let mut stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
        
        stablecoin.mint(Amount(1000), Amount(1000)).unwrap();
        let ratio = stablecoin.collateralization_ratio();
        assert!((ratio - 100.0).abs() < 0.01);
    }

    #[test]
    fn test_150pct_collateral_requires_more() {
        let stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 150);
        let required = stablecoin.required_collateral(Amount(100));
        assert_eq!(required.0, 150);
    }

    #[test]
    fn test_burn_insufficient_supply() {
        let mut stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
        stablecoin.mint(Amount(100), Amount(100)).unwrap();
        let result = stablecoin.burn(Amount(200));
        assert!(matches!(result, Err(StablecoinError::InsufficientSupply)));
    }

    #[test]
    fn test_mint_then_burn_returns_collateral() {
        let mut stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
        stablecoin.mint(Amount(500), Amount(500)).unwrap();
        let returned = stablecoin.burn(Amount(500)).unwrap();
        assert_eq!(returned.0, 500);
        assert_eq!(stablecoin.total_supply.0, 0);
    }
}
