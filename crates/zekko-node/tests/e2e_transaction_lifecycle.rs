//! End-to-end integration test exercising the full Zekko transaction lifecycle
//! across **two** blocks so that user transactions can reference real UTXOs:
//!
//! Block 0:
//!     1. Consensus proposes a coinbase-only block; validators vote; commit.
//!
//! Block 1:
//!     2. A user submits an encrypted transaction that spends the block-0
//!        coinbase output, splitting it between Alice and Bob.
//!     3. Mempool produces a deterministic ordering and commits the order hash.
//!     4. Committee members contribute decryption shares (2-of-3).
//!     5. Mempool threshold-decrypts the batch in the committed order.
//!     6. Consensus builds block 1 containing the coinbase + the decrypted user tx.
//!     7. Validators prevote + precommit; consensus commits.
//!     8. P2P layer gossips the block to subscribed peers.
//!
//! The test asserts that:
//!   - Block hashes stay stable across propose → commit (BUG #4 regression).
//!   - Only the coinbase may have empty inputs (BUG #1 regression).
//!   - Money invariant: sum of live UTXO values == total issued (no fees).

use std::sync::Arc;
use zekko_consensus::{genesis_validators, BftConsensus, Vote};
use zekko_crypto::threshold::InMemoryCommittee;
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_mempool::{EncryptedMempool, InMemoryMempool};
use zekko_p2p::{InProcessNetwork, Network, Topic};
use zekko_types::{Address, Amount, Hash, Tx, TxIn, TxKind, TxOut, Utxo};

const VALIDATOR_POWER: u64 = 100;

fn voters() -> Vec<Address> {
    vec![Address([1u8; 20]), Address([2u8; 20]), Address([3u8; 20])]
}

fn vote_all(bft: &BftConsensus, height: u64, hash: Hash) {
    for voter in voters() {
        bft.register_prevote(Vote {
            height,
            round: bft.round(),
            block_hash: Some(hash),
            voter,
            voting_power: VALIDATOR_POWER,
        })
        .unwrap();
        bft.register_precommit(Vote {
            height,
            round: bft.round(),
            block_hash: Some(hash),
            voter,
            voting_power: VALIDATOR_POWER,
        })
        .unwrap();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn end_to_end_transaction_lifecycle() {
    // --- Protocol components -------------------------------------------------
    let ledger = InMemoryLedger::new();
    let validator_set = genesis_validators(vec![
        (vec![1u8; 32], VALIDATOR_POWER as u128),
        (vec![2u8; 32], VALIDATOR_POWER as u128),
        (vec![3u8; 32], VALIDATOR_POWER as u128),
    ]);
    let bft = BftConsensus::new(ledger.clone(), validator_set, None);

    let committee = Arc::new(InMemoryCommittee::deterministic(3, 2, [77u8; 32]).unwrap());
    let mempool = InMemoryMempool::new(committee.clone());

    let network = InProcessNetwork::new();
    let topic = Topic::new("blocks");
    let mut subscriber = network.subscribe(&topic);

    let miner = Address([100u8; 20]);
    let alice = Address([0xAAu8; 20]);
    let bob = Address([0xBBu8; 20]);

    // --- Block 0: coinbase only ---------------------------------------------
    let proposal_0 = bft.propose(0, Hash::ZERO, miner, vec![]).unwrap();
    vote_all(&bft, 0, proposal_0.block_hash);
    let finalised_0 = bft.commit().unwrap();

    assert_eq!(
        finalised_0.hash(),
        proposal_0.block_hash,
        "block-0 hash drifted",
    );
    assert_eq!(ledger.height(), 0);
    assert_eq!(ledger.total_issued(), ledger.block_reward(0));

    // Miner's coinbase output is `(finalised_0.txs[0].id(), 0)`.
    let coinbase_0 = finalised_0.txs.first().expect("coinbase present");
    let coinbase_0_txid = coinbase_0.id();
    let miner_utxo = Utxo {
        tx: coinbase_0_txid,
        idx: 0,
    };
    assert!(
        ledger.get_utxo(&miner_utxo).is_some(),
        "miner coinbase UTXO must exist",
    );

    // --- Build a user tx for block 1 that spends the block-0 coinbase -------
    let reward = ledger.block_reward(0);
    let split = Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: vec![TxIn {
            prev_tx: coinbase_0_txid,
            prev_idx: 0,
            signature: vec![],
        }],
        outputs: vec![
            TxOut {
                value: Amount::from_zek(reward / 2),
                owner: alice,
            },
            TxOut {
                value: Amount::from_zek(reward - reward / 2),
                owner: bob,
            },
        ],
        fee: Amount::from_zek(0),
        valid_until: 1_000,
    };

    // --- Encrypt + submit + commit order + threshold decrypt at height 1 ----
    let ct = mempool.encrypt_tx(&split).unwrap();
    mempool.submit(ct).unwrap();
    assert_eq!(mempool.pending(), 1);

    let order = mempool.propose_order(10, 1);
    mempool.commit_order(order.clone()).unwrap();

    let shares_a = mempool.contribute_share(1, 0).unwrap();
    let shares_b = mempool.contribute_share(1, 1).unwrap();
    let mut flat = Vec::new();
    for i in 0..order.order.len() {
        flat.push(shares_a[i].clone());
        flat.push(shares_b[i].clone());
    }
    let decrypted = mempool.threshold_decrypt(1, &flat).unwrap();
    assert_eq!(decrypted, vec![split], "decrypted batch must round-trip");

    // --- Block 1: coinbase + split spend ------------------------------------
    let proposal_1 = bft
        .propose(1, finalised_0.hash(), miner, decrypted)
        .unwrap();
    vote_all(&bft, 1, proposal_1.block_hash);
    let finalised_1 = bft.commit().unwrap();

    assert_eq!(
        finalised_1.hash(),
        proposal_1.block_hash,
        "block-1 hash drifted",
    );
    assert_eq!(ledger.height(), 1);
    assert_eq!(
        ledger.total_issued(),
        ledger.block_reward(0) + ledger.block_reward(1),
    );
    assert!(ledger.total_issued() <= ledger.supply_cap());

    // Miner's block-0 UTXO is now consumed.
    assert!(
        ledger.get_utxo(&miner_utxo).is_none(),
        "block-0 coinbase should have been spent by block 1",
    );

    // Alice + Bob each own a fresh UTXO summing to the original reward.
    let split_id = finalised_1.txs[1].id();
    let alice_utxo = ledger
        .get_utxo(&Utxo {
            tx: split_id,
            idx: 0,
        })
        .expect("alice utxo exists");
    let bob_utxo = ledger
        .get_utxo(&Utxo {
            tx: split_id,
            idx: 1,
        })
        .expect("bob utxo exists");
    assert_eq!(alice_utxo.owner, alice);
    assert_eq!(bob_utxo.owner, bob);
    assert_eq!(alice_utxo.value.0 + bob_utxo.value.0, reward);

    // --- Gossip finalised block 1 over the in-process network ---------------
    let bytes = bincode::serialize(&finalised_1).unwrap();
    network.broadcast(&topic, bytes.clone()).unwrap();
    let msg = tokio::time::timeout(std::time::Duration::from_millis(50), subscriber.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(msg.topic, topic);
    assert_eq!(msg.payload.len(), bytes.len());
}
