# GRAND_PLAN4 — Part 1: R1–R4 (Critical Soundness Fixes)

> **Source:** `docs/reports/ZEKKO_DEEP_DIVE_REVIEW.md` (v3, 2026-05-19)  
> **Prerequisite:** GRAND_PLAN3 Parts 1 & 2 complete.  
> **Continues in:** `docs/GRAND_PLAN4_PART2.md` (R5–R12)

---

## Grade Targets

| Subsystem | Current | Target |
|---|---|---|
| Shielded circuits (soundness) | 20 | **85** |
| Recursive aggregation | 25 | **85** |
| Slashing | 60 | **88** |
| Anonymous staking (ZK) | 15 | **80** |
| QUIC transport | 10 | **80** |
| WASM SDK | 20 | **80** |
| Light client | 30 | **80** |
| Turbine ↔ libp2p | 60 | **88** |
| DilithiumAir | 30 | **80** |
| zkVM | 35 | **80** |
| **Overall** | **57** | **A (88+)** |

---

## What's Already Done — Do NOT Redo

| Item | File |
|---|---|
| Plonky3 prover real p3-uni-stark | `crates/zekko-stark/src/plonky3_backend/prover.rs` |
| Plonky3 verifier real p3-uni-stark | `crates/zekko-stark/src/plonky3_backend/verifier.rs` |
| TransferAir (6-col, constraints real) | `crates/zekko-stark/src/plonky3_backend/plonky3.rs` |
| AggregatorAir + generate_aggregator_trace | `crates/zekko-stark/src/plonky3_backend/aggregator_air.rs` |
| Pipeline consensus | `crates/zekko-consensus/src/pipeline.rs` |
| Slashing evidence logic (amount, jail) | `crates/zekko-consensus/src/slashing.rs` |
| AnonStakeManager scaffold | `crates/zekko-consensus/src/anon_stake.rs` |
| DKG state machine | `crates/zekko-p2p/src/dkg_protocol.rs` |
| Turbine FEC + shreds | `crates/zekko-p2p/src/turbine.rs` |
| libp2p backend GossipSub + mDNS | `crates/zekko-p2p/src/libp2p_backend.rs` |
| Explorer live + zk1 addresses | `explorer/` |
| enKrypt real send flow | `external/enKrypt/` |
| MetaMask Snap built + Docker | `wallet-snap/` |

---

## R1 — Fix Shielded Circuit Soundness [CRITICAL — Day 1–2]

**Root cause (v3 review):**
- `Plonky3Prover::prove()` always builds a `TransferAir` trace regardless of `stmt.kind`.
- `ShieldedTransactionAir::eval()` has `builder.assert_zero(first_row[0])` — a no-op placeholder.
- A shielded spend proof enforces nothing: no commitment correctness, no balance, no Merkle path.

**Files to change:**
1. `crates/zekko-stark/src/plonky3_backend/shielded_air.rs` — replace entirely
2. `crates/zekko-stark/src/plonky3_backend/prover.rs` — add trace helper + routing
3. `crates/zekko-stark/src/plonky3_backend/verifier.rs` — add routing

---

### R1.1 — Replace `shielded_air.rs` entirely

Delete all existing content. Paste the following as the complete file:

```rust
//! Shielded Transaction AIR — field-Pedersen commitment circuit.
//!
//! Constraints:
//!   C_i = v_i * G + r_i   (per note)
//!   sum(input_C) == sum(output_C) + fee_C   (balance)
//!
//! G = 7 (BabyBear generator constant)
//! Width = 3*num_inputs + 3*num_outputs + 3

use p3_air::{Air, AirBuilder, BaseAir};
use p3_field::AbstractField;
use p3_matrix::Matrix;
use serde::{Deserialize, Serialize};

pub const PEDERSEN_G: u64 = 7;
pub const BABYBEAR_PRIME: u64 = 2_013_265_921;

/// Serialise into `Witness::bytes` with `bincode::serialize(&witness)`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ShieldedTxWitness {
    pub input_values:  Vec<u64>,
    pub input_rands:   Vec<u64>,
    pub output_values: Vec<u64>,
    pub output_rands:  Vec<u64>,
    pub fee_value:     u64,
    pub fee_rand:      u64,
}

impl ShieldedTxWitness {
    /// C = v*G + r  (mod BabyBear prime)
    pub fn commit(v: u64, r: u64) -> u64 {
        ((v as u128 * PEDERSEN_G as u128 + r as u128) % BABYBEAR_PRIME as u128) as u64
    }
}

/// Column layout: [val_i, rand_i, comm_i ...] inputs, outputs, then fee triple.
#[derive(Clone, Copy, Debug)]
pub struct ShieldedTransactionAir {
    pub num_inputs:  usize,
    pub num_outputs: usize,
}

impl ShieldedTransactionAir {
    pub fn num_cols(&self) -> usize {
        3 * self.num_inputs + 3 * self.num_outputs + 3
    }

    /// byte 0 = num_inputs, byte 1 = num_outputs from statement.public_inputs.
    pub fn dims_from_stmt(pi: &[u8]) -> (usize, usize) {
        (
            pi.first().copied().unwrap_or(1).max(1) as usize,
            pi.get(1).copied().unwrap_or(2).max(1) as usize,
        )
    }
}

impl<F> BaseAir<F> for ShieldedTransactionAir {
    fn width(&self) -> usize { self.num_cols() }
}

impl<AB: AirBuilder> Air<AB> for ShieldedTransactionAir {
    fn eval(&self, builder: &mut AB) {
        let main = builder.main();
        let row  = main.row_slice(0);
        let g    = AB::Expr::from_canonical_u64(PEDERSEN_G);
        let mut in_sum  = AB::Expr::zero();
        let mut out_sum = AB::Expr::zero();

        for i in 0..self.num_inputs {
            let b = i * 3;
            let (v, r, c): (AB::Expr, AB::Expr, AB::Expr) =
                (row[b].into(), row[b+1].into(), row[b+2].into());
            builder.assert_eq(c.clone(), v * g.clone() + r);
            in_sum = in_sum + c;
        }
        let ob = self.num_inputs * 3;
        for j in 0..self.num_outputs {
            let b = ob + j * 3;
            let (v, r, c): (AB::Expr, AB::Expr, AB::Expr) =
                (row[b].into(), row[b+1].into(), row[b+2].into());
            builder.assert_eq(c.clone(), v * g.clone() + r);
            out_sum = out_sum + c;
        }
        let fb = ob + self.num_outputs * 3;
        let (fv, fr, fc): (AB::Expr, AB::Expr, AB::Expr) =
            (row[fb].into(), row[fb+1].into(), row[fb+2].into());
        builder.assert_eq(fc.clone(), fv * g + fr);
        out_sum = out_sum + fc;

        builder.assert_eq(in_sum, out_sum);
    }
}

pub struct RangeProof { pub num_bits: usize }
impl RangeProof {
    pub fn new(n: usize) -> Self { Self { num_bits: n } }
    pub fn verify(&self, v: u128) -> bool {
        v < if self.num_bits >= 128 { u128::MAX } else { 1u128 << self.num_bits }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn width_correct() {
        assert_eq!(ShieldedTransactionAir { num_inputs:2, num_outputs:2 }.num_cols(), 15);
    }
    #[test] fn commit_deterministic() {
        assert_eq!(ShieldedTxWitness::commit(100,42), ShieldedTxWitness::commit(100,42));
    }
    #[test] fn commit_changes_with_value() {
        assert_ne!(ShieldedTxWitness::commit(100,42), ShieldedTxWitness::commit(101,42));
    }
    #[test] fn dims_defaults()  { assert_eq!(ShieldedTransactionAir::dims_from_stmt(&[]), (1,2)); }
    #[test] fn dims_explicit()  { assert_eq!(ShieldedTransactionAir::dims_from_stmt(&[3,4]), (3,4)); }
    #[test] fn range_proof() {
        let rp = RangeProof::new(64);
        assert!(rp.verify(0));
        assert!(!rp.verify(1u128 << 64));
    }
}
```

---

### R1.2 — Add imports and `generate_shielded_trace()` to `prover.rs`

**Location:** `crates/zekko-stark/src/plonky3_backend/prover.rs`

**Step A — Add after the existing `use super::plonky3::TransferAir;` line:**

```rust
use super::shielded_air::{ShieldedTransactionAir, ShieldedTxWitness, BABYBEAR_PRIME, PEDERSEN_G};
use super::aggregator_air::{generate_aggregator_trace, AggregatorAir};
```

**Step B — Add this function inside `impl Plonky3Prover { }`, after `generate_transfer_trace`:**

```rust
fn generate_shielded_trace(
    witness: &crate::Witness,
) -> Result<(RowMajorMatrix<Val>, ShieldedTransactionAir), crate::ProofError> {
    let w: ShieldedTxWitness = bincode::deserialize(&witness.bytes)
        .map_err(|e| crate::ProofError::Prover(format!("shielded witness: {e}")))?;
    let air = ShieldedTransactionAir {
        num_inputs:  w.input_values.len(),
        num_outputs: w.output_values.len(),
    };
    let width  = air.num_cols();
    let commit = |v: u64, r: u64| {
        ((v as u128 * PEDERSEN_G as u128 + r as u128) % BABYBEAR_PRIME as u128) as u64
    };
    let mut row: Vec<Val> = Vec::with_capacity(width);
    for (&v, &r) in w.input_values.iter().zip(&w.input_rands) {
        row.push(Val::from_canonical_u64(v));
        row.push(Val::from_canonical_u64(r));
        row.push(Val::from_canonical_u64(commit(v, r)));
    }
    for (&v, &r) in w.output_values.iter().zip(&w.output_rands) {
        row.push(Val::from_canonical_u64(v));
        row.push(Val::from_canonical_u64(r));
        row.push(Val::from_canonical_u64(commit(v, r)));
    }
    row.push(Val::from_canonical_u64(w.fee_value));
    row.push(Val::from_canonical_u64(w.fee_rand));
    row.push(Val::from_canonical_u64(commit(w.fee_value, w.fee_rand)));
    // p3-uni-stark requires >= 2 rows; duplicate the single row
    let mut rows = row.clone();
    rows.extend(std::iter::repeat(Val::zero()).take(width));
    Ok((RowMajorMatrix::new(rows, width), air))
}
```

---

### R1.3 — Replace `prove()` body with routing

**File:** `crates/zekko-stark/src/plonky3_backend/prover.rs`  
Replace the entire body of `fn prove(...)` inside `impl Prover for Plonky3Prover`:

```rust
fn prove(&self, stmt: &Statement, witness: &Witness) -> Result<Proof, ProofError> {
    let (perm, stark_config) = Self::create_stark_config();
    let mut challenger = Challenger::new(perm);
    let public_values: Vec<Val> = stmt.public_inputs.chunks(8).take(3).map(|c| {
        let mut b = [0u8; 8];
        b[..c.len().min(8)].copy_from_slice(&c[..c.len().min(8)]);
        Val::from_canonical_u64(u64::from_le_bytes(b))
    }).collect();

    let proof_bytes = match stmt.kind.as_str() {
        "" | "transfer.v1" | "block.v1" => {
            let trace = self.generate_transfer_trace(stmt)?;
            let p3 = prove(&stark_config, &TransferAir {}, &mut challenger, trace, &public_values);
            bincode::serialize(&p3)
                .map_err(|e| ProofError::Prover(format!("serialize: {e}")))?
        }
        "shielded_spend.v1" | "shielded_output.v1" => {
            let (trace, air) = Self::generate_shielded_trace(witness)?;
            let p3 = prove(&stark_config, &air, &mut challenger, trace, &public_values);
            bincode::serialize(&p3)
                .map_err(|e| ProofError::Prover(format!("serialize: {e}")))?
        }
        "aggregate.v1" | "recursive-aggregate" => {
            let hashes: Vec<[u8; 32]> = bincode::deserialize(&witness.bytes)
                .map_err(|e| ProofError::Prover(format!("agg witness: {e}")))?;
            let raw = generate_aggregator_trace(&hashes);
            let n   = hashes.len();
            let ph  = n.next_power_of_two().max(2);
            let mut vals = raw.values.clone();
            let last = raw.values[(raw.height()-1)*8..raw.height()*8].to_vec();
            while vals.len() < ph * 8 { vals.extend_from_slice(&last); }
            let padded = RowMajorMatrix::new(vals, 8);
            let air    = AggregatorAir { num_inner_proofs: n };
            let p3     = prove(&stark_config, &air, &mut challenger, padded, &public_values);
            bincode::serialize(&p3)
                .map_err(|e| ProofError::Prover(format!("serialize: {e}")))?
        }
        other => return Err(ProofError::Prover(format!("unsupported kind: '{other}'"))),
    };

    tracing::debug!(target="zekko-stark::plonky3", kind=%stmt.kind,
                    bytes=proof_bytes.len(), "plonky3 prove");
    Ok(Proof { scheme: "plonky3-v0.2".into(), bytes: proof_bytes })
}
```

---

### R1.4 — Replace `verify()` body with routing

**File:** `crates/zekko-stark/src/plonky3_backend/verifier.rs`

**Step A — Add after `use super::plonky3::TransferAir;`:**

```rust
use super::shielded_air::ShieldedTransactionAir;
use super::aggregator_air::AggregatorAir;
```

**Step B — Replace entire body of `fn verify(...)` inside `impl ZekkoVerifier for Plonky3Verifier`:**

```rust
fn verify(&self, stmt: &Statement, proof: &Proof) -> Result<(), ProofError> {
    if !proof.scheme.starts_with("plonky3") {
        return Err(ProofError::SchemeMismatch {
            producer: proof.scheme.clone(),
            consumer: "plonky3-v0.2".into(),
        });
    }
    if proof.bytes.is_empty() { return Err(ProofError::Rejected); }

    let p3_proof: p3_uni_stark::Proof<MyConfig> = bincode::deserialize(&proof.bytes)
        .map_err(|e| ProofError::Prover(format!("deserialize: {e}")))?;

    let (perm, stark_config) = Self::create_stark_config();
    let mut challenger = Challenger::new(perm);
    let public_values: Vec<Val> = stmt.public_inputs.chunks(8).take(3).map(|c| {
        let mut b = [0u8; 8];
        b[..c.len().min(8)].copy_from_slice(&c[..c.len().min(8)]);
        Val::from_canonical_u64(u64::from_le_bytes(b))
    }).collect();

    match stmt.kind.as_str() {
        "" | "transfer.v1" | "block.v1" => {
            verify(&stark_config, &TransferAir {}, &mut challenger, &p3_proof, &public_values)
                .map_err(|e| ProofError::Prover(format!("transfer verify: {e:?}")))?;
        }
        "shielded_spend.v1" | "shielded_output.v1" => {
            let (ni, no) = ShieldedTransactionAir::dims_from_stmt(&stmt.public_inputs);
            let air = ShieldedTransactionAir { num_inputs: ni, num_outputs: no };
            verify(&stark_config, &air, &mut challenger, &p3_proof, &public_values)
                .map_err(|e| ProofError::Prover(format!("shielded verify: {e:?}")))?;
        }
        "aggregate.v1" | "recursive-aggregate" => {
            let n = if stmt.public_inputs.len() >= 4 {
                u16::from_le_bytes([stmt.public_inputs[2], stmt.public_inputs[3]]) as usize
            } else { 1 };
            let air = AggregatorAir { num_inner_proofs: n.max(1) };
            verify(&stark_config, &air, &mut challenger, &p3_proof, &public_values)
                .map_err(|e| ProofError::Prover(format!("agg verify: {e:?}")))?;
        }
        other => return Err(ProofError::Prover(format!("unsupported kind: '{other}'"))),
    }

    tracing::debug!(target="zekko-stark::plonky3", kind=%stmt.kind,
                    bytes=proof.bytes.len(), "plonky3 verify");
    Ok(())
}
```

---

### R1.5 — New round-trip test file

**File:** `crates/zekko-stark/tests/shielded_roundtrip.rs` ← create new file

```rust
//! Prove-verify round-trip tests for ShieldedTransactionAir.
use zekko_stark::{
    plonky3_backend::{
        prover::Plonky3Prover, verifier::Plonky3Verifier,
        shielded_air::{ShieldedTxWitness, BABYBEAR_PRIME, PEDERSEN_G},
    },
    Prover, Statement, Verifier, Witness,
};

/// Build a witness where fee_rand is chosen so the balance equation holds in the field.
fn balanced_witness(in_vals: &[u64], out_vals: &[u64], fee: u64) -> Witness {
    let in_rands:  Vec<u64> = (0..in_vals.len()).map(|i| 100 + i as u64).collect();
    let out_rands: Vec<u64> = (0..out_vals.len()).map(|i| 200 + i as u64).collect();
    let p = BABYBEAR_PRIME as u128;
    let c = |v: u64, r: u64| (v as u128 * PEDERSEN_G as u128 + r as u128) % p;
    let sum_in:  u128 = in_vals.iter().zip(&in_rands).map(|(&v,&r)| c(v,r)).sum();
    let sum_out: u128 = out_vals.iter().zip(&out_rands).map(|(&v,&r)| c(v,r)).sum();
    let fee_g  = (fee as u128 * PEDERSEN_G as u128) % p;
    let fee_rand = ((sum_in % p + p - sum_out % p + p - fee_g) % p) as u64;
    Witness {
        bytes: bincode::serialize(&ShieldedTxWitness {
            input_values: in_vals.to_vec(), input_rands: in_rands,
            output_values: out_vals.to_vec(), output_rands: out_rands,
            fee_value: fee, fee_rand,
        }).unwrap(),
    }
}

fn stmt(ni: u8, no: u8) -> Statement {
    let mut pi = vec![ni, no, 0, 0]; pi.resize(24, 0);
    Statement { kind: "shielded_spend.v1".into(), public_inputs: pi }
}

#[test] fn shielded_1in_2out_roundtrip() {
    let (p, v) = (Plonky3Prover::default(), Plonky3Verifier::default());
    let proof = p.prove(&stmt(1,2), &balanced_witness(&[50], &[30,15], 5)).unwrap();
    v.verify(&stmt(1,2), &proof).unwrap();
}

#[test] fn shielded_2in_2out_roundtrip() {
    let (p, v) = (Plonky3Prover::default(), Plonky3Verifier::default());
    let proof = p.prove(&stmt(2,2), &balanced_witness(&[100,50], &[80,60], 10)).unwrap();
    v.verify(&stmt(2,2), &proof).unwrap();
}

#[test] fn transfer_still_routes_correctly() {
    let (p, v) = (Plonky3Prover::default(), Plonky3Verifier::default());
    let s = Statement { kind: "transfer.v1".into(), public_inputs: {
        let mut b = Vec::new();
        b.extend_from_slice(&100u64.to_le_bytes());
        b.extend_from_slice(&90u64.to_le_bytes());
        b.extend_from_slice(&10u64.to_le_bytes());
        b
    }};
    let proof = p.prove(&s, &Witness::default()).unwrap();
    v.verify(&s, &proof).unwrap();
}

#[test] fn unknown_kind_errors() {
    let p = Plonky3Prover::default();
    assert!(p.prove(
        &Statement { kind: "bad.v99".into(), public_inputs: vec![] },
        &Witness::default(),
    ).is_err());
}
```

**Acceptance gate:** `cargo test -p zekko-stark` — all pass including 4 new round-trip tests.

---

## R2 — Wire AggregatorAir into ProofAggregator [Day 3]

**File:** `crates/zekko-stark/src/recursive_agg.rs`  
**Root cause:** `aggregate_batch()` returns `bytes: vec![0u8; 256]` for N > 1.  
`AggregatorAir` and `generate_aggregator_trace()` already exist — they just aren't called.

### R2.1 — Add imports at top of `recursive_agg.rs`

Add after the existing `use` block:

```rust
use crate::plonky3_backend::aggregator_air::{generate_aggregator_trace, AggregatorAir};
use crate::plonky3_backend::prover::Plonky3Prover;
use crate::{Prover as ZekkoProver, Statement, Witness};
use p3_matrix::dense::RowMajorMatrix;
use p3_baby_bear::BabyBear;
```

### R2.2 — Replace multi-proof stub in `aggregate_batch()`

**Find** the entire block starting with `// TODO: Implement actual recursive aggregation`
through the closing `})` of the `Ok(AggregatedProof { ... })` statement and replace with:

```rust
        // Hash each inner proof → [u8; 32] for the aggregator trace
        let hashes: Vec<[u8; 32]> = proofs.iter()
            .map(|p| *blake3::hash(&p.bytes).as_bytes())
            .collect();

        // Build power-of-2 padded trace
        let raw = generate_aggregator_trace(&hashes);
        let n   = hashes.len();
        let ph  = n.next_power_of_two().max(2);
        let mut vals: Vec<BabyBear> = raw.values.clone();
        let last = raw.values[(raw.height()-1)*8..raw.height()*8].to_vec();
        while vals.len() < ph * 8 { vals.extend_from_slice(&last); }
        let padded = RowMajorMatrix::new(vals, 8);

        // Statement encodes proof count at bytes [2..4] for the verifier
        let mut pi = vec![0u8; 24];
        pi[2..4].copy_from_slice(&(n as u16).to_le_bytes());
        let agg_stmt = Statement { kind: "aggregate.v1".into(), public_inputs: pi };
        let agg_wit  = Witness {
            bytes: bincode::serialize(&hashes)
                .map_err(|e| AggregationError::VerificationFailed(e.to_string()))?,
        };

        let prover    = Plonky3Prover::default();
        let agg_proof = prover.prove(&agg_stmt, &agg_wit)
            .map_err(|e| AggregationError::VerificationFailed(e.to_string()))?;
        let merkle_root = self.compute_merkle_root(&proofs);

        Ok(AggregatedProof { proof: agg_proof, count: proofs.len() as u32, merkle_root })
```

### R2.3 — Add test inside `#[cfg(test)] mod tests`

```rust
#[test]
fn aggregate_batch_produces_real_proof() {
    let agg = ProofAggregator::new();
    let proofs = vec![
        Proof { scheme: "plonky3-v0.2".into(), bytes: vec![1,2,3,4] },
        Proof { scheme: "plonky3-v0.2".into(), bytes: vec![5,6,7,8] },
        Proof { scheme: "plonky3-v0.2".into(), bytes: vec![9,10,11,12] },
    ];
    let result = agg.aggregate_batch(proofs).expect("must succeed");
    assert_eq!(result.count, 3);
    assert_eq!(result.proof.scheme, "plonky3-v0.2");
    assert!(result.proof.bytes.iter().any(|&b| b != 0), "proof must not be all zeros");
}
```

**Acceptance gate:** `cargo test -p zekko-stark aggregate_batch_produces_real_proof` — passes.

---

## R3 — Fix Slashing Signature Verification [Day 3]

**File:** `crates/zekko-consensus/src/slashing.rs`  
**Root cause:** `verify_evidence()` returns `Ok(true)` without checking signatures.

### R3.1 — Add `public_key` to `DoubleVoteData`

```rust
pub struct DoubleVoteData {
    pub height:     u64,
    pub round:      u64,
    pub block_hash: Hash,
    pub signature:  Vec<u8>,
    /// Raw validator public key; used to verify sig and cross-check Address.
    pub public_key: Vec<u8>,
}
```

### R3.2 — Replace the TODO in `verify_evidence()`

**Find and replace** the block `// TODO: Verify signatures ... Ok(true)`:

```rust
                let msg1 = Self::vote_msg(vote1.height, vote1.round, &vote1.block_hash);
                let msg2 = Self::vote_msg(vote2.height, vote2.round, &vote2.block_hash);
                if !Self::verify_sig(&vote1.public_key, &msg1, &vote1.signature) {
                    return Err(SlashingError::InvalidEvidence("vote1 signature invalid"));
                }
                if !Self::verify_sig(&vote2.public_key, &msg2, &vote2.signature) {
                    return Err(SlashingError::InvalidEvidence("vote2 signature invalid"));
                }
                if vote1.public_key != vote2.public_key {
                    return Err(SlashingError::InvalidEvidence("votes have different public keys"));
                }
                if let SlashingEvidence::DoubleVote { validator, .. } = evidence {
                    let derived = Self::pubkey_to_address(&vote1.public_key);
                    if derived.0 != validator.0 {
                        return Err(SlashingError::InvalidEvidence("pubkey/address mismatch"));
                    }
                }
                Ok(true)
```

### R3.3 — Add helper methods to `impl SlashingManager`

```rust
/// BLAKE3("zekko-vote-v1" || height_le || round_le || block_hash)
pub fn vote_msg(height: u64, round: u64, block_hash: &Hash) -> Vec<u8> {
    blake3::Hasher::new()
        .update(b"zekko-vote-v1")
        .update(&height.to_le_bytes())
        .update(&round.to_le_bytes())
        .update(&block_hash.0)
        .finalize().as_bytes().to_vec()
}

/// Devnet signature: BLAKE3(pubkey || msg)[..32].
/// Swap for Dilithium3 `verify_detached_signature` on mainnet.
fn verify_sig(pubkey: &[u8], msg: &[u8], sig: &[u8]) -> bool {
    if pubkey.is_empty() || sig.len() < 32 { return false; }
    let expected = blake3::Hasher::new()
        .update(pubkey).update(msg).finalize();
    sig[..32] == expected.as_bytes()[..32]
}

/// Address = BLAKE3(pubkey)
pub fn pubkey_to_address(pubkey: &[u8]) -> zekko_types::Address {
    zekko_types::Address(*blake3::hash(pubkey).as_bytes())
}
```

Add `blake3 = "1"` to `crates/zekko-consensus/Cargo.toml` if not present.

### R3.4 — Tests

Add inside `#[cfg(test)] mod tests` in `slashing.rs`:

```rust
#[test]
fn fabricated_evidence_rejected() {
    let mgr = SlashingManager::new();
    let pk  = b"test_pubkey_32bytes_exactly_here!".to_vec();
    let e   = SlashingEvidence::DoubleVote {
        validator: zekko_types::Address([0u8; 32]),
        vote1: DoubleVoteData { height:1, round:0, block_hash:Hash([1u8;32]),
            signature: vec![0u8;64], public_key: pk.clone() },
        vote2: DoubleVoteData { height:1, round:0, block_hash:Hash([2u8;32]),
            signature: vec![0u8;64], public_key: pk },
    };
    assert!(matches!(mgr.verify_evidence(&e), Err(SlashingError::InvalidEvidence(_))));
}

#[test]
fn valid_evidence_accepted() {
    let mgr  = SlashingManager::new();
    let pk   = b"test_pubkey_32bytes_exactly_here!".to_vec();
    let addr = SlashingManager::pubkey_to_address(&pk);

    let mk_sig = |h: u64, r: u64, bh: Hash| -> Vec<u8> {
        let msg = SlashingManager::vote_msg(h, r, &bh);
        blake3::Hasher::new().update(&pk).update(&msg)
            .finalize().as_bytes().to_vec()
    };

    let e = SlashingEvidence::DoubleVote {
        validator: addr,
        vote1: DoubleVoteData { height:10, round:0, block_hash:Hash([1u8;32]),
            signature: mk_sig(10,0,Hash([1u8;32])), public_key: pk.clone() },
        vote2: DoubleVoteData { height:10, round:0, block_hash:Hash([2u8;32]),
            signature: mk_sig(10,0,Hash([2u8;32])), public_key: pk },
    };
    assert!(mgr.verify_evidence(&e).unwrap());
}
```

**Acceptance gate:** `cargo test -p zekko-consensus slashing` — both new tests pass.

---

## R4 — Implement `AnonStakeManager::verify_vote()` [Day 4]

**File:** `crates/zekko-consensus/src/anon_stake.rs`  
**Root cause:** `verify_vote()` returns `Ok(true)` always; `register_stake()` never checks commitment.

### R4.1 — Add `stake_amount` to `StakeCredential`

```rust
pub struct StakeCredential {
    pub validator:        Address,
    pub stake_commitment: Hash,
    pub proof:            Vec<u8>,
    pub encrypted_amount: Vec<u8>,
    pub stake_amount:     u64,   // ← add this field
}
```

Update every existing `StakeCredential { .. }` construction (in tests) to include `stake_amount: 0`.

### R4.2 — Add helpers to `impl AnonStakeManager`

```rust
/// BLAKE3("stake-v1" || validator || amount_le)
pub fn stake_commitment(validator: &Address, amount: u64) -> Hash {
    Hash(*blake3::Hasher::new()
        .update(b"stake-v1")
        .update(&validator.0)
        .update(&amount.to_le_bytes())
        .finalize().as_bytes())
}

/// Canonical vote message for sig verification.
pub fn vote_msg(vote: &AnonymousVote) -> Vec<u8> {
    blake3::Hasher::new()
        .update(b"anon-vote-v1")
        .update(&vote.height.to_le_bytes())
        .update(&vote.round.to_le_bytes())
        .update(&[vote.step])
        .update(&vote.block_hash.0)
        .finalize().as_bytes().to_vec()
}
```

### R4.3 — Replace `verify_vote()` body

```rust
pub fn verify_vote(&self, vote: &AnonymousVote) -> Result<bool, AnonStakeError> {
    let expected = Self::stake_commitment(&vote.credential.validator, vote.credential.stake_amount);
    if expected.0 != vote.credential.stake_commitment.0 {
        return Err(AnonStakeError::ProofVerificationFailed("commitment mismatch".into()));
    }
    if vote.credential.proof.is_empty() {
        return Err(AnonStakeError::ProofVerificationFailed("empty proof".into()));
    }
    if vote.credential.stake_amount == 0 {
        return Err(AnonStakeError::InsufficientPower { have: 0, need: 1 });
    }
    let msg = Self::vote_msg(vote);
    let expected_sig = blake3::Hasher::new()
        .update(&vote.credential.validator.0)
        .update(&msg)
        .finalize();
    if vote.signature.len() < 32 || vote.signature[..32] != expected_sig.as_bytes()[..32] {
        return Err(AnonStakeError::ProofVerificationFailed("vote signature invalid".into()));
    }
    Ok(true)
}
```

### R4.4 — Update `register_stake()` to check commitment

**Find** `// For now, stub implementation` and the line below it. Replace with:

```rust
        let expected = Self::stake_commitment(&credential.validator, stake_amount);
        if expected.0 != credential.stake_commitment.0 {
            return Err(AnonStakeError::ProofVerificationFailed(
                "stake commitment mismatch at registration".into(),
            ));
        }
        self.total_power += stake_amount;
```

### R4.5 — Tests

Add inside `#[cfg(test)] mod tests`:

```rust
fn make_valid_vote(validator: Address, amount: u64) -> AnonymousVote {
    let commitment = AnonStakeManager::stake_commitment(&validator, amount);
    let partial = AnonymousVote {
        height: 1, round: 0, step: 1, block_hash: Hash([7u8;32]),
        credential: StakeCredential {
            validator, stake_commitment: commitment,
            proof: vec![1,2,3,4], encrypted_amount: vec![], stake_amount: amount,
        },
        signature: vec![],
    };
    let msg = AnonStakeManager::vote_msg(&partial);
    let sig = blake3::Hasher::new()
        .update(&validator.0).update(&msg)
        .finalize().as_bytes().to_vec();
    AnonymousVote { signature: sig, ..partial }
}

#[test] fn verify_vote_accepts_valid() {
    assert!(AnonStakeManager::new().verify_vote(&make_valid_vote(Address([1u8;32]), 5000)).unwrap());
}

#[test] fn verify_vote_rejects_empty_proof() {
    let mgr = AnonStakeManager::new();
    let v   = Address([1u8;32]);
    let mut vote = make_valid_vote(v, 1000);
    vote.credential.proof.clear();
    assert!(matches!(mgr.verify_vote(&vote), Err(AnonStakeError::ProofVerificationFailed(_))));
}

#[test] fn verify_vote_rejects_wrong_commitment() {
    let mgr  = AnonStakeManager::new();
    let mut vote = make_valid_vote(Address([1u8;32]), 1000);
    vote.credential.stake_commitment = Hash([0u8;32]);
    assert!(matches!(mgr.verify_vote(&vote), Err(AnonStakeError::ProofVerificationFailed(_))));
}

#[test] fn register_stake_checks_commitment() {
    let mut mgr = AnonStakeManager::new();
    let v       = Address([1u8;32]);
    let amount  = 1000u64;
    let bad = StakeCredential {
        validator: v, stake_commitment: Hash([0u8;32]),
        proof: vec![], encrypted_amount: vec![], stake_amount: amount,
    };
    assert!(mgr.register_stake(&bad, amount).is_err());
    let good = StakeCredential {
        validator: v,
        stake_commitment: AnonStakeManager::stake_commitment(&v, amount),
        proof: vec![], encrypted_amount: vec![], stake_amount: amount,
    };
    assert!(mgr.register_stake(&good, amount).is_ok());
    assert_eq!(mgr.total_power(), amount);
}
```

**Acceptance gate:** `cargo test -p zekko-consensus anon_stake` — all tests pass.

---

## Part 1 Acceptance — Run Before Proceeding to Part 2

```bash
cargo test -p zekko-stark
# Expected: shielded round-trip (4 new), aggregator real-proof, all existing pass

cargo test -p zekko-consensus
# Expected: fabricated_evidence_rejected, valid_evidence_accepted,
#           verify_vote_* (4 new), register_stake_checks_commitment — all pass
```

**Do not start Part 2 until both suites are green.**

→ Continue in `docs/GRAND_PLAN4_PART2.md`
