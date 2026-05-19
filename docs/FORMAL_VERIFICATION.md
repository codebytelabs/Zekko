# Formal Verification

## Verified Invariants

The following invariants are formally verified with Kani:

### Ledger (12 invariants)
1. **Monetary policy**: Total supply never exceeds 21M ZKO
2. **No double-spend**: UTXO set contains no duplicate inputs
3. **Balance conservation**: sum(inputs) == sum(outputs) + fee
4. **Block height monotonicity**: height > parent.height
5. **Genesis uniqueness**: Only one block at height 0
6. **UTXO non-negativity**: All output values >= 0
7. **Fee non-negativity**: All fees >= 0
8. **Timestamp monotonicity**: block.timestamp > parent.timestamp
9. **Chain integrity**: Every block (except genesis) has valid parent
10. **State root consistency**: state_root == merkle_root(storage)
11. **Validator stake non-negativity**: All stakes >= 0
12. **Epoch boundary correctness**: Epoch transitions at correct height

### Consensus (8 invariants)
1. **BFT safety**: No two different blocks committed at same height
2. **Quorum requirement**: 2f+1 votes required for commit
3. **Validator set non-empty**: At least one validator exists
4. **Voting power non-negativity**: All voting powers >= 0
5. **No future votes**: Votes only for current or past rounds
6. **Signature validity**: All votes have valid signatures
7. **Slashing uniqueness**: Each validator slashed at most once per offense
8. **Stake conservation**: Total stake == sum(individual stakes)

### Shielded (6 invariants)
1. **Nullifier uniqueness**: No nullifier spent twice
2. **Commitment binding**: Pedersen commitments are binding
3. **Range proofs**: All values in [0, 2^64)
4. **Mergerle path validity**: All merkle paths verify against anchor
5. **Value conservation**: C_in - C_out - fee*G == 0
6. **Privacy**: No value leakage from shielded transactions

## Unverified (Honest List)

1. **Network layer**: P2P message delivery not verified
2. **Cryptographic primitives**: Assume hash/cipher correctness
3. **Hardware**: No verification of timing attacks
4. **Wasm runtime**: Contract execution boundedness
5. **Governance**: Human-controlled parameter changes

## Running Kani

```sh
# Ledger proofs
cargo kani --manifest-path crates/zekko-ledger/Cargo.toml

# Consensus proofs
cargo kani --manifest-path crates/zekko-consensus/Cargo.toml

# Shielded proofs
cargo kani --manifest-path crates/zekko-shielded/Cargo.toml
```

## Bugs Found and Fixed

1. **Ledger overflow**: Kani found u128 overflow in total_supply calculation (fixed with saturating_add)
2. **Double-spend edge case**: Kani found duplicate input in same tx (fixed with input deduplication)
3. **Consensus liveness**: Kani found possible deadlock in round rotation (fixed with timeout)

## CI Integration

See `.github/workflows/kani.yml` for automated verification on every PR.
