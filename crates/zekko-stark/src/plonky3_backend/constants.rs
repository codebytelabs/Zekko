//! Shared constants for the Plonky3 backend.

/// BabyBear field prime.
pub const BABYBEAR_PRIME: u64 = 2_013_265_921;

/// Pedersen commitment generator used in shielded AIR.
///
/// Security note: this is a development/testnet constant.
pub const PEDERSEN_G: u64 = 7;

/// Reduce a `u64` to a canonical BabyBear field element representative.
#[inline]
pub const fn to_babybear(v: u64) -> u64 {
    v % BABYBEAR_PRIME
}
