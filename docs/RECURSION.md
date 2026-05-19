# Recursive Proof Aggregation

## Overview

Zekko uses recursive proof aggregation to compress N individual STARK proofs into a single proof, enabling:

- **Light clients**: Verify 1000 blocks with one proof
- **Scalability**: Proof size stays constant regardless of transaction count
- **Efficiency**: O(1) verification time for arbitrary batch sizes

## Architecture

```
1000 Transfer Proofs
    → Aggregator AIR (Merkle tree of proof hashes)
        → Single Aggregated Proof (≤ 200KB)
            → Light Client Verifier (≤ 100ms)
```

## Aggregator AIR

The `AggregatorAir` constraint system:

1. **Input**: N inner proof hashes
2. **Trace**: Each row represents one inner proof
   - Columns 0-3: inner_proof_hash (4 field elements)
   - Column 4: valid_bit (0 or 1)
   - Columns 5-7: running accumulator
3. **Constraints**:
   - valid_bit is boolean
   - accumulator chains only valid proofs
   - Final accumulator equals aggregate root

## Benchmarks

| Metric | Target | Status |
|---|---|---|
| Aggregate 1000 proofs | < 30s | ⏳ Pending |
| Aggregate proof size | ≤ 200KB | ⏳ Pending |
| Aggregate verification | < 100ms | ⏳ Pending |

## Usage

```rust
use zekko_stark::recursive_agg::ProofAggregator;
use zekko_types::Proof;

let aggregator = ProofAggregator::new();
let proofs: Vec<Proof> = vec![...]; // 1000 proofs

// Aggregate
let agg = aggregator.aggregate_batch(proofs).unwrap();

// Verify
let valid = aggregator.verify_aggregation(&agg, &proofs).unwrap();
assert!(valid);
```

## Light Client Integration

The `LightClient` uses `verify_aggregate_proof` to validate block ranges:

```rust
let valid = lc.verify_aggregate_proof(&agg_proof, 100..1100)?;
```

## Future Work

- **Recursive recursion**: Aggregate already-aggregated proofs
- **Streaming aggregation**: Add proofs incrementally
- **SNARK wrapping**: Wrap STARK aggregate in SNARK for Ethereum verification
