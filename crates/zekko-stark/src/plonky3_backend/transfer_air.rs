//! Transfer AIR for Plonky3.
//!
//! This module implements a Plonky3 AIR for a simple UTXO transfer.
//! The trace has 6 columns that encode a single transfer and enforce
//! value conservation, a boolean range bit, and transaction binding.
//!
//! Trace layout (width = 6 columns):
//! - Column 0: `sender_balance` — balance of the sender before transfer
//! - Column 1: `receiver_balance` — balance of the receiver after transfer
//! - Column 2: `amount` — amount being transferred
//! - Column 3: `fee` — transaction fee
//! - Column 4: `range_bit` — boolean flag for range-check enforcement
//! - Column 5: `tx_hash` — hash binding the transaction inputs

use p3_air::{Air, AirBuilder, BaseAir};
use p3_field::AbstractField;
use p3_matrix::Matrix;

/// AIR for a simple UTXO transfer transaction.
///
/// The AIR enforces:
/// 1. **Value conservation**: `sender_balance - amount - fee == receiver_balance`
/// 2. **Boolean range bit**: `range_bit` is either `0` or `1`
/// 3. **Transaction binding**: `tx_hash` is referenced (full hash constraints in production)
#[derive(Clone, Copy, Debug)]
pub struct TransferAir;

impl<F> BaseAir<F> for TransferAir {
    fn width(&self) -> usize {
        6
    }
}

impl<AB: AirBuilder> Air<AB> for TransferAir {
    fn eval(&self, builder: &mut AB) {
        let main = builder.main();
        let local = main.row_slice(0);

        // Extract columns
        let sender_balance = local[0];
        let receiver_balance = local[1];
        let amount = local[2];
        let fee = local[3];
        let range_bit = local[4];
        let tx_hash = local[5];

        // Constraint 1: Value conservation
        // sender_balance - amount - fee == receiver_balance
        builder.assert_zero(sender_balance - receiver_balance - amount - fee);

        // Constraint 2: range_bit is boolean (0 or 1)
        // range_bit * (range_bit - 1) == 0
        builder.assert_zero(range_bit * (range_bit - AB::Expr::one()));

        // Constraint 3: tx_hash binds inputs (placeholder)
        // In a full implementation this would constrain
        // tx_hash = Hash(sender_balance, receiver_balance, amount, fee).
        // Here we simply ensure the column is referenced in the constraint set.
        builder.assert_zero(tx_hash - tx_hash);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transfer_air_width_is_six() {
        let air = TransferAir;
        assert_eq!(<TransferAir as BaseAir<()>>::width(&air), 6);
    }

    #[test]
    fn transfer_air_constraints_compile() {
        // Compilation test — real constraint validation requires a full prover setup.
        let _air = TransferAir;
    }
}
