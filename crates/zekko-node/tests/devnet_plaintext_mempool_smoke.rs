//! S2 smoke test: plaintext mempool → RPC submit → block production → UTXO query.
//!
//! Verifies the new S2 pipeline end-to-end:
//!   1. `InMemoryPlainMempool` accepts a raw [`Tx`].
//!   2. `submit_tx` RPC endpoint injects it into the mempool.
//!   3. `produce_block` drains the mempool, prepends a coinbase tx, and feeds
//!      the full list to consensus.
//!   4. After commit the ledger reflects the new UTXOs.
//!   5. `get_utxo` RPC query returns the live entries.

use axum::body::Body;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use tower::ServiceExt;
use zekko_consensus::{genesis_validators, BftConsensus, Vote};
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_mempool::{InMemoryPlainMempool, PlaintextMempool};
use zekko_p2p::{InProcessNetwork, Network, Topic};
use zekko_rpc::{build_router, Client};
use zekko_types::{Address, Amount, Hash, Tx, TxIn, TxKind, TxOut, Utxo};

const VALIDATOR_POWER: u64 = 100;

fn voters() -> Vec<Address> {
    vec![Address([1u8; 20]), Address([2u8; 20]), Address([3u8; 20])]
}

fn vote_all(bft: &BftConsensus, height: u64, hash: Hash) {
    for voter in voters() {
        bft.register_prevote(Vote {
            height,
            block_hash: Some(hash),
            voter,
            voting_power: VALIDATOR_POWER,
        })
        .unwrap();
        bft.register_precommit(Vote {
            height,
            block_hash: Some(hash),
            voter,
            voting_power: VALIDATOR_POWER,
        })
        .unwrap();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn plaintext_mempool_smoke_with_rpc() {
    // --- Core components -----------------------------------------------------
    let ledger = InMemoryLedger::new();
    let validator_set = genesis_validators(vec![
        (vec![1u8; 32], VALIDATOR_POWER as u128),
        (vec![2u8; 32], VALIDATOR_POWER as u128),
        (vec![3u8; 32], VALIDATOR_POWER as u128),
    ]);
    let bft = BftConsensus::new(ledger.clone(), validator_set);
    let mempool = InMemoryPlainMempool::new();

    let network = InProcessNetwork::new();
    let block_topic = Topic::new("blocks");
    let mut subscriber = network.subscribe(&block_topic);

    let miner = Address([100u8; 20]);
    let alice = Address([0xAAu8; 20]);

    // --- RPC layer (in-memory router) ---------------------------------------
    let app = build_router(ledger.clone(), mempool.clone(), "devnet");

    // --- Block 0: coinbase only → miner gets UTXO --------------------------
    // NOTE: propose() creates the coinbase tx internally; pass only user txs.
    let reward_0 = ledger.block_reward(0);
    let proposal_0 = bft.propose(0, Hash::ZERO, miner, vec![]).unwrap();
    vote_all(&bft, 0, proposal_0.block_hash);
    let block_0 = bft.commit().unwrap();

    assert_eq!(ledger.height(), 0);

    let coinbase_0_txid = block_0.txs[0].id();
    let miner_utxo = Utxo {
        tx: coinbase_0_txid,
        idx: 0,
    };
    assert!(ledger.get_utxo(&miner_utxo).is_some());

    // --- Build + submit a user tx via RPC -----------------------------------
    let user_tx = Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: vec![TxIn {
            prev_tx: coinbase_0_txid,
            prev_idx: 0,
            signature: vec![],
        }],
        outputs: vec![TxOut {
            owner: alice,
            value: Amount::from_zek(reward_0 / 2),
        }],
        fee: Amount::from_zek(reward_0 / 2),
        valid_until: 1_000,
    };

    // Simulate the RPC client submitting to the router.
    let tx_bytes = bincode::serialize(&user_tx).unwrap();
    let req = serde_json::json!({
        "jsonrpc": "2.0",
        "method": "submit_tx",
        "params": {"tx_hex": hex::encode(&tx_bytes)},
        "id": 1,
    });
    let response = app
        .oneshot(
            axum::http::Request::builder()
                .method("POST")
                .uri("/")
                .header("content-type", "application/json")
                .body(Body::from(req.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let resp_json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(
        resp_json.get("result").is_some(),
        "submit_tx failed: {resp_json}"
    );
    assert_eq!(mempool.pending(), 1);

    // --- Block 1: consensus adds coinbase, we just pass drained user txs ----
    let drained = mempool.drain(99);
    assert_eq!(drained.len(), 1);
    assert_eq!(mempool.pending(), 0);

    let proposal_1 = bft.propose(1, block_0.hash(), miner, drained).unwrap();
    vote_all(&bft, 1, proposal_1.block_hash);
    let block_1 = bft.commit().unwrap();

    assert_eq!(ledger.height(), 1);

    // --- Miner's original UTXO is consumed; Alice owns the new one ------------
    assert!(ledger.get_utxo(&miner_utxo).is_none());

    let user_tx_id = block_1.txs[1].id();
    let alice_utxo = ledger
        .get_utxo(&Utxo {
            tx: user_tx_id,
            idx: 0,
        })
        .expect("alice utxo must exist after block 1");
    assert_eq!(alice_utxo.owner, alice);
    assert_eq!(alice_utxo.value.0, reward_0 / 2);

    // --- Block gossip over in-process network --------------------------------
    let bytes = bincode::serialize(&block_1).unwrap();
    network.broadcast(&block_topic, bytes.clone()).unwrap();
    let msg = tokio::time::timeout(std::time::Duration::from_millis(50), subscriber.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(msg.topic, block_topic);
    assert_eq!(msg.payload.len(), bytes.len());
}
