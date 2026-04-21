//! End-to-end integration test exercising the full Zekko transaction lifecycle:
//!
//! 1. User submits an encrypted transaction to the mempool.
//! 2. Mempool produces a deterministic ordering and commits the order hash.
//! 3. Committee members contribute decryption shares.
//! 4. Mempool threshold-decrypts the batch in the committed order.
//! 5. Consensus builds a block containing the coinbase + decrypted user txs.
//! 6. All validators prevote + precommit (happy path).
//! 7. Consensus commits the block to the ledger.
//! 8. P2P layer broadcasts the block to subscribed peers.
//!
//! This does not yet exercise the EVM rollup track or the prover market — both
//! have their own unit tests. Wiring them into the same lifecycle is a
//! follow-up sprint item (see `SPRINT_PLAN.md` S5).

use std::sync::Arc;
use zekko_consensus::{genesis_validators, BftConsensus, Vote};
use zekko_crypto::threshold::InMemoryCommittee;
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_mempool::{EncryptedMempool, InMemoryMempool};
use zekko_p2p::{InProcessNetwork, Network, Topic};
use zekko_types::{Address, Amount, Hash, Tx, TxKind, TxOut};

fn sample_user_tx(value: u128) -> Tx {
    Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: vec![],
        outputs: vec![TxOut {
            value: Amount::from_zek(value),
            owner: Address([9u8; 20]),
        }],
        fee: Amount::from_zek(0),
        valid_until: 1_000,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn end_to_end_transaction_lifecycle() {
    // --- 1) Protocol components ----------------------------------------------
    let ledger = InMemoryLedger::new();
    let validator_set = genesis_validators(vec![
        (vec![1u8; 32], 100),
        (vec![2u8; 32], 100),
        (vec![3u8; 32], 100),
    ]);
    let bft = BftConsensus::new(ledger.clone(), validator_set);

    let committee = Arc::new(InMemoryCommittee::deterministic(3, 2, [77u8; 32]).unwrap());
    let mempool = InMemoryMempool::new(committee.clone());

    let network = InProcessNetwork::new();
    let topic = Topic::new("blocks");
    let mut subscriber = network.subscribe(&topic);

    // --- 2) Submit two encrypted user txs ------------------------------------
    let tx1 = sample_user_tx(11);
    let tx2 = sample_user_tx(22);
    let ct1 = mempool.encrypt_tx(&tx1).unwrap();
    let ct2 = mempool.encrypt_tx(&tx2).unwrap();
    mempool.submit(ct1).unwrap();
    mempool.submit(ct2).unwrap();
    assert_eq!(mempool.pending(), 2);

    // --- 3) Propose deterministic order and commit ---------------------------
    let order = mempool.propose_order(10, 0);
    mempool.commit_order(order.clone()).unwrap();

    // --- 4) Threshold-decrypt using 2 of 3 members ---------------------------
    let shares_a = mempool.contribute_share(0, 0).unwrap();
    let shares_b = mempool.contribute_share(0, 1).unwrap();
    // Flatten shares per-ciphertext (t shares per ct).
    let mut flat = Vec::new();
    for i in 0..order.order.len() {
        flat.push(shares_a[i].clone());
        flat.push(shares_b[i].clone());
    }
    let decrypted = mempool.threshold_decrypt(0, &flat).unwrap();
    assert_eq!(decrypted.len(), 2);

    // --- 5) Consensus builds a block including coinbase + decrypted txs ------
    let beneficiary = Address([100u8; 20]);
    let proposal = bft.propose(0, Hash::ZERO, beneficiary, decrypted).unwrap();

    // --- 6) All validators vote happy-path -----------------------------------
    for idx in 1..=3u8 {
        let voter = Address([idx; 20]);
        bft.register_prevote(Vote {
            height: 0,
            block_hash: Some(proposal.block_hash),
            voter,
            voting_power: 100,
        })
        .unwrap();
        bft.register_precommit(Vote {
            height: 0,
            block_hash: Some(proposal.block_hash),
            voter,
            voting_power: 100,
        })
        .unwrap();
    }

    // --- 7) Commit to ledger --------------------------------------------------
    let finalised = bft.commit().unwrap();
    assert_eq!(finalised.header.height, 0);
    assert_eq!(ledger.height(), 0);
    // Genesis reward must equal the (protocol) reward at height 0.
    assert_eq!(ledger.total_issued(), ledger.block_reward(0));
    assert!(ledger.total_issued() <= ledger.supply_cap());

    // --- 8) Broadcast + confirm gossip delivery ------------------------------
    let bytes = bincode::serialize(&finalised).unwrap();
    network.broadcast(&topic, bytes.clone()).unwrap();
    let msg = tokio::time::timeout(std::time::Duration::from_millis(50), subscriber.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(msg.topic, topic);
    assert_eq!(msg.payload.len(), bytes.len());
}
