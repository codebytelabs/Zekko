//! Lending Protocol Reference Implementation (R12 of GRAND_PLAN2.md).
//!
//! This module provides a simple lending protocol with collateralized loans,
//! interest accrual, and liquidation.

use serde::{Deserialize, Serialize};
use zekko_types::{Amount, Hash};

// ---------------------------------------------------------------------------
// Lending Market
// ---------------------------------------------------------------------------

/// A lending market for a specific collateral token.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LendingMarket {
    /// Collateral token address.
    pub collateral_token: Hash,
    /// Borrow token address (ZKO).
    pub borrow_token: Hash,
    /// Total collateral deposited.
    pub total_collateral: Amount,
    /// Total borrowed amount.
    pub total_borrowed: Amount,
    /// Loan-to-value ratio in per-mille (150 = 15%).
    pub ltv_per_mille: u16,
    /// Interest rate per block (in basis points).
    pub interest_rate_bps: u16,
}

impl LendingMarket {
    /// Create a new lending market.
    pub fn new(collateral_token: Hash, borrow_token: Hash, ltv_per_mille: u16, interest_rate_bps: u16) -> Self {
        Self {
            collateral_token,
            borrow_token,
            total_collateral: Amount(0),
            total_borrowed: Amount(0),
            ltv_per_mille,
            interest_rate_bps,
        }
    }

    /// Calculate maximum borrow amount for given collateral.
    ///
    /// max_borrow = collateral * ltv_per_mille / 1000
    pub fn max_borrow(&self, collateral_amount: Amount) -> Amount {
        Amount((collateral_amount.0 * self.ltv_per_mille as u128) / 1000)
    }

    /// Calculate liquidation threshold for a position.
    pub fn liquidation_threshold(&self, collateral_amount: Amount, borrowed_amount: Amount) -> bool {
        // Position is liquidatable if borrowed amount exceeds max_borrow for collateral.
        let max_borrow = self.max_borrow(collateral_amount);
        borrowed_amount.0 > max_borrow.0
    }

    /// Calculate accrued interest for a loan over given blocks.
    pub fn accrue_interest(&self, principal: Amount, blocks: u64) -> Amount {
        // interest = principal * rate * blocks / 10000
        let interest = (principal.0 * self.interest_rate_bps as u128 * blocks as u128) / 10000;
        Amount(principal.0 + interest)
    }
}

// ---------------------------------------------------------------------------
// Loan Position
// ---------------------------------------------------------------------------

/// A loan position in the lending market.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoanPosition {
    /// Borrower address.
    pub borrower: Hash,
    /// Collateral amount.
    pub collateral: Amount,
    /// Borrowed amount (principal).
    pub borrowed: Amount,
    /// Block when loan was created.
    pub start_block: u64,
    /// Whether the position is liquidated.
    pub liquidated: bool,
}

impl LoanPosition {
    /// Create a new loan position.
    pub fn new(borrower: Hash, collateral: Amount, borrowed: Amount, start_block: u64) -> Self {
        Self {
            borrower,
            collateral,
            borrowed,
            start_block,
            liquidated: false,
        }
    }

    /// Calculate current debt with interest.
    pub fn current_debt(&self, current_block: u64, interest_rate_bps: u16) -> Amount {
        let blocks = current_block.saturating_sub(self.start_block);
        let interest = (self.borrowed.0 * interest_rate_bps as u128 * blocks as u128) / 10000;
        Amount(self.borrowed.0 + interest)
    }

    /// Check if position is liquidatable.
    pub fn is_liquidatable(&self, current_block: u64, market: &LendingMarket) -> bool {
        if self.liquidated {
            return false;
        }
        let current_debt = self.current_debt(current_block, market.interest_rate_bps);
        market.liquidation_threshold(self.collateral, current_debt)
    }
}

// ---------------------------------------------------------------------------
// Lending Manager
// ---------------------------------------------------------------------------

/// Manages lending operations.
pub struct LendingManager {
    markets: Vec<LendingMarket>,
    positions: Vec<LoanPosition>,
}

impl LendingManager {
    /// Create a new lending manager.
    pub fn new() -> Self {
        Self {
            markets: Vec::new(),
            positions: Vec::new(),
        }
    }

    /// Create a new lending market.
    pub fn create_market(
        &mut self,
        collateral_token: Hash,
        borrow_token: Hash,
        ltv_per_mille: u16,
        interest_rate_bps: u16,
    ) -> Result<(), LendingError> {
        let market = LendingManager::new_market(collateral_token, borrow_token, ltv_per_mille, interest_rate_bps);
        self.markets.push(market);
        Ok(())
    }

    /// Helper to create a new market.
    fn new_market(
        collateral_token: Hash,
        borrow_token: Hash,
        ltv_per_mille: u16,
        interest_rate_bps: u16,
    ) -> LendingMarket {
        LendingMarket::new(collateral_token, borrow_token, ltv_per_mille, interest_rate_bps)
    }

    /// Deposit collateral and borrow.
    pub fn borrow(
        &mut self,
        borrower: Hash,
        collateral_token: Hash,
        collateral_amount: Amount,
        borrow_amount: Amount,
        current_block: u64,
    ) -> Result<(), LendingError> {
        let market = self.get_market(collateral_token)?;
        let max_borrow = market.max_borrow(collateral_amount);

        if borrow_amount.0 > max_borrow.0 {
            return Err(LendingError::InsufficientCollateral);
        }

        if self.positions.iter().any(|p| p.borrower == borrower) {
            return Err(LendingError::PositionAlreadyExists);
        }

        let position = LoanPosition::new(borrower, collateral_amount, borrow_amount, current_block);
        self.positions.push(position);

        // Update market totals
        if let Some(m) = self.markets.iter_mut().find(|m| m.collateral_token == collateral_token) {
            m.total_collateral.0 += collateral_amount.0;
            m.total_borrowed.0 += borrow_amount.0;
        }

        Ok(())
    }

    /// Repay a loan.
    pub fn repay(&mut self, borrower: Hash, collateral_token: Hash, repay_amount: Amount, current_block: u64) -> Result<Amount, LendingError> {
        let position = self.get_position(borrower)?;
        let market = self.get_market(collateral_token)?;
        let current_debt = position.current_debt(current_block, market.interest_rate_bps);

        if repay_amount.0 < current_debt.0 {
            return Err(LendingError::InsufficientRepayment);
        }

        // Return collateral
        let collateral_return = position.collateral;
        
        // Update market totals
        let borrowed_principal = position.borrowed.0;
        if let Some(m) = self.markets.iter_mut().find(|m| m.collateral_token == collateral_token) {
            m.total_collateral.0 -= collateral_return.0;
            m.total_borrowed.0 = m.total_borrowed.0.saturating_sub(borrowed_principal);
        }

        // Remove position
        self.positions.retain(|p| p.borrower != borrower);

        Ok(collateral_return)
    }

    /// Liquidate a position.
    pub fn liquidate(&mut self, borrower: Hash, collateral_token: Hash, current_block: u64) -> Result<Amount, LendingError> {
        // Get market first to avoid borrow conflict
        let (interest_rate, ltv_per_mille) = {
            let market = self.get_market(collateral_token)?;
            (market.interest_rate_bps, market.ltv_per_mille)
        };

        let position = self.get_position_mut(borrower)?;

        // Check liquidatable with interest rate
        let current_debt = position.current_debt(current_block, interest_rate);
        let max_borrow = (position.collateral.0 * ltv_per_mille as u128) / 1000;

        if current_debt.0 <= max_borrow {
            return Err(LendingError::NotLiquidatable);
        }

        position.liquidated = true;
        let collateral = position.collateral;
        let borrowed = position.borrowed;

        // Update market totals
        if let Some(m) = self.markets.iter_mut().find(|m| m.collateral_token == collateral_token) {
            m.total_collateral.0 -= collateral.0;
            m.total_borrowed.0 -= borrowed.0;
        }

        Ok(collateral)
    }

    fn get_market(&self, collateral_token: Hash) -> Result<&LendingMarket, LendingError> {
        self.markets
            .iter()
            .find(|m| m.collateral_token == collateral_token)
            .ok_or(LendingError::MarketNotFound)
    }

    fn get_position(&self, borrower: Hash) -> Result<&LoanPosition, LendingError> {
        self.positions
            .iter()
            .find(|p| p.borrower == borrower)
            .ok_or(LendingError::PositionNotFound)
    }

    fn get_position_mut(&mut self, borrower: Hash) -> Result<&mut LoanPosition, LendingError> {
        self.positions
            .iter_mut()
            .find(|p| p.borrower == borrower)
            .ok_or(LendingError::PositionNotFound)
    }
}

impl Default for LendingManager {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors during lending operations.
#[derive(Debug, thiserror::Error)]
pub enum LendingError {
    /// Insufficient collateral for the loan.
    #[error("insufficient collateral")]
    InsufficientCollateral,

    /// Insufficient repayment amount.
    #[error("insufficient repayment")]
    InsufficientRepayment,

    /// Market not found.
    #[error("market not found")]
    MarketNotFound,

    /// Position not found.
    #[error("position not found")]
    PositionNotFound,

    /// Position already exists.
    #[error("position already exists for this borrower")]
    PositionAlreadyExists,

    /// Position cannot be liquidated.
    #[error("position not liquidatable")]
    NotLiquidatable,
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;

    #[test]
    fn test_market_creation() {
        let collateral = Hash([1u8; 32]);
        let borrow = Hash([2u8; 32]);
        let market = LendingMarket::new(collateral, borrow, 150, 10);
        
        assert_eq!(market.ltv_per_mille, 150);
        assert_eq!(market.interest_rate_bps, 10);
    }

    #[test]
    fn test_max_borrow() {
        let collateral = Hash([1u8; 32]);
        let borrow = Hash([2u8; 32]);
        let market = LendingMarket::new(collateral, borrow, 150, 10);
        
        let max = market.max_borrow(Amount(1000));
        assert_eq!(max.0, 150); // 1000 * 150 / 1000 = 150
    }

    #[test]
    fn test_liquidation_threshold() {
        let collateral = Hash([1u8; 32]);
        let borrow = Hash([2u8; 32]);
        let market = LendingMarket::new(collateral, borrow, 150, 10);
        
        // Not liquidatable: borrowed <= max
        assert!(!market.liquidation_threshold(Amount(1000), Amount(150)));
        
        // Liquidatable: borrowed > max
        assert!(market.liquidation_threshold(Amount(1000), Amount(200)));
    }

    #[test]
    fn test_accrue_interest() {
        let collateral = Hash([1u8; 32]);
        let borrow = Hash([2u8; 32]);
        let market = LendingMarket::new(collateral, borrow, 150, 10);
        
        let debt = market.accrue_interest(Amount(1000), 100);
        assert!(debt.0 > 1000);
    }

    #[test]
    fn test_lending_manager() {
        let mut manager = LendingManager::new();
        let collateral = Hash([1u8; 32]);
        let borrow = Hash([2u8; 32]);
        let borrower = Hash([3u8; 32]);
        
        manager.create_market(collateral, borrow, 150, 10).unwrap();
        manager.borrow(borrower, collateral, Amount(1000), Amount(100), 0).unwrap();
        // After 100 blocks at 10 bps/block: interest = 100 * 10 * 100 / 10000 = 10, debt = 110.
        let collateral_return = manager.repay(borrower, collateral, Amount(110), 100).unwrap();
        assert_eq!(collateral_return.0, 1000);
    }

    #[test]
    fn test_undercollateralised_borrow_rejected() {
        let mut manager = LendingManager::new();
        let collateral = Hash([1u8; 32]);
        let borrow = Hash([2u8; 32]);
        let borrower = Hash([3u8; 32]);

        manager.create_market(collateral, borrow, 150, 10).unwrap();
        let result = manager.borrow(borrower, collateral, Amount(1000), Amount(200), 0);
        assert!(matches!(result, Err(LendingError::InsufficientCollateral)));
    }

    #[test]
    fn test_duplicate_borrow_rejected() {
        let mut manager = LendingManager::new();
        let collateral = Hash([1u8; 32]);
        let borrow = Hash([2u8; 32]);
        let borrower = Hash([3u8; 32]);

        manager.create_market(collateral, borrow, 150, 10).unwrap();
        manager.borrow(borrower, collateral, Amount(1000), Amount(100), 0).unwrap();
        let result = manager.borrow(borrower, collateral, Amount(1000), Amount(50), 1);
        assert!(matches!(result, Err(LendingError::PositionAlreadyExists)));
    }

    #[test]
    fn test_liquidate_manager() {
        let mut manager = LendingManager::new();
        let collateral = Hash([1u8; 32]);
        let borrow = Hash([2u8; 32]);
        let borrower = Hash([3u8; 32]);

        manager.create_market(collateral, borrow, 150, 10).unwrap();
        manager.borrow(borrower, collateral, Amount(1000), Amount(150), 0).unwrap();

        let result = manager.liquidate(borrower, collateral, 100);
        assert!(result.is_ok());
        assert_eq!(result.unwrap().0, 1000);
    }
}
