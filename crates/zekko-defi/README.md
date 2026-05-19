# DeFi Reference Bundle (R12)

## Overview

This crate provides reference implementations for common DeFi primitives on Zekko:
- **AMM**: Constant-product automated market maker (x * y = k)
- **Lending**: Collateralized lending protocol with liquidation
- **Stablecoin**: Collateral-backed stablecoin with mint/burn

## Components

### AMM (Automated Market Maker)

**File:** `src/amm.rs`

**Features:**
- Constant-product formula (x * y = k)
- 0.3% default fee (configurable)
- Swap with slippage calculation
- Add/remove liquidity with LP tokens
- Price calculation

**Usage:**
```rust
use zekko_defi::AmmPool;

let pool = AmmPool::new(token_a, token_b, Amount(1000), Amount(2000), 30);
let output = pool.swap(Amount(100), true)?;
```

### Lending Protocol

**File:** `src/lending.rs`

**Features:**
- Collateralized borrowing
- Configurable collateralization ratio (default 150%)
- Interest accrual per block
- Liquidation mechanism
- Lending market management

**Usage:**
```rust
use zekko_defi::LendingManager;

let mut manager = LendingManager::new();
manager.create_market(collateral_token, borrow_token, 150, 10)?;
manager.borrow(borrower, collateral_token, Amount(1000), Amount(100), block)?;
```

### Stablecoin

**File:** `src/stablecoin.rs`

**Features:**
- Collateral-backed minting
- Configurable collateral ratio (default 100%)
- Burn to reclaim collateral
- Collateralization ratio monitoring

**Usage:**
```rust
use zekko_defi::Stablecoin;

let mut stablecoin = Stablecoin::new("Zekko USD".to_string(), "ZUSD".to_string(), 100);
stablecoin.mint(Amount(1000), Amount(1000))?;
```

## Testing

Run tests for all modules:

```bash
cargo test -p zekko-defi
```

## Security Considerations

- AMM: Vulnerable to impermanent loss
- Lending: Requires liquidation monitoring
- Stablecoin: Requires over-collateralization for safety

## Future Work

- Flash loans
- Multi-collateral lending
- Algorithmic stablecoin with rebasing
- Yield farming incentives
- Governance integration
