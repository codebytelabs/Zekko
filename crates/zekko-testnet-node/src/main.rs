// SPDX-License-Identifier: MIT OR Apache-2.0
//! Binary entrypoint for `zekko-testnet-node`.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

use clap::{Parser, Subcommand};
use std::net::SocketAddr;
use std::path::PathBuf;
use tokio::net::TcpListener;
use tokio::sync::watch;
use tracing::info;
use tracing_subscriber::EnvFilter;
use zekko_testnet_node::{
    build_router, export_snapshot, fetch_and_verify_genesis, import_snapshot, spawn_block_sealer,
    spawn_follower_loop, FollowerConfig, GenesisConfig, NodeState,
};

#[derive(Debug, Parser)]
#[command(
    name = "zekko-testnet-node",
    version,
    about = "Zekko Post-Quantum Public Testnet node (leader, verifying follower, snapshot CLI)"
)]
struct Cli {
    /// Socket address to listen on for HTTP REST, JSON-RPC 2.0, and WebSocket traffic.
    #[arg(long, env = "ZEKKO_LISTEN", default_value = "0.0.0.0:26657")]
    listen: SocketAddr,

    /// Directory where the persistent `testnet.redb` database and `sealer.key` are stored.
    #[arg(long, env = "ZEKKO_DATA_DIR", default_value = "./data")]
    data_dir: PathBuf,

    /// Optional path to a canonical `genesis.json` file (e.g. `genesis/zekko-testnet-2.json`).
    #[arg(long, env = "ZEKKO_GENESIS_PATH")]
    genesis: Option<PathBuf>,

    /// Optional leader RPC base URL to run in read-only verifying follower mode.
    #[arg(long, env = "ZEKKO_FOLLOW_URL")]
    follow_url: Option<String>,

    /// Optional snapshot maintenance subcommand (`export` / `import`).
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Export genesis and all blocks (with full transactions and envelopes) as JSONL.
    Export {
        /// Directory containing `testnet.redb`.
        #[arg(long, env = "ZEKKO_DATA_DIR", default_value = "./data")]
        data_dir: PathBuf,
        /// Optional path to a canonical `genesis.json` file.
        #[arg(long, env = "ZEKKO_GENESIS_PATH")]
        genesis: Option<PathBuf>,
        /// Output snapshot file path (e.g. `chain.jsonl`).
        #[arg(long)]
        out: PathBuf,
    },
    /// Verify and import a JSONL snapshot into a fresh `data_dir`.
    Import {
        /// Fresh target directory where verified `testnet.redb` will be written.
        #[arg(long, env = "ZEKKO_DATA_DIR", default_value = "./data")]
        data_dir: PathBuf,
        /// Input snapshot file path (e.g. `chain.jsonl`).
        #[arg(long = "in")]
        input: PathBuf,
    },
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt().with_env_filter(filter).init();

    let cli = Cli::parse();

    if let Some(cmd) = cli.command {
        match cmd {
            Command::Export {
                data_dir,
                genesis,
                out,
            } => {
                let db_path = data_dir.join("testnet.redb");
                let genesis_override = match genesis {
                    Some(gpath) => Some(GenesisConfig::load_from_path(&gpath)?),
                    None => None,
                };
                let state = NodeState::open_for_export(&db_path, genesis_override)?;
                let summary = export_snapshot(&state, &out)?;
                info!(
                    chain_id = %summary.chain_id,
                    genesis_hash = %summary.genesis_hash,
                    height = summary.height,
                    total_txs = summary.total_txs,
                    state_root = %summary.state_root,
                    out = %out.display(),
                    "exported verified chain snapshot"
                );
                return Ok(());
            }
            Command::Import { data_dir, input } => {
                let summary = import_snapshot(&data_dir, &input)?;
                info!(
                    chain_id = %summary.chain_id,
                    genesis_hash = %summary.genesis_hash,
                    height = summary.height,
                    total_txs = summary.total_txs,
                    state_root = %summary.state_root,
                    data_dir = %data_dir.display(),
                    "imported and verified chain snapshot"
                );
                return Ok(());
            }
        }
    }

    let db_path = cli.data_dir.join("testnet.redb");
    let configured_genesis = match cli.genesis {
        Some(ref path) => Some(GenesisConfig::load_from_path(path)?),
        None => None,
    };

    let (shutdown_tx, shutdown_rx) = watch::channel(false);

    let (state, bg_handle) = if let Some(follow_url) = cli.follow_url {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .build()?;
        let verified_genesis =
            fetch_and_verify_genesis(&client, &follow_url, configured_genesis.as_ref()).await?;
        let state = NodeState::open_follower(&db_path, verified_genesis, &follow_url)?;
        let info_snapshot = state.chain_info()?;
        info!(
            role = "follower",
            chain_id = %info_snapshot.chain_id,
            genesis_hash = %info_snapshot.genesis_hash,
            height = info_snapshot.height,
            follow_url = %follow_url,
            db_path = %db_path.display(),
            listen = %cli.listen,
            "initialized zekko-testnet-node in verifying follower mode"
        );
        let handle =
            spawn_follower_loop(state.clone(), FollowerConfig::new(follow_url), shutdown_rx);
        (state, handle)
    } else {
        let state = match configured_genesis {
            Some(cfg) => NodeState::open_with_genesis(&db_path, cfg)?,
            None => NodeState::open(&db_path)?,
        };
        let info_snapshot = state.chain_info()?;
        info!(
            role = "leader",
            chain_id = %info_snapshot.chain_id,
            genesis_hash = %info_snapshot.genesis_hash,
            height = info_snapshot.height,
            db_path = %db_path.display(),
            listen = %cli.listen,
            "initialized zekko-testnet-node"
        );
        let handle = spawn_block_sealer(state.clone(), shutdown_rx);
        (state, handle)
    };

    let app = build_router(state);
    let listener = TcpListener::bind(cli.listen).await?;

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal(shutdown_tx))
    .await?;

    let _ = bg_handle.await;
    Ok(())
}

async fn shutdown_signal(shutdown_tx: watch::Sender<bool>) {
    let _ = tokio::signal::ctrl_c().await;
    info!("shutdown signal received; stopping zekko-testnet-node");
    let _ = shutdown_tx.send(true);
}
