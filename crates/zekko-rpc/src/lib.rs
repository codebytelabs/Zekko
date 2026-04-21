//! HTTP RPC surface for a Zekko node.
//!
//! Exposes the ledger's read-only view plus a `/health` endpoint. Uses **axum**
//! under the hood; serves plain JSON (not batched JSON-RPC 2.0 — intentionally
//! simple for S1). A `Client` helper provides a typed, `async` client for the
//! CLI and external dApps.
//!
//! Endpoints (all methods: `GET` unless noted):
//!
//! | Path                           | Purpose                                   |
//! | ------------------------------ | ----------------------------------------- |
//! | `/health`                      | Liveness probe. Returns `{"ok": true}`.   |
//! | `/v1/info`                     | Node version + monetary policy constants. |
//! | `/v1/ledger/tip`               | Current height, state root, issuance.     |
//! | `/v1/ledger/utxo/:txid/:idx`   | UTXO lookup by (txid hex, index).         |
//! | `/v1/policy/block_reward/:h`   | Deterministic reward at a given height.   |
//!
//! Endpoints are stable within a major version; breaking changes require a
//! version bump of the `/v1` prefix.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::Arc;
use thiserror::Error;
use tracing::{info, instrument};
use zekko_ledger::{InMemoryLedger, Ledger, UtxoEntry};
use zekko_types::{Hash, Utxo};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors surfaced to the HTTP layer.
#[derive(Debug, Error)]
pub enum RpcError {
    /// Resource not found.
    #[error("not found")]
    NotFound,

    /// Bad request (malformed input).
    #[error("bad request: {0}")]
    BadRequest(String),

    /// Internal server error.
    #[error("internal error: {0}")]
    Internal(String),
}

impl IntoResponse for RpcError {
    fn into_response(self) -> Response {
        let (code, message) = match &self {
            RpcError::NotFound => (StatusCode::NOT_FOUND, self.to_string()),
            RpcError::BadRequest(_) => (StatusCode::BAD_REQUEST, self.to_string()),
            RpcError::Internal(_) => (StatusCode::INTERNAL_SERVER_ERROR, self.to_string()),
        };
        let body = Json(serde_json::json!({ "error": message }));
        (code, body).into_response()
    }
}

// ---------------------------------------------------------------------------
// Response shapes
// ---------------------------------------------------------------------------

/// Node version + monetary policy metadata.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeInfo {
    /// Node software version (matches the crate version).
    pub version: String,
    /// Protocol/network identifier ("mainnet", "devnet", ...).
    pub network: String,
    /// Monetary policy constants, echoed to clients for sanity checking.
    pub policy: PolicyInfo,
}

/// Monetary policy constants, echoed in `/v1/info`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PolicyInfo {
    /// Max supply in whole ZKO.
    pub max_supply_zko: String,
    /// Max supply in base units (zek).
    pub max_supply_zek: String,
    /// Genesis reward in whole ZKO.
    pub genesis_reward_zko: String,
    /// Blocks per halving.
    pub halving_interval: u64,
    /// Base units per whole ZKO (10⁸).
    pub zek_per_zko: String,
}

/// Ledger head snapshot.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TipInfo {
    /// Current height (0 after genesis only).
    pub height: u64,
    /// Current state root (hex).
    pub state_root: String,
    /// Cumulative issuance in base units (zek).
    pub total_issued_zek: String,
    /// Monetary cap (zek).
    pub supply_cap_zek: String,
}

/// UTXO lookup response.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UtxoInfo {
    /// Owner address (bech32-ish `zk…` form).
    pub owner: String,
    /// Owner address (raw hex).
    pub owner_hex: String,
    /// Value in zek.
    pub value_zek: String,
    /// Block height the output was created at.
    pub height: u64,
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

/// Injected application state for the HTTP handlers.
#[derive(Clone)]
struct AppState {
    ledger: Arc<InMemoryLedger>,
    network: String,
}

/// Build the axum `Router` without binding to a socket (useful for tests).
pub fn build_router(ledger: Arc<InMemoryLedger>, network: impl Into<String>) -> Router {
    let state = AppState {
        ledger,
        network: network.into(),
    };
    Router::new()
        .route("/health", get(health))
        .route("/v1/info", get(info))
        .route("/v1/ledger/tip", get(tip))
        .route("/v1/ledger/utxo/:txid/:idx", get(utxo))
        .route("/v1/policy/block_reward/:height", get(block_reward))
        .with_state(state)
}

/// Handle returned by [`serve`] so the caller can observe the server task.
///
/// Drop it to detach; `.await` it to block until the server exits; or
/// `select!` on it alongside other node-level tasks so a panic or unexpected
/// exit in the RPC layer propagates as a node-level shutdown signal.
pub type ServeHandle = tokio::task::JoinHandle<()>;

/// Bind and serve the RPC over HTTP. Runs until the provided shutdown signal
/// fires. Returns the address actually bound (useful for `0` → ephemeral port)
/// and the `JoinHandle` of the background task hosting the server.
///
/// The spawned task is configured to *propagate* errors: if `axum::serve`
/// returns an error or panics, the `JoinHandle` will resolve with `is_panic()`
/// or `is_err()`, so the node supervisor can react instead of silently losing
/// its RPC surface.
pub async fn serve(
    ledger: Arc<InMemoryLedger>,
    network: impl Into<String>,
    bind: SocketAddr,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) -> anyhow::Result<(SocketAddr, ServeHandle)> {
    let app = build_router(ledger, network);
    let listener = tokio::net::TcpListener::bind(bind).await?;
    let local = listener.local_addr()?;
    info!(target = "zekko-rpc", %local, "rpc listening");

    let handle = tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app)
            .with_graceful_shutdown(shutdown)
            .await
        {
            tracing::error!(target = "zekko-rpc", "rpc serve error: {e}");
            // Surface the failure to the supervisor via a panic on the task.
            panic!("rpc server terminated unexpectedly: {e}");
        }
    });
    Ok((local, handle))
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async fn health() -> Json<serde_json::Value> {
    Json(serde_json::json!({ "ok": true }))
}

#[instrument(skip(state))]
async fn info(State(state): State<AppState>) -> Json<NodeInfo> {
    Json(NodeInfo {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        network: state.network,
        policy: PolicyInfo {
            max_supply_zko: zekko_types::MAX_SUPPLY_ZKO.to_string(),
            max_supply_zek: zekko_types::MAX_SUPPLY_ZEK.to_string(),
            genesis_reward_zko: zekko_types::GENESIS_REWARD_ZKO.to_string(),
            halving_interval: zekko_types::HALVING_INTERVAL,
            zek_per_zko: zekko_types::ZEK_PER_ZKO.to_string(),
        },
    })
}

#[instrument(skip(state))]
async fn tip(State(state): State<AppState>) -> Json<TipInfo> {
    Json(TipInfo {
        height: state.ledger.height(),
        state_root: state.ledger.state_root().to_hex(),
        total_issued_zek: state.ledger.total_issued().to_string(),
        supply_cap_zek: state.ledger.supply_cap().to_string(),
    })
}

#[instrument(skip(state))]
async fn utxo(
    State(state): State<AppState>,
    Path((txid, idx)): Path<(String, u32)>,
) -> Result<Json<UtxoInfo>, RpcError> {
    let txid_bytes = hex::decode(&txid).map_err(|e| RpcError::BadRequest(e.to_string()))?;
    let txid_arr: [u8; 32] = txid_bytes
        .as_slice()
        .try_into()
        .map_err(|_| RpcError::BadRequest("txid must be 32 bytes".into()))?;
    let lookup = Utxo {
        tx: Hash(txid_arr),
        idx,
    };
    let entry: UtxoEntry = state.ledger.get_utxo(&lookup).ok_or(RpcError::NotFound)?;
    Ok(Json(UtxoInfo {
        owner: entry.owner.to_string(),
        owner_hex: entry.owner.to_hex(),
        value_zek: entry.value.0.to_string(),
        height: entry.height,
    }))
}

#[instrument(skip(state))]
async fn block_reward(
    State(state): State<AppState>,
    Path(height): Path<u64>,
) -> Json<serde_json::Value> {
    let reward = state.ledger.block_reward(height);
    Json(serde_json::json!({
        "height": height,
        "reward_zek": reward.to_string(),
    }))
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/// Thin typed async client targeting the endpoints above. Used by `zekko-cli`
/// and any external Rust caller.
#[derive(Debug, Clone)]
pub struct Client {
    http: reqwest::Client,
    base: String,
}

impl Client {
    /// Construct a client that talks to `base` (e.g. `http://127.0.0.1:26657`).
    pub fn new(base: impl Into<String>) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder()
                .user_agent(concat!("zekko-rpc/", env!("CARGO_PKG_VERSION")))
                .build()?,
            base: base.into().trim_end_matches('/').to_owned(),
        })
    }

    /// GET `/health`. Returns `Ok(())` iff the node responds OK.
    pub async fn health(&self) -> anyhow::Result<()> {
        let body: serde_json::Value = self
            .http
            .get(format!("{}/health", self.base))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        if body.get("ok").and_then(|v| v.as_bool()) == Some(true) {
            Ok(())
        } else {
            anyhow::bail!("unhealthy response: {body}");
        }
    }

    /// GET `/v1/info`.
    pub async fn info(&self) -> anyhow::Result<NodeInfo> {
        Ok(self
            .http
            .get(format!("{}/v1/info", self.base))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?)
    }

    /// GET `/v1/ledger/tip`.
    pub async fn tip(&self) -> anyhow::Result<TipInfo> {
        Ok(self
            .http
            .get(format!("{}/v1/ledger/tip", self.base))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?)
    }

    /// GET `/v1/policy/block_reward/:height`.
    pub async fn block_reward(&self, height: u64) -> anyhow::Result<u128> {
        let body: serde_json::Value = self
            .http
            .get(format!("{}/v1/policy/block_reward/{height}", self.base))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(body
            .get("reward_zek")
            .and_then(|v| v.as_str())
            .unwrap_or("0")
            .parse()?)
    }

    /// GET `/v1/ledger/utxo/:txid/:idx`. Returns `Ok(None)` on 404.
    pub async fn get_utxo(&self, txid: Hash, idx: u32) -> anyhow::Result<Option<UtxoInfo>> {
        let resp = self
            .http
            .get(format!(
                "{}/v1/ledger/utxo/{}/{idx}",
                self.base,
                hex::encode(txid.0)
            ))
            .send()
            .await?;
        if resp.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        Ok(Some(resp.error_for_status()?.json().await?))
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{IpAddr, Ipv4Addr};

    async fn spawn_test_server() -> (Client, tokio::sync::oneshot::Sender<()>) {
        let ledger = InMemoryLedger::new();
        let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
        let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0);
        let (bound, _handle) = serve(ledger, "devnet", addr, async move {
            let _ = shutdown_rx.await;
        })
        .await
        .unwrap();
        let base = format!("http://{bound}");
        // Small sleep to ensure the acceptor is ready.
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        (Client::new(base).unwrap(), shutdown_tx)
    }

    #[tokio::test]
    async fn health_endpoint_returns_ok() {
        let (client, shutdown) = spawn_test_server().await;
        client.health().await.unwrap();
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn info_endpoint_matches_monetary_constants() {
        let (client, shutdown) = spawn_test_server().await;
        let info = client.info().await.unwrap();
        assert_eq!(info.network, "devnet");
        assert_eq!(info.policy.max_supply_zko, "21000000000000");
        assert_eq!(info.policy.zek_per_zko, "100000000");
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn tip_starts_at_zero_on_fresh_ledger() {
        let (client, shutdown) = spawn_test_server().await;
        let tip = client.tip().await.unwrap();
        assert_eq!(tip.height, 0);
        assert_eq!(tip.total_issued_zek, "0");
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn block_reward_matches_genesis_at_height_zero() {
        let (client, shutdown) = spawn_test_server().await;
        let reward = client.block_reward(0).await.unwrap();
        assert_eq!(reward, zekko_types::GENESIS_REWARD_ZEK);
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn utxo_lookup_returns_none_for_missing() {
        let (client, shutdown) = spawn_test_server().await;
        let missing = client.get_utxo(Hash::ZERO, 0).await.unwrap();
        assert!(missing.is_none());
        let _ = shutdown.send(());
    }
}
