//! End-to-end test: anonymous staking — register, vote, aggregate, verify.

use zekko_consensus::anon_stake::{
    AnonStakeManager, AnonymousVote, StakeCredential,
};
use zekko_consensus::slashing::{SlashingManager, SlashingEvidence, DoubleVoteData};
use zekko_types::{Address, Hash};

fn make_credential(validator_id: u8, _stake_id: u8) -> StakeCredential {
    let validator = Address([validator_id; 32]);
    StakeCredential {
        stake_commitment: AnonStakeManager::stake_commitment(&validator, 1000),
        validator,
        proof: vec![],
        encrypted_amount: vec![],
        stake_amount: 1000,
    }
}

fn make_vote(height: u64, block_hash: Hash, validator_id: u8) -> AnonymousVote {
    AnonymousVote {
        height,
        round: 0,
        step: 1, // Prevote
        block_hash,
        credential: make_credential(validator_id, validator_id),
        signature: vec![],
    }
}

#[test]
fn anon_stake_register_and_vote() {
    let mut manager = AnonStakeManager::new();

    // 1. Register validators' stakes.
    for i in 1u8..=5 {
        manager
            .register_stake(&make_credential(i, i), 1000)
            .expect("register stake should succeed");
    }
    assert_eq!(manager.total_power(), 5000);

    // 2. Each validator casts an anonymous vote.
    let block_hash = Hash([42u8; 32]);
    let votes: Vec<AnonymousVote> = (1u8..=5)
        .map(|i| make_vote(100, block_hash, i))
        .collect();

    // 3. Aggregate all votes into a single certificate.
    let aggregation = manager
        .aggregate_votes(votes)
        .expect("aggregate should succeed");

    assert_eq!(aggregation.height, 100);
    assert_eq!(aggregation.block_hash, block_hash);
    assert!(aggregation.total_power > 0);

    // 4. Verify the aggregation.
    let ok = manager
        .verify_aggregation(&aggregation)
        .expect("verify should succeed");
    assert!(ok);
}

#[test]
fn anon_stake_inconsistent_heights_rejected() {
    let manager = AnonStakeManager::new();

    let vote_h1 = make_vote(1, Hash([1u8; 32]), 1);
    let vote_h2 = make_vote(2, Hash([1u8; 32]), 2); // Different height

    let result = manager.aggregate_votes(vec![vote_h1, vote_h2]);
    assert!(result.is_err(), "inconsistent votes should fail aggregation");
}

#[test]
fn slashing_double_vote_evidence_is_valid() {
    let manager = SlashingManager::new();

    // Construct double-vote evidence using the struct variant form.
    let pk = vec![7u8; 32];
    let validator = SlashingManager::pubkey_to_address(&pk);
    let mk_sig = |h: u64, r: u64, bh: Hash| -> Vec<u8> {
        let msg = SlashingManager::vote_msg(h, r, &bh);
        blake3::Hasher::new().update(&pk).update(&msg)
            .finalize().as_bytes().to_vec()
    };
    let evidence = SlashingEvidence::DoubleVote {
        validator,
        vote1: DoubleVoteData {
            height: 50,
            round: 1,
            block_hash: Hash([10u8; 32]),
            signature: mk_sig(50, 1, Hash([10u8; 32])),
            public_key: pk.clone(),
        },
        vote2: DoubleVoteData {
            height: 50,
            round: 1,
            block_hash: Hash([20u8; 32]),
            signature: mk_sig(50, 1, Hash([20u8; 32])),
            public_key: pk,
        },
    };

    // Verify the slashing evidence.
    let valid = manager.verify_evidence(&evidence).expect("verify should not error");
    assert!(valid, "double-vote evidence should be valid");

    // Calculate slash amount (1000 stake tokens staked).
    let slash = manager.calculate_slash_amount(1000, &evidence);
    assert!(slash > 0, "slash amount should be positive");
}
