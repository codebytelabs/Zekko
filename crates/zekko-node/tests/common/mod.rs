//! Shared helpers for zekko-node integration tests.

use zekko_consensus::{BftConsensus, Step, Vote};
use zekko_crypto::signing::Keypair;
use zekko_types::{Address, Hash, Tx};

pub fn test_kp(seed: u8) -> Keypair {
    Keypair::from_seed([seed; 32])
}

pub fn test_addr(seed: u8) -> Address {
    test_kp(seed).address()
}

pub fn signed_vote(
    kp: &Keypair,
    height: u64,
    round: u64,
    block_hash: Option<Hash>,
    power: u64,
    step: Step,
) -> Vote {
    let voter = kp.address();
    let pubkey = kp.verifying().to_bytes().to_vec();
    let mut vote = Vote {
        height,
        round,
        block_hash,
        voter,
        voting_power: power,
        pubkey,
        signature: vec![],
    };
    vote.signature = kp.sign(&vote.signing_hash(step).0).to_bytes().to_vec();
    vote
}

pub fn validator_entry(seed: u8, power: u128) -> (Vec<u8>, u128) {
    let kp = test_kp(seed);
    (kp.verifying().to_bytes().to_vec(), power)
}

/// Sign every input of `tx` with `kp` (assumes single-owner inputs).
pub fn sign_tx(tx: &mut Tx, kp: &Keypair) {
    let pubkey = kp.verifying().to_bytes().to_vec();
    for input in &mut tx.inputs {
        input.pubkey = pubkey.clone();
    }
    let hash = tx.signing_hash();
    let sig = kp.sign(&hash.0);
    for input in &mut tx.inputs {
        input.signature = sig.to_bytes().to_vec();
    }
}

/// Inject prevotes + precommits from validators identified by `seeds`.
pub fn vote_all(bft: &BftConsensus, height: u64, hash: Hash, seeds: &[u8], power: u64) {
    let round = bft.round();
    for &seed in seeds {
        let kp = test_kp(seed);
        bft.register_prevote(signed_vote(
            &kp,
            height,
            round,
            Some(hash),
            power,
            Step::Prevote,
        ))
        .unwrap();
        bft.register_precommit(signed_vote(
            &kp,
            height,
            round,
            Some(hash),
            power,
            Step::Precommit,
        ))
        .unwrap();
    }
}
