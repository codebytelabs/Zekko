//! `zekko-node` — the node binary.
//!
//! Wires every module in the workspace into a single process capable of
//! running a local devnet end-to-end. Supports three modes:
//!
//! - [`Command::Devnet`] — one-shot: produce N blocks and exit. Optionally
//!   exposes the RPC while running.
//! - [`Command::Run`] — long-running daemon that produces blocks at a fixed
//!   block-time interval and serves the RPC for the lifetime of the process.
//! - [`Command::Info`] — print build + monetary-policy information and exit.
//!
//! Full distributed operation (libp2p transport, external validators,
//! persistent storage) lands in later sprints — see `SPRINT_PLAN.md`.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations)]

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use serde::Deserialize;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;
use zekko_consensus::{genesis_validators, BftConsensus, Vote};
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_mempool::{InMemoryPlainMempool, PlaintextMempool};
use zekko_p2p::{InProcessNetwork, Network, Topic};
use zekko_types::{Address, Amount, Hash, Tx, TxKind, TxOut};

// ---------------------------------------------------------------------------
// Genesis config (TOML)
// ---------------------------------------------------------------------------

/// Top-level genesis configuration loaded from `genesis.toml`.
#[derive(Debug, Deserialize)]
struct GenesisConfig {
    /// Network identifier (e.g. "devnet", "testnet").
    #[serde(default = "default_network")]
    #[allow(dead_code)]
    network: String,
    /// Validator roster.
    #[serde(rename = "validator")]
    validators: Vec<GenesisValidator>,
}

fn default_network() -> String {
    "devnet".into()
}

/// One validator entry in genesis.toml.
#[derive(Debug, Deserialize)]
struct GenesisValidator {
    /// 64-char hex Ed25519 public key (32 bytes).
    pubkey: String,
    /// Stake in whole ZKO (determines voting power 1:1).
    #[serde(rename = "stake_zko")]
    stake_zko: u128,
}

impl GenesisConfig {
    /// Load from a TOML file.
    fn from_file(path: &std::path::Path) -> Result<Self> {
        let text = std::fs::read_to_string(path)
            .with_context(|| format!("reading genesis file: {}", path.display()))?;
        let cfg: GenesisConfig = toml::from_str(&text)
            .with_context(|| format!("parsing genesis TOML: {}", path.display()))?;
        if cfg.validators.is_empty() {
            anyhow::bail!("genesis.toml must contain at least one validator");
        }
        Ok(cfg)
    }

    /// Convert to the internal `(pubkey_bytes, stake_zko)` pairs.
    fn validator_entries(&self) -> Result<Vec<(Vec<u8>, u128)>> {
        self.validators
            .iter()
            .map(|v| {
                let pk = hex::decode(&v.pubkey)
                    .with_context(|| format!("invalid pubkey hex: {}", v.pubkey))?
                    .try_into()
                    .map_err(|_| anyhow::anyhow!("pubkey must be 32 bytes (64 hex chars)"))
                    .map(|arr: [u8; 32]| arr.to_vec())?;
                Ok((pk, v.stake_zko))
            })
            .collect::<Result<Vec<_>>>()
    }
}

#[derive(Parser, Debug)]
#[command(name = "zekko-node", version, about = "Zekko node binary")]
struct Cli {
    /// Log filter, e.g. `info`, `debug`, or `zekko=trace`.
    #[arg(long, default_value = "info", env = "ZEKKO_LOG")]
    log: String,

    #[command(subcommand)]
    cmd: Command,
}

#[derive(Subcommand, Debug)]
enum Command {
    /// Run a local, in-process devnet of N validators and produce M blocks.
    Devnet {
        /// Number of validators in the single-process devnet.
        /// Ignored if `--genesis` is provided (validator count comes from file).
        #[arg(long, default_value_t = 1)]
        validators: u32,
        /// Number of blocks to produce then exit.
        #[arg(long, default_value_t = 3)]
        blocks: u64,
        /// Optional socket address to serve the HTTP RPC on (e.g. `127.0.0.1:26657`).
        /// If set, the RPC stays open until block production completes.
        #[arg(long)]
        rpc: Option<SocketAddr>,
        /// Path to a genesis.toml file. Overrides the hard-coded validator roster.
        #[arg(long)]
        genesis: Option<PathBuf>,
    },
    /// Run a long-lived node: produce blocks on a timer, serve the RPC until SIGINT.
    Run {
        /// Number of validators in the single-process devnet.
        /// Ignored if `--genesis` is provided.
        #[arg(long, default_value_t = 1)]
        validators: u32,
        /// Block time in milliseconds.
        #[arg(long, default_value_t = 500)]
        block_time_ms: u64,
        /// Socket address for the HTTP RPC.
        #[arg(long, default_value = "127.0.0.1:26657")]
        rpc: SocketAddr,
        /// Path to a genesis.toml file. Overrides the hard-coded validator roster.
        #[arg(long)]
        genesis: Option<PathBuf>,
    },
    /// Print node information (version, enabled features, monetary policy).
    Info,
}

#[tokio::main(flavor = "multi_thread", worker_threads = 4)]
async fn main() -> Result<()> {
    let args = Cli::parse();
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::new(&args.log))
        .compact()
        .init();

    match args.cmd {
        Command::Devnet {
            validators,
            blocks,
            rpc,
            genesis,
        } => run_devnet(validators, blocks, rpc, genesis).await,
        Command::Run {
            validators,
            block_time_ms,
            rpc,
            genesis,
        } => run_long(validators, block_time_ms, rpc, genesis).await,
        Command::Info => run_info(),
    }
}

fn run_info() -> Result<()> {
    println!("zekko-node {}", env!("CARGO_PKG_VERSION"));
    println!("edition: 2021");
    println!(
        "monetary policy: supply cap = {} ZKO ({} zek)",
        zekko_types::MAX_SUPPLY_ZKO,
        zekko_types::MAX_SUPPLY_ZEK
    );
    println!(
        "genesis reward = {} ZKO, halving every {} blocks",
        zekko_types::GENESIS_REWARD_ZKO,
        zekko_types::HALVING_INTERVAL
    );
    Ok(())
}

/// Construct a ledger, validator set, consensus engine, and in-process gossip bus.
/// Returned components are shared between the one-shot and long-running modes.
///
/// If `genesis` is provided, validator roster is read from the TOML file.
/// Otherwise a deterministic hard-coded roster of `validators` entries is used.
fn bootstrap(validators: u32, genesis: Option<&std::path::Path>) -> Result<Node> {
    let ledger = InMemoryLedger::new();
    let mempool = InMemoryPlainMempool::new();
    let validator_entries: Vec<(Vec<u8>, u128)> = match genesis {
        Some(path) => {
            let cfg = GenesisConfig::from_file(path)?;
            cfg.validator_entries()?
        }
        None => {
            if validators == 0 {
                anyhow::bail!("--validators must be >= 1 when no genesis file is provided");
            }
            (0..validators)
                .map(|i| (vec![i as u8 + 1; 32], 100))
                .collect()
        }
    };
    let validator_set = genesis_validators(validator_entries.clone());
    let bft = Arc::new(BftConsensus::new(ledger.clone(), validator_set));
    let network = InProcessNetwork::new();
    Ok(Node {
        ledger,
        mempool,
        validator_entries,
        bft,
        network,
        block_topic: Topic::new("blocks"),
        tx_topic: Topic::new("txs"),
    })
}

struct Node {
    ledger: Arc<InMemoryLedger>,
    mempool: Arc<InMemoryPlainMempool>,
    validator_entries: Vec<(Vec<u8>, u128)>,
    bft: Arc<BftConsensus>,
    network: Arc<InProcessNetwork>,
    block_topic: Topic,
    tx_topic: Topic,
}

/// Produce one block at `height` using the supplied node. Broadcasts on the
/// shared topic after commit. Returns the finalised block size.
fn produce_block(node: &Node, height: u64, beneficiary: Address) -> Result<usize> {
    let parent = if height == 0 {
        Hash::ZERO
    } else {
        node.ledger.state_root()
    };

    // Build coinbase tx (first in block, no inputs, mints the block reward).
    let reward = node.ledger.block_reward(height);
    let coinbase = Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: vec![],
        outputs: vec![TxOut {
            owner: beneficiary,
            value: Amount(reward),
        }],
        fee: Amount::from_zek(0),
        valid_until: height + 1_000,
    };

    // Drain mempool (max 99 user txs so coinbase stays first).
    let mempool_txs = node.mempool.drain(99);
    let mut txs = Vec::with_capacity(1 + mempool_txs.len());
    txs.push(coinbase);
    txs.extend(mempool_txs);

    let n_txs = txs.len();
    let proposal = node
        .bft
        .propose(height, parent, beneficiary, txs)
        .context("proposal")?;

    for (idx, _entry) in node.validator_entries.iter().enumerate() {
        let voter = Address([idx as u8 + 1; 20]);
        node.bft
            .register_prevote(Vote {
                height,
                block_hash: Some(proposal.block_hash),
                voter,
                voting_power: 100,
            })
            .context("prevote")?;
        node.bft
            .register_precommit(Vote {
                height,
                block_hash: Some(proposal.block_hash),
                voter,
                voting_power: 100,
            })
            .context("precommit")?;
    }

    let block = node.bft.commit().context("commit")?;
    let bytes = bincode::serialize(&block).context("block serialization")?;
    let size = bytes.len();
    node.network
        .broadcast(&node.block_topic, bytes)
        .context("broadcast block")?;
    info!(
        height,
        txs = n_txs,
        total_issued_zek = node.ledger.total_issued(),
        state_root = %node.ledger.state_root(),
        "finalised"
    );
    Ok(size)
}

async fn run_devnet(
    validators: u32,
    blocks: u64,
    rpc: Option<SocketAddr>,
    genesis: Option<PathBuf>,
) -> Result<()> {
    if blocks == 0 {
        warn!("--blocks == 0, nothing to produce");
        return Ok(());
    }
    info!(validators, blocks, "starting in-process devnet");

    let node = bootstrap(validators, genesis.as_deref())?;
    let mut stream = node.network.subscribe(&node.block_topic);
    let beneficiary = Address([42u8; 20]);

    // Optional RPC server for the lifetime of the devnet run.
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
    let mut rpc_shutdown = Some(shutdown_tx);
    let mut rpc_handle: Option<zekko_rpc::ServeHandle> = None;
    if let Some(bind) = rpc {
        let (bound, handle) = zekko_rpc::serve(
            node.ledger.clone(),
            node.mempool.clone(),
            "devnet",
            bind,
            async move {
                let _ = shutdown_rx.await;
            },
        )
        .await?;
        info!(%bound, "rpc enabled");
        rpc_handle = Some(handle);
    }

    for height in 0..blocks {
        produce_block(&node, height, beneficiary)?;
    }

    for expected in 0..blocks {
        match tokio::time::timeout(Duration::from_millis(100), stream.recv()).await {
            Ok(Ok(msg)) => info!(
                height = expected,
                bytes = msg.payload.len(),
                "block gossip delivered"
            ),
            Ok(Err(e)) => warn!("gossip receive failure: {e}"),
            Err(_) => warn!(height = expected, "no gossip received in 100ms"),
        }
    }

    if let Some(tx) = rpc_shutdown.take() {
        let _ = tx.send(());
    }
    if let Some(handle) = rpc_handle.take() {
        // Give the server a brief moment to drain; if it panicked we surface it.
        match tokio::time::timeout(Duration::from_millis(200), handle).await {
            Ok(Ok(())) => {}
            Ok(Err(join_err)) if join_err.is_panic() => {
                return Err(anyhow::anyhow!("rpc server panicked: {join_err}"));
            }
            Ok(Err(join_err)) => warn!("rpc server joined with error: {join_err}"),
            Err(_) => warn!("rpc server did not shut down within 200ms"),
        }
    }
    info!("devnet run complete");
    Ok(())
}

async fn run_long(
    validators: u32,
    block_time_ms: u64,
    bind: SocketAddr,
    genesis: Option<PathBuf>,
) -> Result<()> {
    info!(validators, block_time_ms, %bind, "starting long-running node");

    let node = bootstrap(validators, genesis.as_deref())?;
    let beneficiary = Address([42u8; 20]);

    // Subscribe to tx gossip so foreign peers can populate our mempool.
    let mut tx_stream = node.network.subscribe(&node.tx_topic);

    // Start the RPC server; it shuts down when we drop `shutdown_tx`.
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
    let (bound, mut rpc_handle) = zekko_rpc::serve(
        node.ledger.clone(),
        node.mempool.clone(),
        "devnet",
        bind,
        async move {
            let _ = shutdown_rx.await;
        },
    )
    .await?;
    info!(%bound, "rpc listening");

    // Block production loop — halts cleanly on ctrl-c or RPC failure.
    let mut height = 0u64;
    let mut ticker = tokio::time::interval(Duration::from_millis(block_time_ms));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut rpc_failure: Option<anyhow::Error> = None;
    loop {
        tokio::select! {
            _ = ticker.tick() => {
                produce_block(&node, height, beneficiary)?;
                height += 1;
            }
            _ = tokio::signal::ctrl_c() => {
                info!("ctrl-c received, shutting down");
                break;
            }
            gossip = tx_stream.recv() => {
                if let Ok(msg) = gossip {
                    if let Ok(tx) = bincode::deserialize::<Tx>(&msg.payload) {
                        let _ = node.mempool.submit(tx);
                    }
                }
            }
            join = &mut rpc_handle => {
                // RPC exited unexpectedly — treat as a fatal supervisor event.
                match join {
                    Ok(()) => info!("rpc task exited cleanly before node shutdown"),
                    Err(e) => {
                        rpc_failure = Some(anyhow::anyhow!("rpc server failed: {e}"));
                    }
                }
                break;
            }
        }
    }

    let _ = shutdown_tx.send(());
    info!("node stopped");
    if let Some(err) = rpc_failure {
        return Err(err);
    }
    Ok(())
}
