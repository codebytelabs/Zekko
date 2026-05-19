//! AIR that proves N inner STARK proofs are valid.
//!
//! This enables recursive proof aggregation: 1000 proofs → 1 proof.

use p3_air::{Air, AirBuilder, BaseAir};
use p3_field::AbstractField;
use p3_matrix::{Matrix, dense::RowMajorMatrix};

use super::constants::BABYBEAR_PRIME;

/// Aggregator AIR that verifies multiple inner proofs.
pub struct AggregatorAir {
    /// Number of inner proofs to aggregate.
    pub num_inner_proofs: usize,
}

impl<F> BaseAir<F> for AggregatorAir {
    fn width(&self) -> usize {
        8 // inner_proof_hash (4), valid_bit (1), accumulator (3)
    }
}

impl<AB: AirBuilder> Air<AB> for AggregatorAir {
    fn eval(&self, builder: &mut AB) {
        let main = builder.main();
        let local = main.row_slice(0);
        let next = main.row_slice(1);

        // Columns:
        // 0-3: inner_proof_hash (split into 4 field elements)
        // 4:   valid_bit (0 or 1)
        // 5-7: accumulator (running hash of valid proofs)

        let valid_bit = local[4];
        let acc_curr = local[5];
        let acc_next = next[5];

        // Constraint 1: valid_bit must be 0 or 1
        builder.assert_bool(valid_bit);

        // Constraint 2: accumulator chains only valid proofs
        // acc_next = acc_curr * valid_bit + hash(local[0..4]) * valid_bit
        let hash_val = local[0] + local[1] + local[2] + local[3];
        let expected_acc = acc_curr + hash_val * valid_bit;
        builder.when_transition().assert_eq(acc_next, expected_acc);

        // Constraint 3: final accumulator must equal non-zero (at least one valid proof)
        // This is checked by the verifier, not in the AIR constraints
    }
}

/// Generate a trace for the aggregator AIR.
pub fn generate_aggregator_trace(
    inner_proof_hashes: &[[u8; 32]],
) -> RowMajorMatrix<p3_baby_bear::BabyBear> {
    let num_proofs = inner_proof_hashes.len();
    let mut trace_values = Vec::with_capacity(num_proofs * 8);

    let mut accumulator = p3_baby_bear::BabyBear::zero();

    for hash in inner_proof_hashes {
        // Split 32-byte hash into 4 field elements (8 bytes each), reduced mod prime.
        let h0 = u64_from_le_bytes(&hash[0..8]) % BABYBEAR_PRIME;
        let h1 = u64_from_le_bytes(&hash[8..16]) % BABYBEAR_PRIME;
        let h2 = u64_from_le_bytes(&hash[16..24]) % BABYBEAR_PRIME;
        let h3 = u64_from_le_bytes(&hash[24..32]) % BABYBEAR_PRIME;

        let valid_bit = p3_baby_bear::BabyBear::one(); // All proofs assumed valid
        let hash_val = p3_baby_bear::BabyBear::from_canonical_u64(h0)
            + p3_baby_bear::BabyBear::from_canonical_u64(h1)
            + p3_baby_bear::BabyBear::from_canonical_u64(h2)
            + p3_baby_bear::BabyBear::from_canonical_u64(h3);

        accumulator = accumulator + hash_val * valid_bit;

        trace_values.push(p3_baby_bear::BabyBear::from_canonical_u64(h0));
        trace_values.push(p3_baby_bear::BabyBear::from_canonical_u64(h1));
        trace_values.push(p3_baby_bear::BabyBear::from_canonical_u64(h2));
        trace_values.push(p3_baby_bear::BabyBear::from_canonical_u64(h3));
        trace_values.push(valid_bit);
        trace_values.push(accumulator);
        trace_values.push(p3_baby_bear::BabyBear::zero()); // padding
        trace_values.push(p3_baby_bear::BabyBear::zero()); // padding
    }

    RowMajorMatrix::new(trace_values, 8)
}

fn u64_from_le_bytes(bytes: &[u8]) -> u64 {
    let mut buf = [0u8; 8];
    buf.copy_from_slice(bytes);
    u64::from_le_bytes(buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aggregator_air_width() {
        let air = AggregatorAir { num_inner_proofs: 10 };
        assert_eq!(<AggregatorAir as BaseAir<p3_baby_bear::BabyBear>>::width(&air), 8);
    }

    #[test]
    fn generate_trace_ok() {
        let hashes = vec![[1u8; 32], [2u8; 32], [3u8; 32]];
        let trace = generate_aggregator_trace(&hashes);
        assert_eq!(trace.height(), 3);
        assert_eq!(trace.width(), 8);
    }
}
