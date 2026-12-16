// SPDX-License-Identifier: MIT OR Apache-2.0

use zekko_types::{GENESIS_REWARD_ZEK, HALVING_INTERVAL, MAX_HALVINGS, MAX_SUPPLY_ZEK};

/// Deterministic block reward in base units (zek).
///
/// The curve matches Bitcoin's geometric emission: genesis reward halves every
/// `HALVING_INTERVAL` blocks, for up to `MAX_HALVINGS` halvings.
pub fn block_reward(height: u64) -> u128 {
    let halvings = (height / HALVING_INTERVAL) as u32;
    if halvings >= MAX_HALVINGS {
        0
    } else {
        GENESIS_REWARD_ZEK >> halvings
    }
}

/// Returns `true` if emitting `reward` at the given `height` would keep
/// `total_issued` within the hard cap.
pub fn within_cap(total_issued: u128, reward: u128) -> bool {
    total_issued
        .checked_add(reward)
        .is_some_and(|t| t <= MAX_SUPPLY_ZEK)
}
