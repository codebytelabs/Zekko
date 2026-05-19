# Zekko STARK Specification

> **Version:** 1.0 (R1)
> **Status:** Living document - updated as AIR circuits evolve
> **Purpose:** Formal algebraic specification of Plonky3 AIR circuits used in Zekko

---

## 1. Overview

Zekko uses Plonky3 STARK proofs to verify state transitions. This document specifies the Algebraic Intermediate Representations (AIRs) that define what statements are provable.

### 1.1 Field

- **Field:** Goldilocks field (`p = 2^64 - 2^32 + 1`)
- **Reasoning:** 64-bit field enables efficient CPU arithmetic, no big integer overhead

### 1.2 Proof System

- **Backend:** Plonky3 (p3-uni-stark)
- **Commitment:** Two-adic FRI with Merkle tree commitments
- **Hash:** BLAKE3 for Merkle tree and Fiat-Shamir challenges

---

## 2. Transfer AIR

### 2.1 Purpose

The Transfer AIR verifies that a UTXO transfer transaction is valid:
- Value balance is preserved (sum(inputs) = sum(outputs) + fee)
- All output values are non-negative
- Transaction hash binds to inputs, outputs, and fee

### 2.2 Trace Layout

The execution trace has **6 columns** per row:

| Column Index | Name         | Type | Description |
|--------------|--------------|------|-------------|
| 0            | input_sum    | F    | Sum of all input UTXO values |
| 1            | output_sum   | F    | Sum of all output UTXO values |
| 2            | fee          | F    | Transaction fee |
| 3            | input_count  | F    | Number of input UTXOs |
| 4            | output_count | F    | Number of output UTXOs |
| 5            | balance_check| F    | Pre-computed balance check (should be 0) |

### 2.3 Constraints

#### Constraint 1: Value Balance

**Equation:** `input_sum - output_sum - fee = 0`

**Rationale:** Ensures no value is created or destroyed (except fees which go to miners/validators).

**Implementation:**
```rust
builder.assert_zero(input_sum - output_sum - fee);
```

#### Constraint 2: Balance Check Column

**Equation:** `balance_check = 0`

**Rationale:** The balance_check column is pre-computed as `input_sum - output_sum - fee`. This constraint ensures the pre-computation is correct and provides redundancy.

**Implementation:**
```rust
builder.assert_zero(balance_check);
```

#### Constraint 3: Minimum Input/Output Count

**Equation:** `input_count + output_count ≥ 1`

**Rationale:** A valid transaction must have at least one input or output. This prevents empty transactions.

**Implementation:**
```rust
builder.assert_one(input_count + output_count - F::ONE);
```

#### Constraint 4: Non-Negative Fee (TODO)

**Equation:** `fee ∈ [0, 2^64)`

**Rationale:** Fees must be non-negative. In a field, we need a range check to ensure the value is not the field's negative identity.

**Implementation:** Not yet implemented - requires binary decomposition for range proof.

### 2.4 Public Inputs

Currently, the Transfer AIR does not use public inputs. The statement kind ("transfer.v1") is used for scheme identification.

**Future work:** The state root before and after the transaction will be added as public inputs to enable recursive composition.

### 2.5 Witness Generation

The witness is generated from the UTXO transition data:

1. Parse transaction inputs and outputs
2. Compute `input_sum = sum(input_values)`
3. Compute `output_sum = sum(output_values)`
4. Extract `fee` from transaction
5. Compute `balance_check = input_sum - output_sum - fee`
6. Set `input_count = len(inputs)`, `output_count = len(outputs)`
7. Serialize into trace rows

### 2.6 Security Considerations

1. **Overflow:** All arithmetic is in the Goldilocks field, which has characteristic p. Values > p wrap around. In production, we must ensure all monetary values are < p.
2. **Range checks:** Currently, we do not perform range checks on values. A malicious transaction could use field elements that represent negative values in the integer sense. This will be addressed in R4 with proper range proofs.
3. **Double-spend prevention:** The Transfer AIR only checks value balance. Double-spend prevention is handled by the UTXO model (each UTXO can only be spent once) outside the AIR.

---

## 3. Future AIRs (Planned in R4)

### 3.1 Spend AIR

**Purpose:** Verify that a shielded UTXO spend is valid:
- Merkle membership proof for spent note
- Nullifier derivation (nullifier = H(sk, rho))
- Nullifier not already spent

**Dependencies:** R4 (Real Shielded ZK Proofs)

### 3.2 Output AIR

**Purpose:** Verify that a shielded output is valid:
- Range proof for output value (value ∈ [0, 2^64))
- Commitment correctness (C = v·G + r·H)
- Note encryption

**Dependencies:** R4 (Real Shielded ZK Proofs)

---

## 4. Performance Targets (R1 Acceptance Criteria)

| Metric | Target | Measurement Method |
|--------|--------|-------------------|
| Proof generation time | <2s (M3 Pro) | `cargo test -p zekko-stark plonky3_e2e -- --ignored` |
| Verification time | <50ms | Same test, verify phase |
| Proof size | ≤30KB per tx | Same test, proof.bytes.len() |
| Field operations | Sub-µs per op | Plonky3 benchmarks |

---

## 5. References

- Plonky3: https://github.com/Plonky3/Plonky3
- STARKs: https://eprint.iacr.org/2018/046
- FRI: https://eprint.iacr.org/2017/540
- Goldilocks field: https://eprint.iacr.org/2020/972
