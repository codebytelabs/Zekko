// SPDX-License-Identifier: MIT OR Apache-2.0

use zekko_types::{GENESIS_REWARD_ZEK, HALVING_INTERVAL, MAX_HALVINGS, MAX_SUPPLY_ZEK};

/// Deterministic block reward in base units (zek).
///
/// The curve matches Bitcoin's geometric emission: genesis reward halves every
/// `HALVING_INTERVAL` blocks, for up to `MAX_HALVINGS` halvings.
pub fn block_reward(height: u64) -> u128 {
    let halvings = height / HALVING_INTERVAL;
    if halvings >= u64::from(MAX_HALVINGS) {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn block_reward_handles_large_heights_without_u32_truncation() {
        let wrapped_height = (1u64 << 32) * HALVING_INTERVAL;
        assert_eq!(block_reward(wrapped_height), 0);
        assert_eq!(block_reward(u64::MAX), 0);
    }

    #[test]
    fn block_reward_halves_and_stops_at_max_halvings() {
        assert_eq!(block_reward(0), GENESIS_REWARD_ZEK);
        assert_eq!(block_reward(HALVING_INTERVAL), GENESIS_REWARD_ZEK / 2);
        let last_positive_height = u64::from(MAX_HALVINGS - 1) * HALVING_INTERVAL;
        assert!(block_reward(last_positive_height) > 0);
        assert_eq!(block_reward(last_positive_height + HALVING_INTERVAL), 0);
    }
}
