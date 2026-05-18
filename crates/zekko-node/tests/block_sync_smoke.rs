//! Block sync protocol smoke test.
//!
//! Verifies the gossip-based historical block sync flow:
//! 1. Node 0 produces blocks 0–2 (becomes "syncer source").
//! 2. Node 1 starts fresh (no blocks).
//! 3. Node 1 sends BlockSyncRequest for heights 0–2 over the gossip network.
//! 4. Node 0 serves them via BlockSyncResponse.
//! 5. Node 1 applies the received blocks and matches Node 0's state root.

mod common;

use std::sync::Arc;
use std::time::Duration;
use tokio::time::sleep;
use zekko_consensus::{genesis_validators, BftConsensus, FixedClock};
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_mempool::{InMemoryPlainMempool, PlaintextMempool};
use zekko_p2p::{BlockSyncRequest, BlockSyncResponse, InProcessNetwork, Network, Topic};
use zekko_types::{Address, Hash};

#[tokio::test]
async fn block_sync_serves_historical_blocks_over_gossip() {
    // Single validator set so block production is straightforward.
    let validator = common::validator_entry(1, 100);
    let validator_set = genesis_validators(vec![validator.clone()]);
    let validator_kp = common::test_kp(1);

    // Two nodes share the same network bus (in-process gossip).
    let net = InProcessNetwork::new();
    let sync_topic = Topic::new("block-sync");

    // -------- Node 0: producer / sync source --------
    let ledger0 = InMemoryLedger::new();
    let mempool0 = InMemoryPlainMempool::new();
    let bft0 = Arc::new(BftConsensus::with_clock(
        ledger0.clone(),
        validator_set.clone(),
        None,
        None,
        Arc::new(FixedClock(1_700_000_000_000)),
    ));

    // -------- Node 1: empty, will sync --------
    let ledger1 = InMemoryLedger::new();

    let beneficiary = Address([42u8; 32]);

    // Produce 3 blocks on node 0 (heights 0, 1, 2).
    let mut parent = Hash::ZERO;
    for height in 0..3u64 {
        let mempool_txs = mempool0.drain(100);
        let proposal = bft0
            .propose(height, parent, beneficiary, mempool_txs)
            .expect("propose");

        let prevote = common::signed_vote(
            &validator_kp,
            height,
            bft0.round(),
            Some(proposal.block_hash),
            100,
            zekko_consensus::Step::Prevote,
        );
        bft0.register_prevote(prevote).expect("prevote");

        let precommit = common::signed_vote(
            &validator_kp,
            height,
            bft0.round(),
            Some(proposal.block_hash),
            100,
            zekko_consensus::Step::Precommit,
        );
        bft0.register_precommit(precommit).expect("precommit");

        let block = bft0.commit().expect("commit");
        parent = block.hash();
    }

    assert_eq!(ledger0.height(), 2, "node 0 produced 3 blocks");
    let source_state_root = ledger0.state_root();
    let source_tip = ledger0.tip_hash();

    // Spawn a sync responder task on node 0.
    let net_for_responder = net.clone();
    let bft_for_responder = bft0.clone();
    let topic_for_responder = sync_topic.clone();
    tokio::spawn(async move {
        let mut sync_rx = net_for_responder.subscribe(&topic_for_responder);
        while let Ok(msg) = sync_rx.recv().await {
            if let Ok(req) = bincode::deserialize::<BlockSyncRequest>(&msg.payload) {
                let block = bft_for_responder.get_block_by_height(req.height);
                let resp = BlockSyncResponse {
                    height: req.height,
                    block,
                };
                if let Ok(bytes) = bincode::serialize(&resp) {
                    let _ = net_for_responder.broadcast(&topic_for_responder, bytes);
                }
            }
        }
    });

    sleep(Duration::from_millis(50)).await;

    // ---- Node 1 sends sync requests for heights 0, 1, 2 ----
    let mut sync_rx = net.subscribe(&sync_topic);
    for height in 0..3u64 {
        let req = BlockSyncRequest { height };
        let bytes = bincode::serialize(&req).expect("serialize req");
        net.broadcast(&sync_topic, bytes).expect("broadcast req");
    }

    // ---- Receive responses and apply on node 1 ----
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    let mut received: std::collections::HashSet<u64> = std::collections::HashSet::new();
    while received.len() < 3 && tokio::time::Instant::now() < deadline {
        match tokio::time::timeout(Duration::from_millis(100), sync_rx.recv()).await {
            Ok(Ok(msg)) => {
                if let Ok(resp) = bincode::deserialize::<BlockSyncResponse>(&msg.payload) {
                    if let Some(block) = resp.block {
                        if !received.contains(&block.header.height)
                            && block.header.height == ledger1.height() + 1
                            || (block.header.height == 0
                                && ledger1.height() == 0
                                && ledger1.tip_hash() == Hash::ZERO)
                        {
                            // Apply if it's the next expected block (or genesis).
                            if ledger1.apply_block(&block).is_ok() {
                                received.insert(block.header.height);
                            }
                        }
                    }
                }
            }
            _ => continue,
        }
    }

    // ---- Verify node 1 caught up ----
    assert_eq!(ledger1.height(), 2, "node 1 should have synced to height 2");
    assert_eq!(
        ledger1.state_root(),
        source_state_root,
        "synced ledger state_root must match source"
    );
    assert_eq!(
        ledger1.tip_hash(),
        source_tip,
        "synced ledger tip must match source"
    );
}

#[tokio::test]
async fn block_sync_request_for_missing_block_returns_none() {
    let validator = common::validator_entry(1, 100);
    let validator_set = genesis_validators(vec![validator.clone()]);

    let net = InProcessNetwork::new();
    let sync_topic = Topic::new("block-sync-missing");

    let ledger = InMemoryLedger::new();
    let bft = Arc::new(BftConsensus::with_clock(
        ledger.clone(),
        validator_set,
        None,
        None,
        Arc::new(FixedClock(1_700_000_000_000)),
    ));

    // Spawn sync responder
    let net_for_responder = net.clone();
    let bft_for_responder = bft.clone();
    let topic_for_responder = sync_topic.clone();
    tokio::spawn(async move {
        let mut sync_rx = net_for_responder.subscribe(&topic_for_responder);
        while let Ok(msg) = sync_rx.recv().await {
            if let Ok(req) = bincode::deserialize::<BlockSyncRequest>(&msg.payload) {
                let block = bft_for_responder.get_block_by_height(req.height);
                let resp = BlockSyncResponse {
                    height: req.height,
                    block,
                };
                if let Ok(bytes) = bincode::serialize(&resp) {
                    let _ = net_for_responder.broadcast(&topic_for_responder, bytes);
                }
            }
        }
    });

    sleep(Duration::from_millis(50)).await;

    // Request a block at height 999 (does not exist).
    let mut sync_rx = net.subscribe(&sync_topic);
    let req = BlockSyncRequest { height: 999 };
    let bytes = bincode::serialize(&req).expect("serialize");
    net.broadcast(&sync_topic, bytes).expect("broadcast");

    // Wait for response.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    while tokio::time::Instant::now() < deadline {
        match tokio::time::timeout(Duration::from_millis(100), sync_rx.recv()).await {
            Ok(Ok(msg)) => {
                if let Ok(resp) = bincode::deserialize::<BlockSyncResponse>(&msg.payload) {
                    if resp.height == 999 {
                        assert!(resp.block.is_none(), "missing block must respond with None");
                        return;
                    }
                }
            }
            _ => continue,
        }
    }

    panic!("did not receive response for missing block within 2s");
}
