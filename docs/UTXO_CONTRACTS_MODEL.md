# Zekko UTXO Contracts Model

## Overview

Zekko combines a UTXO-based transaction model with smart contract capabilities through a zkVM-based contract execution system. This document describes how contracts interact with the UTXO model.

## UTXO Model

### Transaction Structure

Each transaction consumes existing UTXOs (inputs) and creates new UTXOs (outputs):

```
Transaction {
    inputs: Vec<UtxoInput>,
    outputs: Vec<UtxoOutput>,
    contract_calls: Vec<ContractCall>,  // Optional contract executions
}
```

### UTXO Types

1. **Transparent UTXOs**: Standard UTXOs with public amounts and addresses
2. **Shielded UTXOs**: Privacy-preserving UTXOs with encrypted amounts and zero-knowledge proofs

## Contract Integration

### Contract Execution Flow

1. **Transaction Submission**: User submits a transaction with contract calls
2. **Validation**: Node validates transaction syntax and signature
3. **Contract Execution**: For each contract call:
   - Load contract bytecode
   - Execute in zkVM
   - Generate STARK proof
4. **Proof Verification**: Verify STARK proof on-chain
5. **State Update**: Apply contract state changes to UTXO set

### Contract Storage

Contract state is stored in a Sparse Merkle Tree (SMT):

```
ContractStorage {
    storage_root: Hash,  // Root of SMT
    storage: StorageSmt, // 256-bit key-value pairs
}
```

### Contract Context

Each contract execution receives a context:

```
Context {
    caller: Address,      // Transaction sender
    contract: Address,    // Contract address
    value: Amount,        // Value sent to contract
    block_height: u64,    // Current block height
    block_timestamp: u64, // Current block timestamp
    storage: StorageMap,  // Contract storage
}
```

## Contract Types

### AMM (Automated Market Maker)

Implements constant-product AMM for token swaps:

```rust
struct AmmContract {
    token_a_reserve: u128,
    token_b_reserve: u128,
    lp_tokens: u128,
}
```

**Functions:**
- `add_liquidity(amount_a, amount_b) -> lp_tokens`
- `remove_liquidity(lp_tokens) -> (amount_a, amount_b)`
- `swap(input_amount, input_is_a) -> output_amount`

### Escrow

Time-locked escrow for conditional payments:

```rust
struct EscrowContract {
    sender: Address,
    recipient: Address,
    amount: Amount,
    release_time: u64,
}
```

**Functions:**
- `create(sender, recipient, amount, release_time)`
- `claim()` (only callable by recipient after release_time)
- `refund()` (only callable by sender before release_time)

### Multi-sig

Multi-signature wallet for threshold spending:

```rust
struct MultiSigContract {
    owners: Vec<Address>,
    threshold: u8,
    approvals: Vec<Address>,
}
```

**Functions:**
- `propose_tx(recipient, amount)`
- `approve_tx(tx_id)`
- `execute_tx(tx_id)`

## Proof System

### STARK Proofs

All contract executions generate STARK proofs using Plonky3:

- **No trusted setup**: Transparent proof system
- **Post-quantum secure**: Based on hash-based cryptography
- **Efficient verification**: O(log n) verification time

### Proof Verification

On-chain verification checks:

1. Proof validity using Plonky3 verifier
2. Public inputs match expected values
3. Storage root matches chain state
4. Gas limit was respected

## Gas Model

Contract execution is metered by gas:

- Each operation consumes gas
- Gas limit specified in transaction
- Transaction fails if gas exceeded
- Gas price determined by market (future)

## Security Considerations

### Reentrancy Prevention

Contracts should not call external contracts mid-execution. The zkVM execution model naturally prevents reentrancy.

### Integer Overflow

All arithmetic is checked for overflow. The zkVM ensures safe arithmetic operations.

### State Consistency

Contract state changes are atomic - either all succeed or all fail.

## Future Extensions

- Contract composability (calling other contracts)
- Event logging for off-chain indexing
- Native token support for custom tokens
- Cross-chain contract calls
