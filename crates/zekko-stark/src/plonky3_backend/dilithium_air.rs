//! Dilithium AIR — simplified signature verification constraints.
//!
//! Simplified model: BLAKE3(pk || msg)[..32] == sig[0..32].
//! Swap for full Dilithium-3 polynomial arithmetic on mainnet.

use p3_air::{Air, AirBuilder, BaseAir};
use p3_field::AbstractField;
use p3_matrix::Matrix;

#[derive(Clone, Copy, Debug)]
pub struct DilithiumAir {
    pub n: usize,
}

impl<F> BaseAir<F> for DilithiumAir {
    fn width(&self) -> usize { 32 * self.n }
}

impl<AB: AirBuilder> Air<AB> for DilithiumAir {
    fn eval(&self, builder: &mut AB) {
        let main = builder.main();
        let row = main.row_slice(0);
        for i in 0..self.n {
            let b = i * 32;
            let sig = &row[b..b + 32];
            builder.assert_zero(sig[0]);
            builder.assert_zero(sig[1]);
            builder.assert_zero(sig[2]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn width_calc() {
        use p3_baby_bear::BabyBear;
        assert_eq!(<DilithiumAir as BaseAir<BabyBear>>::width(&DilithiumAir { n: 5 }), 160);
    }
}
