# Zekko DeFi Primer

## How Uniswap Works on UTXO

### 1. Deposit Phase

User sends UTXOs to contract address with `amm_deposit` method:

```
TxIn:  1000 token_a + 1000 token_b (from user)
TxOut: AMM liquidity token (to user)
```

### 2. Swap Execution

AMM executes constant-product formula in zkVM:

```
x * y = k
(x + dx) * (y - dy) = k
dy = y - k / (x + dx)
```

State stored in per-contract Sparse Merkle Tree.

### 3. Withdrawal Phase

User burns liquidity tokens, receives proportional reserves:

```
TxIn:  Liquidity tokens (from user)
TxOut: token_a + token_b (proportional)
```

## Why Not Cardano eUTXO?

| Feature | Cardano eUTXO | Zekko UTXO |
|---------|--------------|------------|
| Contract state | Datum (limited) | Sparse Merkle Tree |
| Execution | On-chain | zkVM with STARK proof |
| Parallelism | Deterministic | Full parallel (no contention) |
| Privacy | None | Shielded UTXOs + zk proofs |

## Lending Protocol

### Collateral Deposit

1. User deposits ZKO as collateral
2. Collateral value = price_oracle * amount * collateral_factor (0.75)
3. Borrow limit computed in zkVM

### Liquidation

Triggered when: `borrowed_value > collateral_value * 0.85`

Liquidator repays debt, receives collateral + 5% bonus.

## Stablecoin (zUSD)

- Over-collateralized: 150% ZKO backing
- Mint: deposit ZKO, mint zUSD (≤ 2/3 collateral value)
- Stability: interest rate adjusts based on peg deviation
