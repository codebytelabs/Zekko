// SPDX-License-Identifier: MIT OR Apache-2.0
//! Binary entrypoint for `zekko-testnet-node`.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

use clap::Parser;
use std::net::SocketAddr;
use std::path::PathBuf;
use tokio::net::TcpListener;
use tokio::sync::watch;
use tracing::info;
use tracing_subscriber::EnvFilter;
use zekko_testnet_node::{build_router, spawn_block_sealer, NodeState, CHAIN_ID};

#[derive(Debug, Parser)]
#[command(
    name = "zekko-testnet-node",
    version,
    about = "Zekko Post-Quantum Public Testnet node (zekko-testnet-1)"
)]
struct Cli {
    /// Socket address to listen on for HTTP REST, JSON-RPC 2.0, and WebSocket traffic.
    #[arg(long, env = "ZEKKO_LISTEN", default_value = "0.0.0.0:26657")]
    listen: SocketAddr,

    /// Directory where the persistent `testnet.redb` database is stored.
    #[arg(long, env = "ZEKKO_DATA_DIR", default_value = "./data")]
    data_dir: PathBuf,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt().with_env_filter(filter).init();

    let cli = Cli::parse();
    let db_path = cli.data_dir.join("testnet.redb");
    let state = NodeState::open(&db_path)?;
    let info_snapshot = state.chain_info()?;

    info!(
        chain_id = CHAIN_ID,
        height = info_snapshot.height,
        db_path = %db_path.display(),
        listen = %cli.listen,
        "initialized zekko-testnet-node"
    );

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let sealer_handle = spawn_block_sealer(state.clone(), shutdown_rx);

    let app = build_router(state);
    let listener = TcpListener::bind(cli.listen).await?;

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal(shutdown_tx))
    .await?;

    let _ = sealer_handle.await;
    Ok(())
}

async fn shutdown_signal(shutdown_tx: watch::Sender<bool>) {
    let _ = tokio::signal::ctrl_c().await;
    info!("shutdown signal received; stopping zekko-testnet-node");
    let _ = shutdown_tx.send(true);
}
