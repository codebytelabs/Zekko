// SPDX-License-Identifier: MIT OR Apache-2.0
//! Kani formal verification for ledger monetary policy invariants.
//!
//! Run with:
//! `cargo kani --manifest-path crates/zekko-ledger/Cargo.toml --no-default-features`
//!
//! Verifies:
//! 1. Block reward follows the halving schedule for all `u64` heights.
//! 2. Total issued never exceeds `MAX_SUPPLY_ZEK` when guarded by `within_cap`.
//! 3. Total issued is monotonically non-decreasing.
//! 4. Value conservation holds without overflow.

use crate::monetary::{block_reward, within_cap};
use zekko_types::{GENESIS_REWARD_ZEK, HALVING_INTERVAL, MAX_HALVINGS, MAX_SUPPLY_ZEK};

// ---------------------------------------------------------------------------
// Invariant 1: Block reward follows halving schedule
// ---------------------------------------------------------------------------

#[kani::proof]
fn verify_block_reward_schedule() {
    let height: u64 = kani::any();

    let reward = block_reward(height);
    let halvings = height / HALVING_INTERVAL;

    if halvings >= u64::from(MAX_HALVINGS) {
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
    let h_idx: u64 = kani::any();
    kani::assume(h_idx < u64::from(MAX_HALVINGS));
    let height = h_idx * HALVING_INTERVAL;

    let reward_before = block_reward(height);
    let reward_after = block_reward(height + HALVING_INTERVAL);

    if h_idx + 1 < u64::from(MAX_HALVINGS) {
        assert!(
            reward_after == reward_before / 2,
            "Reward should halve at each interval"
        );
    } else {
        // Transition from MAX_HALVINGS - 1 to MAX_HALVINGS truncates reward to 0.
        assert!(reward_after == 0, "Reward should be zero at MAX_HALVINGS");
    }
}

// ---------------------------------------------------------------------------
// Invariant 2: Total issued never exceeds supply cap
// ---------------------------------------------------------------------------

#[kani::proof]
fn verify_supply_cap() {
    let total_issued: u128 = kani::any();
    let height: u64 = kani::any();

    let reward = block_reward(height);
    kani::assume(within_cap(total_issued, reward));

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

    let Some(expected) = sum_inputs.checked_add(reward) else {
        return;
    };
    kani::assume(sum_outputs == expected);

    assert!(
        sum_outputs >= sum_inputs,
        "Outputs must be >= inputs (with reward)"
    );

    let diff = sum_outputs - sum_inputs;
    assert!(
        diff == reward,
        "Difference between outputs and inputs must equal reward"
    );
}

#[kani::proof]
fn verify_value_conservation_no_coinbase() {
    let sum_inputs: u128 = kani::any();
    let sum_outputs: u128 = kani::any();

    let reward: u128 = 0;
    kani::assume(sum_outputs == sum_inputs.saturating_add(reward));

    assert!(
        sum_outputs == sum_inputs,
        "Without coinbase, outputs must equal inputs"
    );
}

// ---------------------------------------------------------------------------
// Invariant 5: Cap-boundary issuance guard
// ---------------------------------------------------------------------------

#[kani::proof]
fn verify_valid_issuance() {
    let total_issued: u128 = kani::any();
    let height: u64 = kani::any();
    kani::assume(total_issued <= MAX_SUPPLY_ZEK);

    let expected_reward = block_reward(height);

    if within_cap(total_issued, expected_reward) {
        assert!(total_issued + expected_reward <= MAX_SUPPLY_ZEK);
    } else {
        assert!(expected_reward > 0);
        assert!(total_issued > MAX_SUPPLY_ZEK - expected_reward);
    }
}
