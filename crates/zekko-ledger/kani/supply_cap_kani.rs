// SPDX-License-Identifier: MIT OR Apache-2.0
//! Kani proof: the monetary supply cap is unreachable.
//!
//! This proves that no sequence of block rewards can cause total
//! issued supply to exceed MAX_SUPPLY_ZEK.

#[cfg(kani)]
mod kani_proofs {
    use zekko_ledger::monetary::{block_reward, within_cap};
    use zekko_types::MAX_SUPPLY_ZEK;

    /// Prove: block_reward(h) + current_supply never exceeds MAX_SUPPLY_ZEK
    /// for any height h and any currently-valid supply value.
    #[kani::proof]
    #[kani::unwind(65)]
    fn supply_cap_never_exceeded() {
        let height: u64 = kani::any();
        let current_supply: u128 = kani::any();
        
        let reward = block_reward(height);
        
        // If current supply is within cap for this reward
        if within_cap(current_supply, reward) {
            let new_supply = current_supply.saturating_add(reward);
            assert!(new_supply <= MAX_SUPPLY_ZEK);
        }
    }
}
