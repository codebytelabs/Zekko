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
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tracing::{info, trace, warn};
use tracing_subscriber::EnvFilter;
use zekko_consensus::{genesis_validators, BftConsensus, Vote};
#[cfg(feature = "persistent")]
use zekko_ledger::persistent::PersistentLedger;
#[cfg(not(feature = "persistent"))]
use zekko_ledger::InMemoryLedger;
use zekko_ledger::Ledger;
use zekko_mempool::{InMemoryPlainMempool, PlaintextMempool};
use zekko_p2p::libp2p_backend::{LibP2pConfig, LibP2pNetwork};
use zekko_p2p::{InProcessNetwork, Network, Topic};
use zekko_types::{Address, Hash, Tx};

// R2 — DKG orchestrator
mod dkg_runner;

/// P2P transport selection for the long-lived node.
///
/// `Inprocess` is the historical default (single-container devnet, no real
/// network).  `Libp2p` opens a TCP listener and dials the configured peer
/// multiaddrs — required for any cross-container or cross-host devnet.
#[derive(Clone, Copy, Debug, Default, clap::ValueEnum)]
enum P2pBackend {
    /// Bus-style in-memory pub/sub (no real sockets). Single-process only.
    #[default]
    Inprocess,
    /// libp2p TCP + GossipSub + mDNS + Identify + Noise.
    Libp2p,
}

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
        #[arg(long)]
        data_dir: Option<PathBuf>,
        /// Epoch length in blocks. Validator set updates every N blocks.
        #[arg(long, default_value_t = 100)]
        epoch_length: u64,
        /// Maximum number of user transactions per block.
        /// The binary default (100) is conservative; the devnet docker image
        /// ships with --max-block-txs 1000 for higher demonstrated throughput.
        #[arg(long, default_value_t = 100)]
        max_block_txs: usize,
        /// Disable the permissionless devnet_faucet RPC.
        #[arg(long, default_value_t = false)]
        disable_faucet: bool,
        /// Per-IP rate limit for RPC in requests per second (0 = disabled).
        #[arg(long, default_value_t = 0)]
        rpc_rate_limit: u32,
        /// Use plaintext mempool (insecure, for testing only).
        /// Disables encryption of mempool transactions for debugging.
        #[arg(long, default_value_t = false)]
        insecure_plaintext_mempool: bool,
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
        #[arg(long)]
        data_dir: Option<PathBuf>,
        /// Epoch length in blocks. Validator set updates every N blocks.
        #[arg(long, default_value_t = 100)]
        epoch_length: u64,
        /// Maximum number of user transactions per block.
        /// The binary default (100) is conservative; the devnet docker image
        /// ships with --max-block-txs 1000 for higher demonstrated throughput.
        #[arg(long, default_value_t = 100)]
        max_block_txs: usize,
        /// Networking backend. `inprocess` is the legacy single-container
        /// devnet bus; `libp2p` opens TCP + GossipSub + mDNS + Identify +
        /// Noise and is required for cross-container devnets.
        #[arg(long, value_enum, default_value_t = P2pBackend::default())]
        p2p: P2pBackend,
        /// Multiaddrs to listen on (only relevant for `--p2p libp2p`).
        /// Repeatable. Defaults to `/ip4/0.0.0.0/tcp/0` (random port) when
        /// empty so the existing test rigs keep working.
        #[arg(long = "listen", value_name = "MULTIADDR")]
        listen_addrs: Vec<String>,
        /// Bootstrap peer multiaddrs to dial on startup (e.g.
        /// `/dns4/zekko-node-0/tcp/4001/p2p/12D3KooW...`). Repeatable.
        /// Only relevant for `--p2p libp2p`.
        #[arg(long = "peer", value_name = "MULTIADDR")]
        peers: Vec<String>,
        /// If true (default), this node proposes blocks on the configured
        /// timer. Set `--produce-blocks=false` to run a follower-only node
        /// that listens for gossiped blocks/txs/votes and applies them
        /// without producing.
        #[arg(long, default_value_t = true, num_args = 0..=1, default_missing_value = "true")]
        produce_blocks: bool,
        /// Wait this long after RPC startup before producing the first block.
        /// Useful in libp2p deployments to give the gossipsub mesh time to
        /// form so followers do not miss the genesis block.
        #[arg(long, default_value_t = 0)]
        initial_delay_ms: u64,
        /// Disable the permissionless devnet_faucet RPC.
        #[arg(long, default_value_t = false)]
        disable_faucet: bool,
        /// Per-IP rate limit for RPC in requests per second (0 = disabled).
        #[arg(long, default_value_t = 0)]
        rpc_rate_limit: u32,
        /// Use plaintext mempool (insecure, for testing only).
        /// Disables encryption of mempool transactions for debugging.
        #[arg(long, default_value_t = false)]
        insecure_plaintext_mempool: bool,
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
            data_dir,
            insecure_plaintext_mempool,
            epoch_length,
            max_block_txs,
            disable_faucet,
            rpc_rate_limit,
        } => {
            run_devnet(
                validators,
                blocks,
                rpc,
                genesis.as_deref(),
                data_dir.as_deref(),
                epoch_length,
                max_block_txs,
                disable_faucet,
                rpc_rate_limit,
                insecure_plaintext_mempool,
            )
            .await
        }
        Command::Run {
            validators,
            block_time_ms,
            rpc,
            genesis,
            data_dir,
            epoch_length,
            max_block_txs,
            p2p,
            insecure_plaintext_mempool,
            listen_addrs,
            peers,
            produce_blocks,
            initial_delay_ms,
            disable_faucet,
            rpc_rate_limit,
        } => {
            run_long(
                validators,
                block_time_ms,
                rpc,
                genesis.as_deref(),
                data_dir.as_deref(),
                epoch_length,
                max_block_txs,
                p2p,
                listen_addrs,
                peers,
                produce_blocks,
                initial_delay_ms,
                disable_faucet,
                rpc_rate_limit,
                insecure_plaintext_mempool,
            )
            .await
        }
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

fn next_block_height(ledger: &dyn Ledger) -> u64 {
    if ledger.tip_hash() == Hash::ZERO {
        0
    } else {
        ledger.height().saturating_add(1)
    }
}

#[cfg(feature = "persistent")]
fn open_ledger(data_dir: Option<&Path>) -> Result<Arc<dyn Ledger>> {
    let base_dir = data_dir
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from(".zekko/devnet"));
    std::fs::create_dir_all(&base_dir)
        .with_context(|| format!("creating data dir: {}", base_dir.display()))?;
    let path = base_dir.join("ledger.redb");
    let ledger = PersistentLedger::open(&path)
        .map_err(|e| anyhow::anyhow!("open persistent ledger {}: {}", path.display(), e))?;
    let ledger: Arc<dyn Ledger> = ledger;
    Ok(ledger)
}

#[cfg(not(feature = "persistent"))]
fn open_ledger(data_dir: Option<&Path>) -> Result<Arc<dyn Ledger>> {
    if let Some(path) = data_dir {
        anyhow::bail!(
            "--data-dir requires building zekko-node with the `persistent` feature: {}",
            path.display()
        );
    }
    let ledger: Arc<dyn Ledger> = InMemoryLedger::new();
    Ok(ledger)
}

/// Construct a ledger, validator set, consensus engine, and in-process gossip bus.
/// Returned components are shared between the one-shot and long-running modes.
///
/// If `genesis` is provided, validator roster is read from the TOML file.
/// Otherwise a deterministic hard-coded roster of `validators` entries is used.
fn bootstrap(
    validators: u32,
    genesis: Option<&Path>,
    data_dir: Option<&Path>,
    network: Arc<dyn Network>,
) -> Result<Node> {
    let ledger = open_ledger(data_dir)?;
    let mempool = InMemoryPlainMempool::new();
    let (validator_entries, local_keys) = match genesis {
        Some(path) => {
            let cfg = GenesisConfig::from_file(path)?;
            (cfg.validator_entries()?, vec![])
        }
        None => {
            if validators == 0 {
                anyhow::bail!("--validators must be >= 1 when no genesis file is provided");
            }
            let keys: Vec<_> = (0..validators)
                .map(|i| zekko_crypto::signing::Keypair::from_seed([i as u8 + 1; 32]))
                .collect();
            let entries = keys
                .iter()
                .map(|k| (k.verifying().to_bytes().to_vec(), 100))
                .collect();
            (entries, keys)
        }
    };
    let validator_set = genesis_validators(validator_entries.clone());
    let bft = Arc::new(BftConsensus::new(ledger.clone(), validator_set, None));
    Ok(Node {
        ledger,
        mempool,
        validator_entries,
        local_keys,
        bft,
        network,
        block_topic: Topic::new("blocks"),
        tx_topic: Topic::new("txs"),
        vote_topic: Topic::new("votes"),
        sync_topic: Topic::new("block-sync"),
    })
}

struct Node {
    ledger: Arc<dyn Ledger>,
    mempool: Arc<InMemoryPlainMempool>,
    validator_entries: Vec<(Vec<u8>, u128)>,
    local_keys: Vec<zekko_crypto::signing::Keypair>,
    bft: Arc<BftConsensus>,
    network: Arc<dyn Network>,
    block_topic: Topic,
    tx_topic: Topic,
    vote_topic: Topic,
    sync_topic: Topic,
}

/// Wrap a payload in a `SignedGossip` envelope and serialize for broadcast.
///
/// The envelope binds the payload to the broadcasting validator's identity,
/// so receivers can drop spoofed gossip from non-validator peers (P1 of the
/// A → A+ plan). Returns bincode-serialized envelope bytes.
fn sign_gossip_payload(
    payload: Vec<u8>,
    keypair: &zekko_crypto::signing::Keypair,
) -> Result<Vec<u8>> {
    let signed = zekko_crypto::SignedGossip::sign(payload, keypair);
    bincode::serialize(&signed).context("serialize SignedGossip")
}

/// Verify a `SignedGossip` envelope and decode the inner typed payload.
///
/// Returns `Ok(payload)` if the envelope is well-formed and its Ed25519
/// signature verifies. Returns `Err` with a static reason otherwise.
/// Receivers MUST drop messages that fail verification (no fallback to raw
/// payloads — that defeats the point of identity binding).
fn verify_signed_gossip<T: serde::de::DeserializeOwned>(
    raw: &[u8],
) -> std::result::Result<T, &'static str> {
    let signed: zekko_crypto::SignedGossip =
        bincode::deserialize(raw).map_err(|_| "not a SignedGossip envelope")?;
    if !signed.verify() {
        return Err("invalid gossip signature");
    }
    bincode::deserialize::<T>(&signed.payload).map_err(|_| "malformed inner payload")
}

/// Handle incoming block sync requests by serving blocks from the ledger.
async fn handle_sync_requests(
    bft: Arc<BftConsensus>,
    network: Arc<dyn Network>,
    sync_topic: Topic,
) {
    let mut sync_rx = network.subscribe(&sync_topic);
    loop {
        match sync_rx.recv().await {
            Ok(msg) => {
                if let Ok(request) =
                    bincode::deserialize::<zekko_p2p::BlockSyncRequest>(&msg.payload)
                {
                    let block = bft.get_block_by_height(request.height);
                    let response = zekko_p2p::BlockSyncResponse {
                        height: request.height,
                        block,
                    };
                    let bytes = bincode::serialize(&response).unwrap_or_else(|_| vec![]);
                    let _ = network.broadcast(&sync_topic, bytes);
                }
            }
            Err(_) => break,
        }
    }
}

/// Perform startup sync: request missing blocks from peers and apply them.
/// This ensures the node catches up to the network tip before starting to produce blocks.
async fn startup_sync(node: &Node, target_height: u64) -> Result<()> {
    let current_height = node.ledger.height();
    if current_height >= target_height {
        info!(
            "ledger already at height {}, no sync needed",
            current_height
        );
        return Ok(());
    }

    info!(
        "syncing from height {} to target {}",
        current_height, target_height
    );

    // Subscribe to block-sync topic to receive responses
    let mut sync_rx = node.network.subscribe(&node.sync_topic);

    // Request blocks in batches
    let batch_size = 10;
    for start in (current_height + 1..=target_height).step_by(batch_size) {
        let end = std::cmp::min(start + batch_size as u64 - 1, target_height);
        info!("requesting blocks {}..{}", start, end);

        for height in start..=end {
            let request = zekko_p2p::BlockSyncRequest { height };
            let bytes = bincode::serialize(&request).context("sync request serialization")?;
            node.network
                .broadcast(&node.sync_topic, bytes)
                .context("broadcast sync request")?;
        }

        // Wait for responses with a timeout
        let timeout = Duration::from_secs(5);
        let mut received = std::collections::HashSet::new();
        let start_time = std::time::Instant::now();

        while received.len() < (end - start + 1) as usize && start_time.elapsed() < timeout {
            match tokio::time::timeout(Duration::from_millis(100), sync_rx.recv()).await {
                Ok(Ok(msg)) => {
                    if let Ok(response) =
                        bincode::deserialize::<zekko_p2p::BlockSyncResponse>(&msg.payload)
                    {
                        if let Some(block) = response.block {
                            if block.header.height >= start && block.header.height <= end {
                                info!("received block at height {}", block.header.height);
                                // Apply block to ledger
                                node.ledger
                                    .apply_block(&block)
                                    .context("apply sync block")?;
                                received.insert(block.header.height);
                            }
                        }
                    }
                }
                Ok(Err(_)) => break,
                Err(_) => break,
            }
        }

        if received.len() < (end - start + 1) as usize {
            warn!(
                "only received {}/{} blocks in batch {}..{}",
                received.len(),
                end - start + 1,
                start,
                end
            );
        }
    }

    info!("sync complete, ledger height: {}", node.ledger.height());
    Ok(())
}

/// Produce one block at `height` using the supplied node and parent hash.
/// Broadcasts on the shared topic after commit and returns the finalised
/// block hash for the next height.
fn produce_block(
    node: &Node,
    height: u64,
    parent: Hash,
    beneficiary: Address,
    epoch_length: u64,
    max_block_txs: usize,
) -> Result<Hash> {
    // Drain mempool up to `max_block_txs` user txs. Consensus propose()
    // prepends the coinbase tx automatically, so we only pass user txs here.
    let mempool_txs = node.mempool.drain(max_block_txs);
    let n_txs = 1 + mempool_txs.len();
    let proposal = node
        .bft
        .propose(height, parent, beneficiary, mempool_txs)
        .context("proposal")?;

    for (_idx, keypair) in node.local_keys.iter().enumerate() {
        let voter = keypair.address();
        let pubkey = keypair.verifying().to_bytes().to_vec();

        let mut prevote = Vote {
            height,
            round: node.bft.round(),
            block_hash: Some(proposal.block_hash),
            voter: voter.clone(),
            voting_power: 100,
            pubkey: pubkey.clone(),
            signature: vec![],
        };
        prevote.signature = keypair
            .sign(&prevote.signing_hash(zekko_consensus::Step::Prevote).0)
            .to_bytes()
            .to_vec();

        node.bft
            .register_prevote(prevote.clone())
            .context("prevote")?;
        let prevote_bytes = bincode::serialize(&prevote).context("prevote serialization")?;
        let signed_prevote = sign_gossip_payload(prevote_bytes, keypair)?;
        node.network
            .broadcast(&node.vote_topic, signed_prevote)
            .context("broadcast prevote")?;

        let mut precommit = Vote {
            height,
            round: node.bft.round(),
            block_hash: Some(proposal.block_hash),
            voter,
            voting_power: 100,
            pubkey,
            signature: vec![],
        };
        precommit.signature = keypair
            .sign(&precommit.signing_hash(zekko_consensus::Step::Precommit).0)
            .to_bytes()
            .to_vec();
        node.bft
            .register_precommit(precommit.clone())
            .context("precommit")?;
        let precommit_bytes = bincode::serialize(&precommit).context("precommit serialization")?;
        let signed_precommit = sign_gossip_payload(precommit_bytes, keypair)?;
        node.network
            .broadcast(&node.vote_topic, signed_precommit)
            .context("broadcast precommit")?;
    }

    let block = node.bft.commit().context("commit")?;
    let block_hash = block.hash();
    let bytes = bincode::serialize(&block).context("block serialization")?;
    // Sign the block envelope with the producer's primary key so followers can
    // verify it came from a known validator (P1 identity binding).
    let producer_key = node
        .local_keys
        .first()
        .context("producer node must have at least one local key to broadcast a block")?;
    let signed_block = sign_gossip_payload(bytes, producer_key)?;
    node.network
        .broadcast(&node.block_topic, signed_block)
        .context("broadcast block")?;

    // Epoch transition: every N blocks, trigger validator set update.
    // TODO(S8): Parse staking tx events from the committed block and compute new set.
    // For now we keep the existing set to demonstrate the wiring.
    if height > 0 && height % epoch_length == 0 {
        let current_set = node.bft.validator_set();
        node.bft.update_validators(current_set);
        info!(
            height,
            "epoch transition: validator set refreshed (placeholder)"
        );
    }

    info!(
        height,
        txs = n_txs,
        total_issued_zek = node.ledger.total_issued(),
        state_root = %node.ledger.state_root(),
        "finalised"
    );
    Ok(block_hash)
}

async fn run_devnet(
    validators: u32,
    blocks: u64,
    rpc: Option<SocketAddr>,
    genesis: Option<&Path>,
    data_dir: Option<&Path>,
    epoch_length: u64,
    max_block_txs: usize,
    disable_faucet: bool,
    rpc_rate_limit: u32,
    _insecure_plaintext_mempool: bool,
) -> Result<()> {
    if blocks == 0 {
        warn!("--blocks == 0, nothing to produce");
        return Ok(());
    }
    info!(validators, blocks, "starting in-process devnet");

    let node = bootstrap(
        validators,
        genesis.as_deref(),
        data_dir.as_deref(),
        InProcessNetwork::new(),
    )?;
    let mut stream = node.network.subscribe(&node.block_topic);
    let beneficiary = Address([42u8; 32]);

    // Start sync request handler in background
    tokio::spawn(handle_sync_requests(
        node.bft.clone(),
        node.network.clone(),
        node.sync_topic.clone(),
    ));

    // Perform startup sync (target height is 0 for fresh devnet)
    // In a real multi-node setup, this would be the network tip height
    let _ = startup_sync(&node, 0).await;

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
            disable_faucet,
            rpc_rate_limit,
            async move {
                let _ = shutdown_rx.await;
            },
        )
        .await?;
        info!(%bound, "rpc enabled");
        rpc_handle = Some(handle);
    }

    let start_height = next_block_height(node.ledger.as_ref());
    let mut parent = node.ledger.tip_hash();
    for height in start_height..start_height.saturating_add(blocks) {
        parent = produce_block(
            &node,
            height,
            parent,
            beneficiary,
            epoch_length,
            max_block_txs,
        )?;
    }

    for expected in start_height..start_height.saturating_add(blocks) {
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

#[cfg(unix)]
async fn wait_for_sigterm() {
    if let Ok(mut stream) =
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    {
        stream.recv().await;
    } else {
        std::future::pending::<()>().await;
    }
}

#[cfg(not(unix))]
async fn wait_for_sigterm() {
    std::future::pending::<()>().await;
}

#[allow(clippy::too_many_arguments)]
async fn run_long(
    validators: u32,
    block_time_ms: u64,
    rpc: SocketAddr,
    genesis: Option<&Path>,
    data_dir: Option<&Path>,
    epoch_length: u64,
    max_block_txs: usize,
    p2p: P2pBackend,
    listen_addrs: Vec<String>,
    peers: Vec<String>,
    produce_blocks: bool,
    initial_delay_ms: u64,
    disable_faucet: bool,
    rpc_rate_limit: u32,
    _insecure_plaintext_mempool: bool,
) -> Result<()> {
    info!(
        validators,
        block_time_ms,
        %rpc,
        backend = ?p2p,
        listens = listen_addrs.len(),
        peers = peers.len(),
        produce_blocks,
        "starting long-running node"
    );

    let network: Arc<dyn Network> = match p2p {
        P2pBackend::Inprocess => InProcessNetwork::new(),
        P2pBackend::Libp2p => LibP2pNetwork::with_config(LibP2pConfig {
            listen: listen_addrs,
            peers,
            capacity: 0,
        })
        .map_err(|e| anyhow::anyhow!("libp2p backend: {e}"))?,
    };
    let node = bootstrap(validators, genesis.as_deref(), data_dir.as_deref(), network)?;
    let beneficiary = Address([42u8; 32]);
    // Subscribe to block gossip — producers ignore their own re-deliveries
    // (gossipsub deduplicates by message id), followers receive and apply.
    let mut block_stream = node.network.subscribe(&node.block_topic);

    // Subscribe to tx gossip so foreign peers can populate our mempool.
    let mut tx_stream = node.network.subscribe(&node.tx_topic);

    // Subscribe to vote gossip so we can collect votes from other validators.
    let mut vote_stream = node.network.subscribe(&node.vote_topic);

    // Start the RPC server; it shuts down when we drop `shutdown_tx`.
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
    let (bound, mut rpc_handle) = zekko_rpc::serve(
        node.ledger.clone(),
        node.mempool.clone(),
        "devnet",
        rpc,
        disable_faucet,
        rpc_rate_limit,
        async move {
            let _ = shutdown_rx.await;
        },
    )
    .await?;
    info!(%bound, "rpc listening");

    if produce_blocks && initial_delay_ms > 0 {
        info!(
            initial_delay_ms,
            "producer warmup: waiting for gossip mesh to form before producing block 0"
        );
        tokio::time::sleep(Duration::from_millis(initial_delay_ms)).await;
        info!("producer warmup complete; starting block production");
    }

    // Block production loop — halts cleanly on ctrl-c or RPC failure.
    // Producers tick the block timer; followers leave the timer disabled by
    // setting an effectively-infinite period so the `select!` arm never fires.
    let mut height = next_block_height(node.ledger.as_ref());
    let mut parent = node.ledger.tip_hash();
    let tick_period = if produce_blocks {
        Duration::from_millis(block_time_ms)
    } else {
        // ~115 days — far longer than any soak. Effectively disables the arm.
        Duration::from_secs(10_000_000)
    };
    let mut ticker = tokio::time::interval(tick_period);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut rpc_failure: Option<anyhow::Error> = None;
    loop {
        tokio::select! {
            _ = ticker.tick(), if produce_blocks => {
                parent = produce_block(&node, height, parent, beneficiary, epoch_length, max_block_txs)?;
                height += 1;
            }
            _ = tokio::signal::ctrl_c() => {
                info!("SIGINT received, shutting down");
                break;
            }
            _ = wait_for_sigterm() => {
                info!("SIGTERM received, shutting down");
                break;
            }
            block_gossip = block_stream.recv() => {
                match block_gossip {
                    Ok(msg) => {
                        match verify_signed_gossip::<zekko_types::Block>(&msg.payload) {
                            Ok(block) => {
                                let bh = block.header.height;
                                match node.ledger.apply_block(&block) {
                                    Ok(_root) => {
                                        // Keep our local proposer state in sync with the
                                        // applied tip so any subsequent local production
                                        // (if produce_blocks) builds on the right parent.
                                        if !produce_blocks || bh >= height {
                                            parent = block.hash();
                                            height = bh.saturating_add(1);
                                        }
                                        trace!(target = "zekko-node", height = bh, "applied gossiped block");
                                    }
                                    Err(e) => {
                                        // Duplicate / out-of-order is normal in gossip; log
                                        // at debug so operators can still grep but it does
                                        // not pollute info-level logs.
                                        trace!(target = "zekko-node", height = bh, "apply gossip block: {e}");
                                    }
                                }
                            }
                            Err(reason) => {
                                warn!(target = "zekko-node", "dropping block gossip: {reason}");
                            }
                        }
                    }
                    Err(e) => {
                        warn!(target = "zekko-node", "block gossip stream error: {e}");
                    }
                }
            }
            gossip = tx_stream.recv() => {
                match gossip {
                    Ok(msg) => {
                        match bincode::deserialize::<Tx>(&msg.payload) {
                            Ok(tx) => {
                                if let Err(e) = node.mempool.submit(tx) {
                                    warn!(target = "zekko-node", "dropping invalid tx gossip: {e}");
                                }
                            }
                            Err(e) => {
                                warn!(target = "zekko-node", "dropping malformed tx gossip: {e}");
                            }
                        }
                    }
                    Err(e) => {
                        warn!(target = "zekko-node", "tx gossip stream error: {e}");
                    }
                }
            }
            vote_gossip = vote_stream.recv() => {
                match vote_gossip {
                    Ok(msg) => {
                        match verify_signed_gossip::<Vote>(&msg.payload) {
                            Ok(vote) => {
                                // Determine if it's a prevote or precommit based on context
                                // For now, try both - the consensus engine will reject invalid ones
                                if node.bft.register_prevote(vote.clone()).is_err() {
                                    // Might be a precommit, or already known
                                    if let Err(e) = node.bft.register_precommit(vote) {
                                        trace!(target = "zekko-node", "vote registration skipped: {e}");
                                    }
                                }
                            }
                            Err(reason) => {
                                warn!(target = "zekko-node", "dropping vote gossip: {reason}");
                            }
                        }
                    }
                    Err(e) => {
                        warn!(target = "zekko-node", "vote gossip stream error: {e}");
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

#[cfg(all(test, feature = "persistent"))]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn temp_data_dir() -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        std::env::temp_dir().join(format!(
            "zekko-node-test-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ))
    }

    #[test]
    fn persistent_bootstrap_reopens_tip_hash() {
        let dir = temp_data_dir();
        let node = bootstrap(1, None, Some(dir.as_path()), InProcessNetwork::new()).unwrap();
        let beneficiary = Address([42u8; 32]);
        let tip_hash = produce_block(&node, 0, Hash::ZERO, beneficiary, 100).unwrap();
        assert_eq!(node.ledger.tip_hash(), tip_hash);
        drop(node);

        let reopened = bootstrap(1, None, Some(dir.as_path()), InProcessNetwork::new()).unwrap();
        assert_eq!(reopened.ledger.tip_hash(), tip_hash);
        assert_eq!(next_block_height(reopened.ledger.as_ref()), 1);
        drop(reopened);

        let _ = std::fs::remove_file(dir.join("ledger.redb"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
