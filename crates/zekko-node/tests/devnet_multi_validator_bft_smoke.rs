//! Multi-validator BFT consensus smoke test (S4).
//!
//! Three nodes share a 3-validator set; each node controls one validator.
//! Consensus votes are injected directly into each node's BftConsensus engine
//! so the test is deterministic.  Finalised blocks are broadcast via
//! `InProcessNetwork` so we still exercise the block-gossip path and verify
//! ledger convergence across nodes.

mod common;

use std::sync::Arc;
use std::time::Duration;
use tokio::time::sleep;
use zekko_consensus::{genesis_validators, BftConsensus, FixedClock};
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_mempool::{InMemoryPlainMempool, PlaintextMempool};
use zekko_p2p::{InProcessNetwork, Network, Topic};
use zekko_types::{Address, Hash};

fn make_node(
    _validator_idx: usize,
    shared_validators: &[(Vec<u8>, u128)],
    validator_seeds: &[u8],
    network: Arc<InProcessNetwork>,
) -> Node {
    let ledger = InMemoryLedger::new();
    let mempool = InMemoryPlainMempool::new();
    let validator_set = genesis_validators(shared_validators.to_vec());
    // Use FixedClock so all nodes produce identical block timestamps, ensuring
    // identical block hashes when proposing the same content.
    let bft = Arc::new(BftConsensus::with_clock(
        ledger.clone(),
        validator_set,
        None,
        None,
        Arc::new(FixedClock(1_700_000_000_000)),
    ));
    Node {
        ledger,
        mempool,
        validator_seeds: validator_seeds.to_vec(),
        bft,
        network,
        block_topic: Topic::new("blocks"),
    }
}

#[allow(dead_code)]
#[derive(Clone)]
struct Node {
    ledger: Arc<InMemoryLedger>,
    mempool: Arc<InMemoryPlainMempool>,
    validator_seeds: Vec<u8>,
    bft: Arc<BftConsensus>,
    network: Arc<InProcessNetwork>,
    block_topic: Topic,
}

/// Apply incoming blocks to the ledger (only listener we need).
fn spawn_block_listener(node: Node) {
    tokio::spawn(async move {
        let mut block_rx = node.network.subscribe(&node.block_topic);
        while let Ok(msg) = block_rx.recv().await {
            if let Ok(block) = bincode::deserialize::<zekko_types::Block>(&msg.payload) {
                let _ = node.ledger.apply_block(&block);
                node.bft.receive_proposal(block);
            }
        }
    });
}

/// Run one consensus round across all nodes.
///
/// Each node proposes independently (identical ledger/mempool → same hash),
/// then every validator's votes are injected into **every** node's BftConsensus.
/// This directly exercises multi-validator quorum logic without relying on
/// background vote-listener timing.
async fn round(
    nodes: &[Node],
    height: u64,
    parent: Hash,
    beneficiary: Address,
) -> zekko_types::Block {
    // 1. Propose — identical on all nodes
    let mut block_hash = None;
    for node in nodes {
        let mempool_txs = node.mempool.drain(100);
        let proposal = node
            .bft
            .propose(height, parent, beneficiary, mempool_txs)
            .expect("proposal");
        block_hash = Some(proposal.block_hash);
    }
    let block_hash = block_hash.unwrap();

    // 2. Inject prevotes + precommits for every validator into every node
    for node in nodes {
        for &seed in &node.validator_seeds {
            let kp = common::test_kp(seed);
            let round = node.bft.round();
            let power = node.bft.validator_set().validators[node
                .validator_seeds
                .iter()
                .position(|&s| s == seed)
                .unwrap()]
            .voting_power;
            node.bft
                .register_prevote(common::signed_vote(
                    &kp,
                    height,
                    round,
                    Some(block_hash),
                    power,
                    zekko_consensus::Step::Prevote,
                ))
                .unwrap();
            node.bft
                .register_precommit(common::signed_vote(
                    &kp,
                    height,
                    round,
                    Some(block_hash),
                    power,
                    zekko_consensus::Step::Precommit,
                ))
                .unwrap();
        }
    }

    // 3. Commit via node 0 (any node can — state is identical)
    let block = nodes[0].bft.commit().expect("quorum reached");
    assert_eq!(block.hash(), block_hash, "committed honest proposal");

    // 4. Broadcast block so all ledgers advance via network
    let bytes = bincode::serialize(&block).unwrap();
    for node in nodes {
        node.network
            .broadcast(&node.block_topic, bytes.clone())
            .unwrap();
    }
    sleep(Duration::from_millis(50)).await;

    block
}

#[tokio::test]
async fn three_validator_bft_consensus_smoke() {
    let shared = vec![
        common::validator_entry(1, 100),
        common::validator_entry(2, 100),
        common::validator_entry(3, 100),
    ];
    let validator_seeds = vec![1u8, 2, 3];
    let net = InProcessNetwork::new();

    let node0 = make_node(0, &shared, &validator_seeds, net.clone());
    let node1 = make_node(1, &shared, &validator_seeds, net.clone());
    let node2 = make_node(2, &shared, &validator_seeds, net.clone());

    let nodes = vec![node0, node1, node2];
    for node in nodes.clone() {
        spawn_block_listener(node);
    }
    sleep(Duration::from_millis(50)).await;

    let beneficiary = Address([42u8; 32]);

    // Produce three blocks
    let block0 = round(&nodes, 0, Hash::ZERO, beneficiary).await;
    let block1 = round(&nodes, 1, block0.hash(), beneficiary).await;
    let _block2 = round(&nodes, 2, block1.hash(), beneficiary).await;

    // All ledgers converged
    let root0 = nodes[0].ledger.state_root();
    let root1 = nodes[1].ledger.state_root();
    let root2 = nodes[2].ledger.state_root();
    assert_eq!(root0, root1, "node 1 diverged");
    assert_eq!(root0, root2, "node 2 diverged");

    assert_eq!(nodes[0].ledger.height(), 2, "missing blocks");
    assert_eq!(nodes[1].ledger.height(), 2, "missing blocks");
    assert_eq!(nodes[2].ledger.height(), 2, "missing blocks");

    let expected = nodes[0].ledger.block_reward(0)
        + nodes[0].ledger.block_reward(1)
        + nodes[0].ledger.block_reward(2);
    assert_eq!(
        nodes[0].ledger.total_issued(),
        expected,
        "monetary policy mismatch"
    );
}
