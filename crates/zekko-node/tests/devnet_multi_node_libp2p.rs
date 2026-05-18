//! Multi-node libp2p **propagation** smoke test.
//!
//! This test wires three independent `LibP2pNetwork` instances to three
//! independent `BftConsensus` engines (each with a 1-validator set) and
//! exercises the libp2p transport + GossipSub + mDNS stack. Node 0 is the
//! sole block producer; nodes 1 and 2 are passive followers that must
//! receive the broadcast block and converge to the same ledger state.
//!
//! NOTE: this test validates **block/tx propagation and ledger convergence**,
//! NOT multi-validator BFT consensus. True multi-validator BFT across three
//! nodes requires vote gossip, which is not yet wired (tracked in S4).
mod common;

use std::sync::Arc;
use std::time::Duration;
use tokio::time::sleep;
use tracing::debug;
use zekko_consensus::{genesis_validators, BftConsensus};
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_mempool::{InMemoryPlainMempool, PlaintextMempool};
use zekko_p2p::libp2p_backend::LibP2pNetwork;
use zekko_p2p::{Network, Topic};
use zekko_types::{Address, Amount, Hash, Tx, TxIn, TxKind, TxOut};

/// Create a single node wired to a fresh `LibP2pNetwork`.
fn make_node(validators: u32) -> anyhow::Result<Node> {
    let ledger = InMemoryLedger::new();
    let mempool = InMemoryPlainMempool::new();
    let validator_entries: Vec<(Vec<u8>, u128)> = (0..validators)
        .map(|i| common::validator_entry((i + 1) as u8, 100))
        .collect();
    let validator_seeds: Vec<u8> = (0..validators).map(|i| (i + 1) as u8).collect();
    let validator_set = genesis_validators(validator_entries.clone());
    let bft = Arc::new(BftConsensus::new(ledger.clone(), validator_set, None));
    let network = LibP2pNetwork::new()?;
    Ok(Node {
        ledger,
        mempool,
        validator_seeds,
        bft,
        network,
        block_topic: Topic::new("blocks"),
        tx_topic: Topic::new("txs"),
    })
}

#[derive(Clone)]
struct Node {
    ledger: Arc<InMemoryLedger>,
    mempool: Arc<InMemoryPlainMempool>,
    validator_seeds: Vec<u8>,
    bft: Arc<BftConsensus>,
    network: Arc<dyn Network>,
    block_topic: Topic,
    tx_topic: Topic,
}

/// Spawn a background listener that applies incoming blocks to the ledger
/// and injects incoming txs into the mempool.
///
/// Errors (duplicate blocks → `BadHeight`, duplicate tx submissions, bad
/// payloads) are logged at debug level rather than silently discarded so
/// operators can diagnose propagation issues.
fn spawn_listener(node: Node) {
    tokio::spawn(async move {
        let mut block_rx = node.network.subscribe(&node.block_topic);
        let mut tx_rx = node.network.subscribe(&node.tx_topic);
        loop {
            tokio::select! {
                Ok(msg) = block_rx.recv() => {
                    match bincode::deserialize::<zekko_types::Block>(&msg.payload) {
                        Ok(block) => {
                            let height = block.header.height;
                            if let Err(e) = node.ledger.apply_block(&block) {
                                debug!(target = "zekko-test", height, "apply_block: {e}");
                            }
                        }
                        Err(e) => debug!(target = "zekko-test", "block deserialize: {e}"),
                    }
                }
                Ok(msg) = tx_rx.recv() => {
                    match bincode::deserialize::<Tx>(&msg.payload) {
                        Ok(tx) => {
                            if let Err(e) = node.mempool.submit(tx) {
                                debug!(target = "zekko-test", "mempool submit: {e}");
                            }
                        }
                        Err(e) => debug!(target = "zekko-test", "tx deserialize: {e}"),
                    }
                }
                else => break,
            }
        }
    });
}

/// Produce one block at `height` using the supplied node and broadcast it.
fn produce_block(
    node: &Node,
    height: u64,
    parent: Hash,
    beneficiary: Address,
) -> anyhow::Result<zekko_types::Block> {
    let mempool_txs = node.mempool.drain(100);
    let proposal = node
        .bft
        .propose(height, parent, beneficiary, mempool_txs)
        .map_err(|e| anyhow::anyhow!("proposal failed: {:?}", e))?;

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
                Some(proposal.block_hash),
                power,
                zekko_consensus::Step::Prevote,
            ))
            .map_err(|e| anyhow::anyhow!("prevote failed: {:?}", e))?;
        node.bft
            .register_precommit(common::signed_vote(
                &kp,
                height,
                round,
                Some(proposal.block_hash),
                power,
                zekko_consensus::Step::Precommit,
            ))
            .map_err(|e| anyhow::anyhow!("precommit failed: {:?}", e))?;
    }

    let block = node
        .bft
        .commit()
        .map_err(|e| anyhow::anyhow!("commit failed: {:?}", e))?;
    let bytes = bincode::serialize(&block)?;
    node.network
        .broadcast(&node.block_topic, bytes)
        .map_err(|e| anyhow::anyhow!("broadcast failed: {:?}", e))?;
    Ok(block)
}

#[tokio::test]
async fn three_node_libp2p_propagation_smoke() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "zekko_p2p=debug,libp2p_gossipsub=info".into()),
        )
        .try_init();

    // 1) Bootstrap three nodes with identical validator sets.
    let nodes: Vec<Node> = (0..3)
        .map(|_| make_node(1).expect("node bootstrap"))
        .collect();

    // 2) Spawn listeners on all nodes so they apply blocks / ingest txs.
    for node in nodes.clone() {
        spawn_listener(node);
    }

    // 3) Allow mDNS discovery + GossipSub mesh formation to settle.
    //    mDNS multicast can take ~1s, then GossipSub needs a couple of
    //    heartbeats (~1s each) to fill the mesh with the discovered peers.
    sleep(Duration::from_secs(6)).await;

    let beneficiary_kp = common::test_kp(42);
    let beneficiary = beneficiary_kp.address();
    let alice = Address([7u8; 32]);
    let bob = Address([8u8; 32]);

    let block_0 = produce_block(&nodes[0], 0, Hash::ZERO, beneficiary).expect("produce block 0");
    sleep(Duration::from_secs(4)).await;

    let reward_0 = nodes[0].ledger.block_reward(0);
    let coinbase_0_txid = block_0.txs[0].id();
    let mut tx = Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: vec![TxIn {
            prev_tx: coinbase_0_txid,
            prev_idx: 0,
            pubkey: vec![],
            signature: vec![],
        }],
        outputs: vec![
            TxOut {
                owner: alice,
                value: Amount::from_zek(reward_0 / 2),
            },
            TxOut {
                owner: bob,
                value: Amount::from_zek(reward_0 - reward_0 / 2),
            },
        ],
        fee: Amount::from_zek(0),
        valid_until: 1_000,
    };
    common::sign_tx(&mut tx, &beneficiary_kp);

    nodes[1].mempool.submit(tx.clone()).expect("mempool accept");
    nodes[1]
        .network
        .broadcast(&nodes[1].tx_topic, bincode::serialize(&tx).unwrap())
        .expect("tx broadcast");

    sleep(Duration::from_secs(2)).await;
    assert!(
        nodes[0].mempool.pending() > 0,
        "node 0 missing propagated tx"
    );

    let _block_1 =
        produce_block(&nodes[0], 1, block_0.hash(), beneficiary).expect("produce block 1");
    sleep(Duration::from_secs(4)).await;

    let root0 = nodes[0].ledger.state_root();
    let root1 = nodes[1].ledger.state_root();
    let root2 = nodes[2].ledger.state_root();
    assert_eq!(root0, root1, "node 1 diverged from node 0");
    assert_eq!(root0, root2, "node 2 diverged from node 0");

    assert_eq!(nodes[0].ledger.height(), 1, "node 0 missing block 1");
    assert_eq!(nodes[1].ledger.height(), 1, "node 1 missing block 1");
    assert_eq!(nodes[2].ledger.height(), 1, "node 2 missing block 1");
}
