//! P1 — Validator identity binding via SignedGossip envelopes.
//!
//! Verifies that gossip messages without a valid validator signature are
//! dropped by the receiving node and that consensus state is unaffected.
//! This is the runtime enforcement layer for the `SignedGossip`/`verify_gossip_signature`
//! primitives in `zekko-crypto`.

mod common;

use std::sync::Arc;
use std::time::Duration;
use tokio::time::sleep;
use zekko_consensus::{genesis_validators, BftConsensus, FixedClock, Step};
use zekko_crypto::SignedGossip;
use zekko_ledger::InMemoryLedger;
use zekko_p2p::{InProcessNetwork, Network, Topic};
use zekko_types::Hash;

/// Receiver simulator that drops envelopes failing `SignedGossip` verification.
///
/// Mirrors the production receive path in `run_long`'s `vote_gossip` arm:
/// deserialize as `SignedGossip`, verify, then deserialize the inner `Vote`.
async fn collect_accepted_votes(
    network: Arc<InProcessNetwork>,
    topic: Topic,
    bft: Arc<BftConsensus>,
    duration: Duration,
) -> usize {
    let mut rx = network.subscribe(&topic);
    let deadline = tokio::time::Instant::now() + duration;
    let mut accepted = 0usize;
    while tokio::time::Instant::now() < deadline {
        match tokio::time::timeout(Duration::from_millis(50), rx.recv()).await {
            Ok(Ok(msg)) => {
                let signed: SignedGossip = match bincode::deserialize(&msg.payload) {
                    Ok(s) => s,
                    Err(_) => continue, // not an envelope — drop
                };
                if !signed.verify() {
                    continue; // bad signature — drop
                }
                let vote: zekko_consensus::Vote = match bincode::deserialize(&signed.payload) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                // Try to register; failure is fine (bft will reject doubles, etc.)
                if bft.register_prevote(vote.clone()).is_ok()
                    || bft.register_precommit(vote).is_ok()
                {
                    accepted += 1;
                }
            }
            _ => continue,
        }
    }
    accepted
}

#[tokio::test]
async fn tampered_signed_gossip_envelope_is_rejected() {
    let validator = common::validator_entry(1, 100);
    let validator_set = genesis_validators(vec![validator.clone()]);
    let kp = common::test_kp(1);

    let net = InProcessNetwork::new();
    let vote_topic = Topic::new("votes");

    let ledger = InMemoryLedger::new();
    let bft = Arc::new(BftConsensus::with_clock(
        ledger.clone(),
        validator_set,
        None,
        None,
        Arc::new(FixedClock(1_700_000_000_000)),
    ));

    // Build a real, valid Vote signed by the validator's keypair.
    let block_hash = Hash([7u8; 32]);
    let vote = common::signed_vote(&kp, 0, 0, Some(block_hash), 100, Step::Prevote);
    let vote_bytes = bincode::serialize(&vote).expect("serialize vote");

    // Wrap in SignedGossip and tamper with the signature byte.
    let mut tampered = SignedGossip::sign(vote_bytes.clone(), &kp);
    tampered.signature[0] ^= 0xFF;
    let tampered_bytes = bincode::serialize(&tampered).expect("serialize tampered");

    // Spawn a receiver that mirrors the production verify path.
    let bft_clone = bft.clone();
    let net_clone = net.clone();
    let topic_clone = vote_topic.clone();
    let receiver = tokio::spawn(async move {
        collect_accepted_votes(
            net_clone,
            topic_clone,
            bft_clone,
            Duration::from_millis(300),
        )
        .await
    });

    // Give the receiver a moment to subscribe before broadcasting.
    sleep(Duration::from_millis(50)).await;

    // Broadcast the tampered envelope.
    net.broadcast(&vote_topic, tampered_bytes)
        .expect("broadcast tampered");

    let accepted = receiver.await.expect("receiver task");
    assert_eq!(
        accepted, 0,
        "tampered SignedGossip must be dropped — 0 votes should reach consensus"
    );

    // Consensus state must be unaffected: no precommit recorded for this hash.
    let block = bft.commit();
    assert!(
        block.is_err(),
        "no quorum should exist when tampered votes are dropped"
    );
}

#[tokio::test]
async fn raw_unsigned_gossip_is_rejected() {
    let validator = common::validator_entry(1, 100);
    let validator_set = genesis_validators(vec![validator.clone()]);
    let kp = common::test_kp(1);

    let net = InProcessNetwork::new();
    let vote_topic = Topic::new("votes-unsigned");

    let ledger = InMemoryLedger::new();
    let bft = Arc::new(BftConsensus::with_clock(
        ledger.clone(),
        validator_set,
        None,
        None,
        Arc::new(FixedClock(1_700_000_000_000)),
    ));

    // Build a valid Vote and broadcast it WITHOUT a SignedGossip envelope.
    let block_hash = Hash([7u8; 32]);
    let vote = common::signed_vote(&kp, 0, 0, Some(block_hash), 100, Step::Prevote);
    let raw_bytes = bincode::serialize(&vote).expect("serialize vote");

    let bft_clone = bft.clone();
    let net_clone = net.clone();
    let topic_clone = vote_topic.clone();
    let receiver = tokio::spawn(async move {
        collect_accepted_votes(
            net_clone,
            topic_clone,
            bft_clone,
            Duration::from_millis(300),
        )
        .await
    });

    sleep(Duration::from_millis(50)).await;
    net.broadcast(&vote_topic, raw_bytes)
        .expect("broadcast raw");

    let accepted = receiver.await.expect("receiver task");
    assert_eq!(
        accepted, 0,
        "raw (un-enveloped) votes must be dropped — receivers REQUIRE SignedGossip"
    );
}

#[tokio::test]
async fn well_formed_signed_gossip_is_accepted() {
    let validator = common::validator_entry(1, 100);
    let validator_set = genesis_validators(vec![validator.clone()]);
    let kp = common::test_kp(1);

    let net = InProcessNetwork::new();
    let vote_topic = Topic::new("votes-good");

    let ledger = InMemoryLedger::new();
    let bft = Arc::new(BftConsensus::with_clock(
        ledger.clone(),
        validator_set,
        None,
        None,
        Arc::new(FixedClock(1_700_000_000_000)),
    ));

    // Produce a real proposal so consensus has a known block hash to vote on.
    let mempool_txs: Vec<zekko_types::Tx> = vec![];
    let proposal = bft
        .propose(0, Hash::ZERO, zekko_types::Address([42u8; 32]), mempool_txs)
        .expect("propose");
    let block_hash = proposal.block_hash;

    let vote = common::signed_vote(&kp, 0, 0, Some(block_hash), 100, Step::Prevote);
    let vote_bytes = bincode::serialize(&vote).expect("serialize vote");
    let envelope = SignedGossip::sign(vote_bytes, &kp);
    let envelope_bytes = bincode::serialize(&envelope).expect("serialize envelope");

    let bft_clone = bft.clone();
    let net_clone = net.clone();
    let topic_clone = vote_topic.clone();
    let receiver = tokio::spawn(async move {
        collect_accepted_votes(
            net_clone,
            topic_clone,
            bft_clone,
            Duration::from_millis(300),
        )
        .await
    });

    sleep(Duration::from_millis(50)).await;
    net.broadcast(&vote_topic, envelope_bytes)
        .expect("broadcast good");

    let accepted = receiver.await.expect("receiver task");
    assert_eq!(
        accepted, 1,
        "valid SignedGossip envelope must be accepted exactly once"
    );
}
