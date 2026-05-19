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

/// Pedersen commitment generator G = 7.
///
/// Security warning: this constant is for development/testnet usage.
/// Mainnet should derive and audit a canonical generator before launch.
pub use super::constants::PEDERSEN_G;
pub use super::constants::BABYBEAR_PRIME;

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
    use proptest::prop_assert_eq;

    #[test]
    fn width_correct() {
        assert_eq!(ShieldedTransactionAir { num_inputs:2, num_outputs:2 }.num_cols(), 15);
    }

    #[test]
    fn commit_deterministic() {
        assert_eq!(ShieldedTxWitness::commit(100,42), ShieldedTxWitness::commit(100,42));
    }

    #[test]
    fn commit_changes_with_value() {
        assert_ne!(ShieldedTxWitness::commit(100,42), ShieldedTxWitness::commit(101,42));
    }

    #[test]
    fn dims_defaults()  { assert_eq!(ShieldedTransactionAir::dims_from_stmt(&[]), (1,2)); }
    #[test]
    fn dims_explicit()  { assert_eq!(ShieldedTransactionAir::dims_from_stmt(&[3,4]), (3,4)); }

    proptest::proptest! {
        #[test]
        fn commit_homomorphic(v1 in 0..1000u64, r1 in 0..1000u64, v2 in 0..1000u64, r2 in 0..1000u64) {
            let c1 = ShieldedTxWitness::commit(v1, r1);
            let c2 = ShieldedTxWitness::commit(v2, r2);
            let c12 = ShieldedTxWitness::commit((v1 + v2) % BABYBEAR_PRIME, (r1 + r2) % BABYBEAR_PRIME);
            prop_assert_eq!((c1 + c2) % BABYBEAR_PRIME, c12);
        }
    }

    #[test]
    fn range_proof() {
        let rp = RangeProof::new(64);
        assert!(rp.verify(0));
        assert!(!rp.verify(1u128 << 64));
    }
}
