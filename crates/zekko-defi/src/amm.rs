//! AMM (Automated Market Maker) Reference Implementation (R12 of GRAND_PLAN2.md).
//!
//! This module provides a constant-product AMM (x * y = k) implementation
//! for decentralized token swaps on Zekko.

use serde::{Deserialize, Serialize};
use zekko_types::{Amount, Hash};

// ---------------------------------------------------------------------------
// AMM Pool
// ---------------------------------------------------------------------------

/// An AMM pool for trading two tokens.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AmmPool {
    /// Token A address.
    pub token_a: Hash,
    /// Token B address.
    pub token_b: Hash,
    /// Reserve of token A.
    pub reserve_a: Amount,
    /// Reserve of token B.
    pub reserve_b: Amount,
    /// LP token total supply.
    pub lp_supply: Amount,
    /// Pool fee (in basis points, 30 = 0.3%).
    pub fee_bps: u16,
}

impl AmmPool {
    /// Create a new AMM pool.
    pub fn new(token_a: Hash, token_b: Hash, amount_a: Amount, amount_b: Amount, fee_bps: u16) -> Self {
        Self {
            token_a,
            token_b,
            reserve_a: amount_a,
            reserve_b: amount_b,
            lp_supply: amount_a, // Simplified: LP tokens = initial amount_a
            fee_bps,
        }
    }

    /// Calculate output amount for a swap using constant product formula.
    ///
    /// Formula: output_amount = (input_amount * output_reserve) / (input_reserve + input_amount)
    /// With fee: output_amount = (input_amount * (10000 - fee) * output_reserve) / (10000 * input_reserve + input_amount * (10000 - fee))
    pub fn get_output_amount(&self, input_amount: Amount, input_is_a: bool) -> Amount {
        let (input_reserve, output_reserve) = if input_is_a {
            (self.reserve_a.0, self.reserve_b.0)
        } else {
            (self.reserve_b.0, self.reserve_a.0)
        };

        let input_amount = input_amount.0;
        let fee_multiplier = 10000 - self.fee_bps as u128;
        let fee_adjusted_input = match input_amount.checked_mul(fee_multiplier) {
            Some(v) => v,
            None => return Amount(0),
        };
        let numerator = match fee_adjusted_input.checked_mul(output_reserve) {
            Some(v) => v,
            None => return Amount(0),
        };
        let denominator = match input_reserve
            .checked_mul(10000)
            .and_then(|v| v.checked_add(fee_adjusted_input))
        {
            Some(v) => v,
            None => return Amount(0),
        };

        if denominator == 0 {
            return Amount(0);
        }

        Amount(numerator / denominator)
    }

    /// Execute a swap.
    pub fn swap(&mut self, input_amount: Amount, input_is_a: bool) -> Result<Amount, AmmError> {
        if input_amount.0 == 0 {
            return Err(AmmError::ZeroInput);
        }

        let output_reserve = if input_is_a {
            self.reserve_b.0
        } else {
            self.reserve_a.0
        };

        if output_reserve == 0 {
            return Err(AmmError::InsufficientLiquidity);
        }

        let output_amount = self.get_output_amount(input_amount, input_is_a);

        if output_amount.0 == 0 {
            return Err(AmmError::InsufficientLiquidity);
        }

        if output_amount.0 >= output_reserve {
            return Err(AmmError::OutputExceedsReserve {
                output: output_amount.0,
                reserve: output_reserve,
            });
        }

        if input_is_a {
            self.reserve_a.0 += input_amount.0;
            self.reserve_b.0 -= output_amount.0;
        } else {
            self.reserve_b.0 += input_amount.0;
            self.reserve_a.0 -= output_amount.0;
        }

        Ok(output_amount)
    }

    /// Add liquidity to the pool.
    pub fn add_liquidity(&mut self, amount_a: Amount, amount_b: Amount) -> Result<Amount, AmmError> {
        if self.reserve_a.0 == 0 && self.reserve_b.0 == 0 {
            // First liquidity provider
            self.reserve_a = amount_a;
            self.reserve_b = amount_b;
            self.lp_supply = amount_a;
            return Ok(amount_a);
        }

        // Calculate LP tokens to mint based on proportion
        let lp_tokens = (amount_a.0 * self.lp_supply.0) / self.reserve_a.0;
        self.reserve_a.0 += amount_a.0;
        self.reserve_b.0 += amount_b.0;
        self.lp_supply.0 += lp_tokens;

        Ok(Amount(lp_tokens))
    }

    /// Remove liquidity from the pool.
    pub fn remove_liquidity(&mut self, lp_amount: Amount) -> Result<(Amount, Amount), AmmError> {
        if lp_amount.0 > self.lp_supply.0 {
            return Err(AmmError::InsufficientLpTokens);
        }

        let amount_a = (lp_amount.0 * self.reserve_a.0) / self.lp_supply.0;
        let amount_b = (lp_amount.0 * self.reserve_b.0) / self.lp_supply.0;

        self.reserve_a.0 -= amount_a;
        self.reserve_b.0 -= amount_b;
        self.lp_supply.0 -= lp_amount.0;

        Ok((Amount(amount_a), Amount(amount_b)))
    }

    /// Get the current price of token A in terms of token B.
    pub fn price_a_in_b(&self) -> f64 {
        if self.reserve_a.0 == 0 {
            return 0.0;
        }
        self.reserve_b.0 as f64 / self.reserve_a.0 as f64
    }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors during AMM operations.
#[derive(Debug, thiserror::Error)]
pub enum AmmError {
    /// Insufficient liquidity in the pool.
    #[error("insufficient liquidity")]
    InsufficientLiquidity,

    /// Output amount would exceed available reserve.
    #[error("output {output} exceeds reserve {reserve}")]
    OutputExceedsReserve { output: u128, reserve: u128 },

    /// Swap input amount is zero.
    #[error("swap input amount must be non-zero")]
    ZeroInput,

    /// Insufficient LP tokens for withdrawal.
    #[error("insufficient LP tokens")]
    InsufficientLpTokens,

    /// Invalid token pair.
    #[error("invalid token pair")]
    InvalidTokenPair,
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;

    #[test]
    fn test_pool_creation() {
        let token_a = Hash([1u8; 32]);
        let token_b = Hash([2u8; 32]);
        let pool = AmmPool::new(token_a, token_b, Amount(1000), Amount(2000), 30);
        
        assert_eq!(pool.reserve_a.0, 1000);
        assert_eq!(pool.reserve_b.0, 2000);
        assert_eq!(pool.fee_bps, 30);
    }

    #[test]
    fn test_swap_calculation() {
        let token_a = Hash([1u8; 32]);
        let token_b = Hash([2u8; 32]);
        let pool = AmmPool::new(token_a, token_b, Amount(1000), Amount(2000), 30);
        
        let output = pool.get_output_amount(Amount(100), true);
        assert!(output.0 > 0);
        assert!(output.0 < 200); // Due to fee and slippage
    }

    #[test]
    fn test_add_liquidity() {
        let token_a = Hash([1u8; 32]);
        let token_b = Hash([2u8; 32]);
        let mut pool = AmmPool::new(token_a, token_b, Amount(1000), Amount(2000), 30);
        
        let lp_tokens = pool.add_liquidity(Amount(100), Amount(200)).unwrap();
        assert!(lp_tokens.0 > 0);
        assert_eq!(pool.reserve_a.0, 1100);
        assert_eq!(pool.reserve_b.0, 2200);
    }

    #[test]
    fn test_remove_liquidity() {
        let token_a = Hash([1u8; 32]);
        let token_b = Hash([2u8; 32]);
        let mut pool = AmmPool::new(token_a, token_b, Amount(1000), Amount(2000), 30);
        
        let (amount_a, amount_b) = pool.remove_liquidity(Amount(100)).unwrap();
        assert_eq!(amount_a.0, 100);
        assert_eq!(amount_b.0, 200);
    }

    #[test]
    fn test_price() {
        let token_a = Hash([1u8; 32]);
        let token_b = Hash([2u8; 32]);
        let pool = AmmPool::new(token_a, token_b, Amount(1000), Amount(2000), 30);
        
        let price = pool.price_a_in_b();
        assert!((price - 2.0).abs() < 0.01);
    }

    #[test]
    fn test_swap_zero_input_rejected() {
        let token_a = Hash([1u8; 32]);
        let token_b = Hash([2u8; 32]);
        let mut pool = AmmPool::new(token_a, token_b, Amount(1000), Amount(2000), 30);
        assert!(matches!(pool.swap(Amount(0), true), Err(AmmError::ZeroInput)));
    }

    #[test]
    fn test_swap_drain_rejected() {
        let token_a = Hash([1u8; 32]);
        let token_b = Hash([2u8; 32]);
        // Degenerate pool with zero input reserve can produce output == reserve.
        let mut pool = AmmPool::new(token_a, token_b, Amount(0), Amount(1), 0);
        assert!(matches!(
            pool.swap(Amount(1), true),
            Err(AmmError::OutputExceedsReserve { .. })
        ));
    }

    #[test]
    fn test_k_invariant_holds_after_swap() {
        let token_a = Hash([1u8; 32]);
        let token_b = Hash([2u8; 32]);
        let mut pool = AmmPool::new(token_a, token_b, Amount(1_000_000), Amount(2_000_000), 30);
        let k_before = pool.reserve_a.0 * pool.reserve_b.0;
        pool.swap(Amount(50_000), true).unwrap();
        let k_after = pool.reserve_a.0 * pool.reserve_b.0;
        assert!(k_after >= k_before, "k_after={k_after} < k_before={k_before}");
    }

    #[test]
    fn test_swap_roundtrip_price_impact() {
        let token_a = Hash([1u8; 32]);
        let token_b = Hash([2u8; 32]);
        let mut pool = AmmPool::new(token_a, token_b, Amount(10_000), Amount(20_000), 30);
        let out = pool.swap(Amount(100), true).unwrap();
        assert!(out.0 >= 195 && out.0 <= 200, "unexpected output: {}", out.0);
    }
}
