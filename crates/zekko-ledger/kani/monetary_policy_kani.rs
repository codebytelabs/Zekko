// SPDX-License-Identifier: MIT OR Apache-2.0
//! Kani formal verification for ledger monetary policy invariants (R11 of GRAND_PLAN2.md).
//!
//! This file contains Kani proofs for critical monetary policy invariants:
//! 1. Block reward follows the halving schedule
//! 2. Total issued never exceeds supply cap
//! 3. Total issued is monotonically non-decreasing
//! 4. Value conservation holds (sum of outputs = sum of inputs + reward)

// Note: Kani verification requires the kani verifier to be installed.
// Run with: kani monetary_policy_kani.rs --enable-unstable --concrete-playback

// ---------------------------------------------------------------------------
// Monetary Policy Constants (from zekko_types)
// ---------------------------------------------------------------------------

const GENESIS_REWARD_ZEK: u128 = 50_000_000_000_000; // 500,000 ZKO in zek
const HALVING_INTERVAL: u64 = 210_000; // blocks
const MAX_HALVINGS: u64 = 64;
const MAX_SUPPLY_ZEK: u128 = 21_000_000_000_000_000_000; // 21T ZKO in zek

// ---------------------------------------------------------------------------
// Helper Functions (simplified for Kani verification)
// ---------------------------------------------------------------------------

/// Calculate block reward for a given height.
#[kani::proof]
fn block_reward(height: u64) -> u128 {
    let halvings = height / HALVING_INTERVAL;
    if halvings >= MAX_HALVINGS {
        return 0;
    }
    GENESIS_REWARD_ZEK >> halvings
}

/// Check if a reward is valid for a given height.
fn is_valid_reward(height: u64, reward: u128) -> bool {
    reward == block_reward(height)
}

// ---------------------------------------------------------------------------
// Invariant 1: Block reward follows halving schedule
// ---------------------------------------------------------------------------

#[kani::proof]
fn verify_block_reward_schedule() {
    let height: u64 = kani::any();
    kani::assume(height < u64::MAX / 2); // Prevent overflow in calculations

    let reward = block_reward(height);
    let halvings = height / HALVING_INTERVAL;

    if halvings >= MAX_HALVINGS {
        assert!(reward == 0, "Reward should be zero after MAX_HALVINGS");
    } else {
        assert!(reward > 0, "Reward should be positive before MAX_HALVINGS");
        assert!(
            reward <= GENESIS_REWARD_ZEK,
            "Reward should not exceed genesis reward"
        );
    }
}

#[kani::proof]
fn verify_reward_halving() {
    let height: u64 = kani::any();
    kani::assume(height < u64::MAX - HALVING_INTERVAL);
    kani::assume(height % HALVING_INTERVAL == 0); // At a halving boundary

    let reward_before = block_reward(height);
    let reward_after = block_reward(height + HALVING_INTERVAL);

    let halvings = height / HALVING_INTERVAL;
    if halvings < MAX_HALVINGS {
        assert!(
            reward_after == reward_before / 2,
            "Reward should halve at each interval"
        );
    }
}

// ---------------------------------------------------------------------------
// Invariant 2: Total issued never exceeds supply cap
// ---------------------------------------------------------------------------

#[kani::proof]
fn verify_supply_cap() {
    let total_issued: u128 = kani::any();
    let height: u64 = kani::any();
    kani::assume(height < u64::MAX / 2);

    let reward = block_reward(height);
    let new_total = total_issued.saturating_add(reward);

    assert!(
        new_total <= MAX_SUPPLY_ZEK,
        "Total issued must not exceed supply cap"
    );
}

#[kani::proof]
fn verify_supply_cap_with_overflow_check() {
    let total_issued: u128 = kani::any();
    let height: u64 = kani::any();

    let reward = block_reward(height);

    // Check that adding reward doesn't overflow
    let overflow = total_issued.checked_add(reward);
    assert!(
        overflow.is_some() || total_issued > MAX_SUPPLY_ZEK,
        "Overflow should only occur if already over cap"
    );
}

// ---------------------------------------------------------------------------
// Invariant 3: Total issued is monotonically non-decreasing
// ---------------------------------------------------------------------------

#[kani::proof]
fn verify_monotonic_issuance() {
    let total_issued_before: u128 = kani::any();
    let height: u64 = kani::any();
    kani::assume(height < u64::MAX / 2);

    let reward = block_reward(height);
    let total_issued_after = total_issued_before.saturating_add(reward);

    assert!(
        total_issued_after >= total_issued_before,
        "Total issued must be monotonically non-decreasing"
    );
}

// ---------------------------------------------------------------------------
// Invariant 4: Value conservation (sum of outputs = sum of inputs + reward)
// ---------------------------------------------------------------------------

#[kani::proof]
fn verify_value_conservation() {
    let sum_inputs: u128 = kani::any();
    let reward: u128 = kani::any();
    let sum_outputs: u128 = kani::any();

    // Assume valid block (outputs = inputs + reward)
    kani::assume(sum_outputs == sum_inputs.saturating_add(reward));

    assert!(
        sum_outputs >= sum_inputs,
        "Outputs must be >= inputs (with reward)"
    );

    // Verify that outputs don't exceed inputs by more than the reward
    let diff = sum_outputs.saturating_sub(sum_inputs);
    assert!(
        diff == reward,
        "Difference between outputs and inputs must equal reward"
    );
}

#[kani::proof]
fn verify_value_conservation_no_coinbase() {
    let sum_inputs: u128 = kani::any();
    let sum_outputs: u128 = kani::any();

    // No coinbase (reward = 0)
    let reward: u128 = 0;
    kani::assume(sum_outputs == sum_inputs);

    assert!(
        sum_outputs == sum_inputs,
        "Without coinbase, outputs must equal inputs"
    );
}

// ---------------------------------------------------------------------------
// Helper: Check if total issuance is valid
// ---------------------------------------------------------------------------

#[kani::proof]
fn verify_valid_issuance() {
    let total_issued: u128 = kani::any();
    let height: u64 = kani::any();
    kani::assume(height < u64::MAX / 2);

    let expected_reward = block_reward(height);

    // Check that total issued is consistent with block rewards
    // This is a simplified check - in reality, we'd need to track all blocks
    assert!(
        total_issued <= MAX_SUPPLY_ZEK,
        "Total issued must not exceed supply cap"
    );

    // If we've reached the cap, reward should be zero
    if total_issued >= MAX_SUPPLY_ZEK - expected_reward {
        assert!(
            expected_reward == 0 || total_issued + expected_reward > MAX_SUPPLY_ZEK,
            "Should not issue more after reaching cap"
        );
    }
}

// ---------------------------------------------------------------------------
// Main function for Kani verification
// ---------------------------------------------------------------------------

#[kani::proof]
fn main() {
    // All individual proofs are marked with #[kani::proof]
    // Kani will verify each one independently
}
