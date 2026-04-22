//! HTTP JSON-RPC 2.0 surface for a Zekko node.
//!
//! A single POST endpoint (`/`) accepts JSON-RPC 2.0 requests. Uses **axum**
//! under the hood; the wire format is standard JSON-RPC 2.0 so any generic
//! client (curl, ethers.js, etc.) can talk to it without bespoke URL
//! parsing.
//!
//! Methods:
//!
//! | Method              | Params                              | Returns               |
//! | ------------------- | ----------------------------------- | --------------------- |
//! | `health`            | none                                | `{"ok": true}`        |
//! | `info`              | none                                | `NodeInfo`            |
//! | `tip`               | none                                | `TipInfo`             |
//! | `utxo`              | `{"txid": "hex", "idx": u32}`       | `UtxoInfo`            |
//! | `block_reward`      | `{"height": u64}`                   | `{"height", "reward_zek"}` |
//! | `submit_tx`         | `{"tx_hex": "hex-encoded bincode"}` | `{"tx_id": "hex"}`    |
//!
//! Error codes follow the JSON-RPC 2.0 spec:
//! `-32600` invalid request, `-32601` method not found,
//! `-32602` invalid params, `-32603` internal error.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use anyhow::Context;
use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::Arc;
use thiserror::Error;
use tracing::{info, instrument};
use zekko_ledger::{InMemoryLedger, Ledger, UtxoEntry};
use zekko_mempool::{InMemoryPlainMempool, PlaintextMempool};
use zekko_types::{Hash, Tx, Utxo};

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 wire types
// ---------------------------------------------------------------------------

/// A JSON-RPC 2.0 request object.
#[derive(Debug, Clone, Deserialize)]
struct JsonRpcRequest {
    jsonrpc: String,
    method: String,
    #[serde(default)]
    params: serde_json::Value,
    id: serde_json::Value,
}

/// A JSON-RPC 2.0 success response.
#[derive(Debug, Clone, Serialize)]
struct JsonRpcSuccess {
    jsonrpc: &'static str,
    result: serde_json::Value,
    id: serde_json::Value,
}

/// A JSON-RPC 2.0 error response.
#[derive(Debug, Clone, Serialize)]
struct JsonRpcError {
    jsonrpc: &'static str,
    error: JsonRpcErrorObj,
    id: serde_json::Value,
}

/// Error object inside a JSON-RPC error response.
#[derive(Debug, Clone, Serialize)]
struct JsonRpcErrorObj {
    code: i32,
    message: String,
}

impl JsonRpcErrorObj {
    fn invalid_request(msg: impl Into<String>) -> Self {
        Self {
            code: -32600,
            message: msg.into(),
        }
    }
    fn method_not_found(method: &str) -> Self {
        Self {
            code: -32601,
            message: format!("method not found: {method}"),
        }
    }
    fn invalid_params(msg: impl Into<String>) -> Self {
        Self {
            code: -32602,
            message: msg.into(),
        }
    }
    fn internal(msg: impl Into<String>) -> Self {
        Self {
            code: -32603,
            message: msg.into(),
        }
    }
    fn not_found(msg: impl Into<String>) -> Self {
        Self {
            code: -32004,
            message: msg.into(),
        }
    }
}

enum JsonRpcResponse {
    Ok(JsonRpcSuccess),
    Err(JsonRpcError),
}

impl IntoResponse for JsonRpcResponse {
    fn into_response(self) -> Response {
        match self {
            JsonRpcResponse::Ok(r) => (StatusCode::OK, Json(r)).into_response(),
            JsonRpcResponse::Err(e) => {
                // JSON-RPC errors still return HTTP 200 per spec.
                (StatusCode::OK, Json(e)).into_response()
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Application errors (mapped to JSON-RPC codes)
// ---------------------------------------------------------------------------

/// Errors surfaced to the JSON-RPC layer.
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

impl RpcError {
    fn to_json_rpc(&self, id: serde_json::Value) -> JsonRpcResponse {
        let err = match self {
            RpcError::NotFound => JsonRpcErrorObj::not_found(self.to_string()),
            RpcError::BadRequest(_) => JsonRpcErrorObj::invalid_params(self.to_string()),
            RpcError::Internal(_) => JsonRpcErrorObj::internal(self.to_string()),
        };
        JsonRpcResponse::Err(JsonRpcError {
            jsonrpc: "2.0",
            error: err,
            id,
        })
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

/// Monetary policy constants, echoed in `info`.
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
    mempool: Arc<InMemoryPlainMempool>,
    network: String,
}

/// Build the axum `Router` without binding to a socket (useful for tests).
pub fn build_router(
    ledger: Arc<InMemoryLedger>,
    mempool: Arc<InMemoryPlainMempool>,
    network: impl Into<String>,
) -> Router {
    let state = AppState {
        ledger,
        mempool,
        network: network.into(),
    };
    Router::new()
        .route("/", post(rpc_dispatch))
        .with_state(state)
}

/// Handle returned by [`serve`] so the caller can observe the server task.
///
/// Drop it to detach; `.await` it to block until the server exits; or
/// `select!` on it alongside other node-level tasks so a panic or unexpected
/// exit in the RPC layer propagates as a node-level shutdown signal.
pub type ServeHandle = tokio::task::JoinHandle<()>;

/// Bind and serve the JSON-RPC 2.0 endpoint over HTTP. Runs until the provided
/// shutdown signal fires. Returns the address actually bound (useful for `0`
/// → ephemeral port) and the `JoinHandle` of the background task hosting the
/// server.
///
/// The spawned task is configured to *propagate* errors: if `axum::serve`
/// returns an error or panics, the `JoinHandle` will resolve with `is_panic()`
/// or `is_err()`, so the node supervisor can react instead of silently losing
/// its RPC surface.
pub async fn serve(
    ledger: Arc<InMemoryLedger>,
    mempool: Arc<InMemoryPlainMempool>,
    network: impl Into<String>,
    bind: SocketAddr,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) -> anyhow::Result<(SocketAddr, ServeHandle)> {
    let app = build_router(ledger, mempool, network);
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
// JSON-RPC dispatch
// ---------------------------------------------------------------------------

#[instrument(skip(state, body), fields(method = %body.method))]
async fn rpc_dispatch(
    State(state): State<AppState>,
    Json(body): Json<JsonRpcRequest>,
) -> JsonRpcResponse {
    if body.jsonrpc != "2.0" {
        return JsonRpcResponse::Err(JsonRpcError {
            jsonrpc: "2.0",
            error: JsonRpcErrorObj::invalid_request("jsonrpc must be 2.0"),
            id: body.id,
        });
    }

    let result = match body.method.as_str() {
        "health" => handle_health(),
        "info" => handle_info(&state),
        "tip" => handle_tip(&state),
        "utxo" => handle_utxo(&state, body.params),
        "block_reward" => handle_block_reward(&state, body.params),
        "submit_tx" => handle_submit_tx(&state, body.params),
        _ => {
            return JsonRpcResponse::Err(JsonRpcError {
                jsonrpc: "2.0",
                error: JsonRpcErrorObj::method_not_found(&body.method),
                id: body.id,
            });
        }
    };

    match result {
        Ok(val) => JsonRpcResponse::Ok(JsonRpcSuccess {
            jsonrpc: "2.0",
            result: val,
            id: body.id,
        }),
        Err(e) => e.to_json_rpc(body.id),
    }
}

fn handle_health() -> Result<serde_json::Value, RpcError> {
    Ok(serde_json::json!({ "ok": true }))
}

fn handle_info(state: &AppState) -> Result<serde_json::Value, RpcError> {
    serde_json::to_value(NodeInfo {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        network: state.network.clone(),
        policy: PolicyInfo {
            max_supply_zko: zekko_types::MAX_SUPPLY_ZKO.to_string(),
            max_supply_zek: zekko_types::MAX_SUPPLY_ZEK.to_string(),
            genesis_reward_zko: zekko_types::GENESIS_REWARD_ZKO.to_string(),
            halving_interval: zekko_types::HALVING_INTERVAL,
            zek_per_zko: zekko_types::ZEK_PER_ZKO.to_string(),
        },
    })
    .map_err(|e| RpcError::Internal(e.to_string()))
}

fn handle_tip(state: &AppState) -> Result<serde_json::Value, RpcError> {
    serde_json::to_value(TipInfo {
        height: state.ledger.height(),
        state_root: state.ledger.state_root().to_hex(),
        total_issued_zek: state.ledger.total_issued().to_string(),
        supply_cap_zek: state.ledger.supply_cap().to_string(),
    })
    .map_err(|e| RpcError::Internal(e.to_string()))
}

fn handle_utxo(state: &AppState, params: serde_json::Value) -> Result<serde_json::Value, RpcError> {
    let txid_hex = params
        .get("txid")
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest("missing param: txid".into()))?;
    let idx = params
        .get("idx")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| RpcError::BadRequest("missing param: idx".into()))? as u32;

    let txid_bytes = hex::decode(txid_hex)
        .map_err(|e| RpcError::BadRequest(format!("invalid txid hex: {e}")))?;
    let txid_arr: [u8; 32] = txid_bytes
        .as_slice()
        .try_into()
        .map_err(|_| RpcError::BadRequest("txid must be 32 bytes".into()))?;
    let lookup = Utxo {
        tx: Hash(txid_arr),
        idx,
    };
    let entry: UtxoEntry = state.ledger.get_utxo(&lookup).ok_or(RpcError::NotFound)?;
    serde_json::to_value(UtxoInfo {
        owner: entry.owner.to_string(),
        owner_hex: entry.owner.to_hex(),
        value_zek: entry.value.0.to_string(),
        height: entry.height,
    })
    .map_err(|e| RpcError::Internal(e.to_string()))
}

fn handle_block_reward(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let height = params
        .get("height")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| RpcError::BadRequest("missing param: height".into()))?;
    let reward = state.ledger.block_reward(height);
    Ok(serde_json::json!({
        "height": height,
        "reward_zek": reward.to_string(),
    }))
}

fn handle_submit_tx(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let tx_hex = params
        .get("tx_hex")
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest("missing param: tx_hex".into()))?;
    let tx_bytes =
        hex::decode(tx_hex).map_err(|e| RpcError::BadRequest(format!("invalid tx_hex: {e}")))?;
    let tx: Tx = bincode::deserialize(&tx_bytes)
        .map_err(|e| RpcError::BadRequest(format!("tx deserialization failed: {e}")))?;
    let id = state
        .mempool
        .submit(tx)
        .map_err(|e| RpcError::Internal(format!("mempool submit: {e}")))?;
    Ok(serde_json::json!({
        "tx_id": id.to_hex(),
        "pending": state.mempool.pending(),
    }))
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/// Thin typed async JSON-RPC 2.0 client. Used by `zekko-cli` and any external
/// Rust caller.
#[derive(Debug)]
pub struct Client {
    http: reqwest::Client,
    base: String,
    id: std::sync::atomic::AtomicU64,
}

impl Clone for Client {
    fn clone(&self) -> Self {
        Self {
            http: self.http.clone(),
            base: self.base.clone(),
            id: std::sync::atomic::AtomicU64::new(
                self.id.load(std::sync::atomic::Ordering::SeqCst),
            ),
        }
    }
}

impl Client {
    /// Construct a client that talks to `base` (e.g. `http://127.0.0.1:26657`).
    pub fn new(base: impl Into<String>) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder()
                .user_agent(concat!("zekko-rpc/", env!("CARGO_PKG_VERSION")))
                .build()?,
            base: base.into().trim_end_matches('/').to_owned(),
            id: std::sync::atomic::AtomicU64::new(1),
        })
    }

    fn next_id(&self) -> u64 {
        self.id.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
    }

    async fn call(
        &self,
        method: &str,
        params: serde_json::Value,
    ) -> anyhow::Result<serde_json::Value> {
        let req = serde_json::json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
            "id": self.next_id(),
        });
        let resp: serde_json::Value = self
            .http
            .post(&self.base)
            .json(&req)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;

        if let Some(err) = resp.get("error") {
            let code = err.get("code").and_then(|v| v.as_i64()).unwrap_or(-32603);
            let msg = err
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("unknown error");
            anyhow::bail!("jsonrpc error {code}: {msg}");
        }

        resp.get("result")
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("jsonrpc response missing result field"))
    }

    /// `health` — liveness probe.
    pub async fn health(&self) -> anyhow::Result<()> {
        let body = self.call("health", serde_json::json!({})).await?;
        if body.get("ok").and_then(|v| v.as_bool()) == Some(true) {
            Ok(())
        } else {
            anyhow::bail!("unhealthy response: {body}");
        }
    }

    /// `info` — node version + monetary policy constants.
    pub async fn info(&self) -> anyhow::Result<NodeInfo> {
        let body = self.call("info", serde_json::json!({})).await?;
        Ok(serde_json::from_value(body)?)
    }

    /// `tip` — current ledger head.
    pub async fn tip(&self) -> anyhow::Result<TipInfo> {
        let body = self.call("tip", serde_json::json!({})).await?;
        Ok(serde_json::from_value(body)?)
    }

    /// `block_reward` — deterministic reward at a given height.
    pub async fn block_reward(&self, height: u64) -> anyhow::Result<u128> {
        let body = self
            .call("block_reward", serde_json::json!({"height": height}))
            .await?;
        Ok(body
            .get("reward_zek")
            .and_then(|v| v.as_str())
            .unwrap_or("0")
            .parse()?)
    }

    /// `utxo` — UTXO lookup by (txid, idx). Returns `Ok(None)` on 404.
    pub async fn get_utxo(&self, txid: Hash, idx: u32) -> anyhow::Result<Option<UtxoInfo>> {
        let resp = self
            .call(
                "utxo",
                serde_json::json!({
                    "txid": hex::encode(txid.0),
                    "idx": idx,
                }),
            )
            .await;
        match resp {
            Ok(body) => Ok(Some(serde_json::from_value(body)?)),
            Err(e) => {
                // NotFound is emitted as JSON-RPC error code -32004.
                if e.to_string().starts_with("jsonrpc error -32004:") {
                    Ok(None)
                } else {
                    Err(e)
                }
            }
        }
    }

    /// `submit_tx` — send a raw transaction to the node's mempool.
    pub async fn submit_tx(&self, tx: &Tx) -> anyhow::Result<String> {
        let bytes = bincode::serialize(tx).context("serialize tx")?;
        let body = self
            .call(
                "submit_tx",
                serde_json::json!({"tx_hex": hex::encode(bytes)}),
            )
            .await?;
        body.get("tx_id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .ok_or_else(|| anyhow::anyhow!("submit_tx response missing tx_id"))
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
        let mempool = InMemoryPlainMempool::new();
        let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
        let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0);
        let (bound, _handle) = serve(ledger, mempool, "devnet", addr, async move {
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

    #[tokio::test]
    async fn unknown_method_returns_jsonrpc_error() {
        let (client, _shutdown) = spawn_test_server().await;
        let req = serde_json::json!({
            "jsonrpc": "2.0",
            "method": "no_such_method",
            "params": {},
            "id": 42,
        });
        let resp: serde_json::Value = reqwest::Client::new()
            .post(&client.base)
            .json(&req)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();

        assert!(resp.get("error").is_some());
        assert_eq!(
            resp["error"]["code"].as_i64(),
            Some(-32601),
            "expected method not found"
        );
        assert_eq!(resp["id"], 42);
    }

    #[tokio::test]
    async fn submit_tx_accepts_valid_tx() {
        use zekko_types::{Address, Amount, TxKind, TxOut};
        let (client, shutdown) = spawn_test_server().await;
        let tx = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                owner: Address([1u8; 20]),
                value: Amount::from_zek(10),
            }],
            fee: Amount::from_zek(0),
            valid_until: 1000,
        };
        let id = client.submit_tx(&tx).await.unwrap();
        assert!(!id.is_empty());
        let _ = shutdown.send(());
    }
}
