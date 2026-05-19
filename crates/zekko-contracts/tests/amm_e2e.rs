//! End-to-end test for AMM contract execution.

use zekko_contracts::{Contract, Context, ContractError};

/// Simple AMM contract for testing.
struct AmmContract {
    token_a_reserve: u128,
    token_b_reserve: u128,
    lp_tokens: u128,
}

impl AmmContract {
    fn new() -> Self {
        Self {
            token_a_reserve: 0,
            token_b_reserve: 0,
            lp_tokens: 0,
        }
    }

    fn add_liquidity(&mut self, amount_a: u128, amount_b: u128) -> Result<u128, ContractError> {
        if amount_a == 0 || amount_b == 0 {
            return Err(ContractError::InvalidCalldata("amounts must be > 0".to_string()));
        }
        
        self.token_a_reserve += amount_a;
        self.token_b_reserve += amount_b;
        
        // Simplified LP token calculation
        let lp_tokens = (amount_a + amount_b) / 2;
        self.lp_tokens += lp_tokens;
        
        Ok(lp_tokens)
    }

    fn swap(&mut self, input_amount: u128, input_is_a: bool) -> Result<u128, ContractError> {
        if input_amount == 0 {
            return Err(ContractError::InvalidCalldata("input amount must be > 0".to_string()));
        }

        let (input_reserve, output_reserve) = if input_is_a {
            (self.token_a_reserve, self.token_b_reserve)
        } else {
            (self.token_b_reserve, self.token_a_reserve)
        };

        if input_reserve == 0 || output_reserve == 0 {
            return Err(ContractError::InvalidCalldata("no liquidity".to_string()));
        }

        // Constant product formula: x * y = k
        // output = (input * output_reserve) / (input_reserve + input)
        let output_amount = (input_amount * output_reserve) / (input_reserve + input_amount);

        if output_amount == 0 {
            return Err(ContractError::InvalidCalldata("insufficient output".to_string()));
        }

        if input_is_a {
            self.token_a_reserve += input_amount;
            self.token_b_reserve -= output_amount;
        } else {
            self.token_b_reserve += input_amount;
            self.token_a_reserve -= output_amount;
        }

        Ok(output_amount)
    }
}

#[test]
fn amm_add_liquidity() {
    let mut amm = AmmContract::new();
    
    let lp_tokens = amm.add_liquidity(1000, 2000).unwrap();
    assert_eq!(lp_tokens, 1500);
    assert_eq!(amm.token_a_reserve, 1000);
    assert_eq!(amm.token_b_reserve, 2000);
    assert_eq!(amm.lp_tokens, 1500);
}

#[test]
fn amm_swap_a_to_b() {
    let mut amm = AmmContract::new();
    amm.add_liquidity(1000, 2000).unwrap();
    
    let output = amm.swap(100, true).unwrap();
    assert!(output > 0);
    assert!(output < 200); // Should be less than proportional due to slippage
}

#[test]
fn amm_swap_insufficient_liquidity() {
    let mut amm = AmmContract::new();
    
    let result = amm.swap(100, true);
    assert!(result.is_err());
}

#[test]
fn amm_zero_amount_rejected() {
    let mut amm = AmmContract::new();
    
    let result = amm.add_liquidity(0, 100);
    assert!(result.is_err());
    
    let result = amm.swap(0, true);
    assert!(result.is_err());
}
