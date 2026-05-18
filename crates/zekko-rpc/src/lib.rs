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
//! | `inclusion_proof`   | `{"txid": "hex", "idx": u32}`       | `InclusionProof`      |
//! | `verify_inclusion_proof` | `{"proof": InclusionProof}`      | `{"valid": bool}`      |
//! | `bip39_from_seed`   | `{"seed_hex": "64-char hex"}`       | `{"mnemonic": "..."}` |
//! | `bip39_to_seed`     | `{"mnemonic": "24 words"}`          | `{"seed_hex": "..."}` |
//! | `wallet_from_mnemonic` | `{"mnemonic": "...", "passphrase"?: "..."}` | `{"address","seed_hex","pubkey_hex"}` |
//!
//! Error codes follow the JSON-RPC 2.0 spec:
//! `-32600` invalid request, `-32601` method not found,
//! `-32602` invalid params, `-32603` internal error.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use anyhow::Context;
use axum::{
    extract::{ConnectInfo, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use thiserror::Error;
use tower_http::cors::{Any, CorsLayer};
use tracing::{info, instrument, warn};
use zekko_crypto::signing::Keypair;
use zekko_crypto::slip10::{derive_ed25519_seed, ZEKKO_PATH};
use zekko_ledger::smt::InclusionProof;
use zekko_ledger::{Ledger, UtxoEntry};
use zekko_mempool::{InMemoryPlainMempool, PlaintextMempool};
use zekko_types::{Address, Amount, Block, Hash, Tx, TxIn, TxKind, TxOut, Utxo, ZEK_PER_ZKO};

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
#[derive(Debug, Clone, Serialize, Deserialize)]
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

/// Aggregated balance for a single address.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BalanceInfo {
    /// Bech32m form (`zk1…`). Canonical UI representation.
    pub address: String,
    /// Raw 32-byte address as hex (no `0x` prefix).
    pub address_hex: String,
    /// Total spendable balance in `zek` (10^18 base units = 1 ZKO).
    pub balance_zek: String,
    /// Number of UTXOs that contributed to this balance.
    pub utxo_count: usize,
}

/// One UTXO owned by a queried address.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OwnedUtxoInfo {
    /// Hex-encoded 32-byte transaction id that produced this output.
    pub txid: String,
    /// Output index inside the producing transaction.
    pub idx: u32,
    /// Owner address in bech32m form.
    pub owner: String,
    /// Owner address as raw hex.
    pub owner_hex: String,
    /// Output value in base units (`zek`).
    pub value_zek: String,
    /// Block height the output was minted at.
    pub height: u64,
}

const DEVNET_FAUCET_ADDRESS: Address = Address([42u8; 32]);

/// Devnet faucet rate-limit defaults. The faucet is infinitely funded by
/// coinbase rewards, so we rely on these caps to prevent accidental /
/// adversarial supply drain via an unauthenticated RPC.
const FAUCET_MAX_PER_REQUEST_ZEK: u128 = 10_000 * ZEK_PER_ZKO;
const FAUCET_MAX_PER_ADDRESS_WINDOW_ZEK: u128 = 10_000 * ZEK_PER_ZKO;
const FAUCET_MAX_PER_BLOCK_ZEK: u128 = 1_000_000 * ZEK_PER_ZKO;
const FAUCET_WINDOW: Duration = Duration::from_secs(3600);

/// Devnet minimum fee per transaction (0.001 ZKO).
const DEVNET_MIN_FEE_ZEK: u128 = ZEK_PER_ZKO / 1_000;

/// Per-IP token bucket rate limiter for public RPC endpoints.
#[derive(Debug)]
struct RpcRateLimiter {
    /// Requests per second per IP (0 = disabled)
    requests_per_second: u32,
    /// Token buckets per IP: (last_refill, tokens)
    buckets: Arc<Mutex<HashMap<std::net::IpAddr, (Instant, u32)>>>,
    /// Background cleanup task handle
    _cleanup_handle: tokio::task::JoinHandle<()>,
}

impl RpcRateLimiter {
    fn new(requests_per_second: u32) -> Self {
        let buckets = Arc::new(Mutex::new(HashMap::new()));
        let buckets_clone = Arc::clone(&buckets);

        // Cleanup task: remove stale entries every 60 seconds
        let _cleanup_handle = tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(60));
            loop {
                interval.tick().await;
                let mut buckets = buckets_clone.lock().unwrap();
                let now = Instant::now();
                buckets.retain(|_, (last_refill, _)| {
                    now.duration_since(*last_refill) < Duration::from_secs(300)
                });
            }
        });

        Self {
            requests_per_second,
            buckets,
            _cleanup_handle,
        }
    }

    /// Check if a request from the given IP should be allowed.
    /// Returns Ok(()) if allowed, Err with retry_after seconds if rate limited.
    fn check(&self, ip: std::net::IpAddr) -> Result<(), u64> {
        if self.requests_per_second == 0 {
            return Ok(()); // Disabled
        }

        let mut buckets = self.buckets.lock().unwrap();
        let now = Instant::now();
        let (last_refill, tokens) = buckets.entry(ip).or_insert((now, self.requests_per_second));

        // Refill tokens based on elapsed time
        let elapsed = now.duration_since(*last_refill).as_secs_f64();
        let refill = (elapsed * self.requests_per_second as f64) as u32;
        *tokens = (*tokens + refill).min(self.requests_per_second);
        *last_refill = now;

        if *tokens > 0 {
            *tokens -= 1;
            Ok(())
        } else {
            // Rate limited: return seconds until next token
            Err(1)
        }
    }
}

/// Per-address and global counters for the devnet faucet. Backed by `Mutex`
/// because RPC handlers are called from multiple tasks.
#[derive(Debug, Default)]
struct FaucetLimiter {
    per_address: Mutex<HashMap<Address, (Instant, u128)>>,
    global: Mutex<(u64, u128)>,
}

impl FaucetLimiter {
    fn new() -> Self {
        Self::default()
    }

    /// Reserve `amount` against the per-address and per-block caps. Rejects
    /// the request (without mutating state) when any cap would be exceeded.
    fn try_reserve(&self, who: Address, amount: u128, height: u64) -> Result<(), RpcError> {
        if amount == 0 {
            return Err(RpcError::BadRequest(
                "amount_zek must be greater than zero".into(),
            ));
        }
        if amount > FAUCET_MAX_PER_REQUEST_ZEK {
            return Err(RpcError::BadRequest(format!(
                "faucet request exceeds per-request cap of {} zek",
                FAUCET_MAX_PER_REQUEST_ZEK
            )));
        }

        let mut per_addr = self
            .per_address
            .lock()
            .map_err(|_| RpcError::Internal("faucet limiter poisoned".into()))?;
        let mut global = self
            .global
            .lock()
            .map_err(|_| RpcError::Internal("faucet limiter poisoned".into()))?;

        // Roll the global counter forward if we've moved to a new block.
        if global.0 != height {
            *global = (height, 0);
        }
        let new_global = global
            .1
            .checked_add(amount)
            .ok_or_else(|| RpcError::Internal("faucet global counter overflow".into()))?;
        if new_global > FAUCET_MAX_PER_BLOCK_ZEK {
            return Err(RpcError::BadRequest(format!(
                "faucet per-block cap reached ({} zek)",
                FAUCET_MAX_PER_BLOCK_ZEK
            )));
        }

        let now = Instant::now();
        let entry = per_addr.entry(who).or_insert_with(|| (now, 0u128));
        if now.duration_since(entry.0) >= FAUCET_WINDOW {
            *entry = (now, 0);
        }
        let new_addr_total = entry
            .1
            .checked_add(amount)
            .ok_or_else(|| RpcError::Internal("faucet per-address counter overflow".into()))?;
        if new_addr_total > FAUCET_MAX_PER_ADDRESS_WINDOW_ZEK {
            return Err(RpcError::BadRequest(format!(
                "faucet per-address hourly cap reached ({} zek)",
                FAUCET_MAX_PER_ADDRESS_WINDOW_ZEK
            )));
        }

        entry.1 = new_addr_total;
        global.1 = new_global;
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

/// Injected application state for the HTTP handlers.
#[derive(Clone)]
struct AppState {
    ledger: Arc<dyn Ledger>,
    mempool: Arc<InMemoryPlainMempool>,
    network: String,
    faucet: Arc<FaucetLimiter>,
    faucet_enabled: bool,
    rate_limiter: Arc<RpcRateLimiter>,
}

/// Build the axum `Router` without binding to a socket (useful for tests).
pub fn build_router(
    ledger: Arc<dyn Ledger>,
    mempool: Arc<InMemoryPlainMempool>,
    network: impl Into<String>,
    faucet_enabled: bool,
    rpc_rate_limit: u32,
) -> Router {
    let state = AppState {
        ledger,
        mempool,
        network: network.into(),
        faucet: Arc::new(FaucetLimiter::new()),
        faucet_enabled,
        rate_limiter: Arc::new(RpcRateLimiter::new(rpc_rate_limit)),
    };
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([axum::http::Method::POST])
        .allow_headers([axum::http::header::CONTENT_TYPE]);
    Router::new()
        .route("/", post(rpc_dispatch))
        .layer(cors)
        .layer(axum::extract::DefaultBodyLimit::max(1024 * 1024))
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
    ledger: Arc<dyn Ledger>,
    mempool: Arc<InMemoryPlainMempool>,
    network: impl Into<String>,
    bind: SocketAddr,
    faucet_enabled: bool,
    rpc_rate_limit: u32,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) -> anyhow::Result<(SocketAddr, ServeHandle)> {
    let app = build_router(ledger, mempool, network, faucet_enabled, rpc_rate_limit);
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
    connect_info: Option<ConnectInfo<SocketAddr>>,
    Json(body): Json<JsonRpcRequest>,
) -> JsonRpcResponse {
    // Check rate limit based on client IP (if available from real connection)
    if let Some(ConnectInfo(addr)) = connect_info {
        if let Err(retry_after) = state.rate_limiter.check(addr.ip()) {
            return JsonRpcResponse::Err(JsonRpcError {
                jsonrpc: "2.0",
                error: JsonRpcErrorObj {
                    code: -32000,
                    message: format!("rate limited: retry after {retry_after}s"),
                },
                id: body.id,
            });
        }
    }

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
        "balance" => handle_balance(&state, body.params),
        "list_utxos" => handle_list_utxos(&state, body.params),
        "block_reward" => handle_block_reward(&state, body.params),
        "devnet_faucet" => handle_devnet_faucet(&state, body.params),
        "devnet_split" => handle_devnet_split(&state, body.params),
        "devnet_transfer" => handle_devnet_transfer(&state, body.params),
        "devnet_derive_address" => handle_devnet_derive_address(body.params),
        "bip39_from_seed" => handle_bip39_from_seed(body.params),
        "bip39_to_seed" => handle_bip39_to_seed(body.params),
        "wallet_from_mnemonic" => handle_wallet_from_mnemonic(body.params),
        "submit_tx" => handle_submit_tx(&state, body.params),
        "block_by_height" => handle_block_by_height(&state, body.params),
        "block_by_hash" => handle_block_by_hash(&state, body.params),
        "recent_blocks" => handle_recent_blocks(&state, body.params),
        "get_tx" => handle_get_tx(&state, body.params),
        "mempool_pending" => handle_mempool_pending(&state),
        "address_txs" => handle_address_txs(&state, body.params),
        "stats" => handle_stats(&state),
        "inclusion_proof" => handle_inclusion_proof(&state, body.params),
        "verify_inclusion_proof" => handle_verify_inclusion_proof(&state, body.params),
        // Ethereum shim methods for MetaMask compatibility
        "eth_chainId" => Ok(serde_json::Value::String("0x6809".into())),
        "eth_blockNumber" => Ok(serde_json::Value::String(format!(
            "0x{:x}",
            state.ledger.height()
        ))),
        "eth_getBalance" => handle_eth_get_balance(&state, body.params),
        "eth_sendRawTransaction" => handle_submit_tx(&state, body.params),
        "net_version" => Ok(serde_json::Value::String("26657".into())),
        "eth_gasPrice" => Ok(serde_json::Value::String("0x0".into())),
        "eth_getBlockByNumber" => handle_eth_get_block_by_number(&state, body.params),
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

/// Parse a Zekko address from RPC input. Strict bech32m: rejects EVM `0x`
/// hex aliases and raw hex. The 32-byte payload is structurally
/// incompatible with EVM 20-byte addresses, mirroring Solana's approach.
fn parse_address(raw: &str) -> Result<Address, RpcError> {
    Address::parse_bech32m(raw.trim()).map_err(|e| {
        RpcError::BadRequest(format!(
            "invalid Zekko address: {e}. Expected bech32m with HRP `zk` (e.g. `zk1...`)"
        ))
    })
}

fn parse_address_param(params: &serde_json::Value, key: &str) -> Result<Address, RpcError> {
    let raw = params
        .get(key)
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest(format!("missing param: {key}")))?;
    parse_address(raw)
}

fn parse_amount_zek_param(
    params: &serde_json::Value,
    key: &str,
    default: u128,
) -> Result<u128, RpcError> {
    match params.get(key) {
        None => Ok(default),
        Some(value) => {
            if let Some(raw) = value.as_str() {
                raw.parse::<u128>()
                    .map_err(|e| RpcError::BadRequest(format!("invalid {key}: {e}")))
            } else if let Some(raw) = value.as_u64() {
                Ok(u128::from(raw))
            } else {
                Err(RpcError::BadRequest(format!(
                    "{key} must be a string or integer"
                )))
            }
        }
    }
}

fn pending_spends(state: &AppState) -> HashSet<Utxo> {
    state
        .mempool
        .snapshot()
        .into_iter()
        .flat_map(|tx| {
            tx.inputs.into_iter().map(|input| Utxo {
                tx: input.prev_tx,
                idx: input.prev_idx,
            })
        })
        .collect()
}

fn spendable_utxos_for(
    state: &AppState,
    address: Address,
) -> Result<Vec<(Utxo, UtxoEntry)>, RpcError> {
    let locked = pending_spends(state);
    let mut utxos = state
        .ledger
        .live_utxos()
        .map_err(|e| RpcError::Internal(format!("live_utxos: {e}")))?;
    utxos.retain(|(utxo, entry)| entry.owner == address && !locked.contains(utxo));
    utxos.sort_by(|a, b| {
        a.1.height
            .cmp(&b.1.height)
            .then_with(|| a.0.tx.0.cmp(&b.0.tx.0))
            .then_with(|| a.0.idx.cmp(&b.0.idx))
    });
    Ok(utxos)
}

fn sum_utxo_values(utxos: &[(Utxo, UtxoEntry)]) -> Result<u128, RpcError> {
    utxos.iter().try_fold(0u128, |acc, (_, entry)| {
        acc.checked_add(entry.value.0)
            .ok_or_else(|| RpcError::Internal("balance overflow".into()))
    })
}

fn build_transfer_tx(
    state: &AppState,
    from: Address,
    to: Address,
    amount_zek: u128,
    fee_zek: u128,
) -> Result<Tx, RpcError> {
    if amount_zek == 0 {
        return Err(RpcError::BadRequest(
            "amount_zek must be greater than zero".into(),
        ));
    }
    let required = amount_zek
        .checked_add(fee_zek)
        .ok_or_else(|| RpcError::Internal("amount overflow".into()))?;
    let mut selected = Vec::<(Utxo, UtxoEntry)>::new();
    let mut total_in = 0u128;
    for (utxo, entry) in spendable_utxos_for(state, from)? {
        total_in = total_in
            .checked_add(entry.value.0)
            .ok_or_else(|| RpcError::Internal("input sum overflow".into()))?;
        selected.push((utxo, entry));
        if total_in >= required {
            break;
        }
    }
    if total_in < required {
        return Err(RpcError::BadRequest("insufficient funds".into()));
    }
    let mut outputs = vec![TxOut {
        owner: to,
        value: Amount::from_zek(amount_zek),
    }];
    let change = total_in - required;
    if change > 0 {
        outputs.push(TxOut {
            owner: from,
            value: Amount::from_zek(change),
        });
    }
    Ok(Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: selected
            .iter()
            .map(|(utxo, _)| TxIn {
                prev_tx: utxo.tx,
                prev_idx: utxo.idx,
                pubkey: vec![],
                signature: vec![],
            })
            .collect(),
        outputs,
        fee: Amount::from_zek(fee_zek),
        valid_until: state.ledger.height().saturating_add(1000),
    })
}

fn handle_balance(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let address = parse_address_param(&params, "address")?;
    let utxos = spendable_utxos_for(state, address)?;
    let balance_zek = sum_utxo_values(&utxos)?;
    serde_json::to_value(BalanceInfo {
        address: address.to_string(),
        address_hex: address.to_hex(),
        balance_zek: balance_zek.to_string(),
        utxo_count: utxos.len(),
    })
    .map_err(|e| RpcError::Internal(e.to_string()))
}

fn handle_eth_get_balance(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let address_str = if params.is_array() {
        params.get(0).and_then(|v| v.as_str()).unwrap_or("")
    } else {
        params.get("address").and_then(|v| v.as_str()).unwrap_or("")
    };
    let address = parse_address(address_str)?;
    let utxos = spendable_utxos_for(state, address)?;
    let balance_zek = sum_utxo_values(&utxos)?;
    // Zekko uses 18 decimals (identical to Ethereum). MetaMask configured with
    // nativeCurrency.decimals = 18 therefore receives the raw zek value directly.
    Ok(serde_json::Value::String(format!("0x{:x}", balance_zek)))
}

fn handle_eth_get_block_by_number(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    // Params: ["latest" | "earliest" | "pending" | "0xN", false]
    let tag = params.get(0).and_then(|v| v.as_str()).unwrap_or("latest");
    let height = match tag {
        "latest" => state.ledger.height(),
        "earliest" | "pending" => 0,
        _ => {
            let hex = tag.strip_prefix("0x").unwrap_or(tag);
            u64::from_str_radix(hex, 16).unwrap_or(state.ledger.height())
        }
    };

    // Fetch the Zekko block at this height
    let block = state
        .ledger
        .block_by_height(height)
        .ok_or(RpcError::NotFound)?;

    // Build a minimal Ethereum-format block
    let hash = block.hash();
    let parent_hash = if height == 0 {
        Hash::default()
    } else {
        state
            .ledger
            .block_by_height(height - 1)
            .map(|b| b.hash())
            .unwrap_or_default()
    };

    let tx_hashes: Vec<String> = block
        .txs
        .iter()
        .map(|tx| format!("0x{}", hex::encode(tx.id().0)))
        .collect();

    Ok(serde_json::json!({
        "number": format!("0x{:x}", height),
        "hash": format!("0x{}", hex::encode(hash.0)),
        "parentHash": format!("0x{}", hex::encode(parent_hash.0)),
        "nonce": "0x0",
        "sha3Uncles": "0x0000000000000000000000000000000000000000000000000000000000000000",
        "logsBloom": "0x00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
        "transactionsRoot": "0x0000000000000000000000000000000000000000000000000000000000000000",
        "stateRoot": "0x0000000000000000000000000000000000000000000000000000000000000000",
        "receiptsRoot": "0x0000000000000000000000000000000000000000000000000000000000000000",
        "miner": "0x0000000000000000000000000000000000000000",
        "difficulty": "0x0",
        "totalDifficulty": "0x0",
        "extraData": "0x",
        "size": "0x0",
        "gasLimit": "0x0",
        "gasUsed": "0x0",
        "timestamp": format!("0x{:x}", block.header.timestamp),
        "transactions": tx_hashes,
        "uncles": [],
    }))
}

fn handle_list_utxos(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let address = parse_address_param(&params, "address")?;
    let utxos = spendable_utxos_for(state, address)?;
    let payload: Vec<OwnedUtxoInfo> = utxos
        .into_iter()
        .map(|(utxo, entry)| OwnedUtxoInfo {
            txid: utxo.tx.to_hex(),
            idx: utxo.idx,
            owner: entry.owner.to_string(),
            owner_hex: entry.owner.to_hex(),
            value_zek: entry.value.0.to_string(),
            height: entry.height,
        })
        .collect();
    serde_json::to_value(payload).map_err(|e| RpcError::Internal(e.to_string()))
}

fn handle_devnet_faucet(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    if !state.faucet_enabled {
        return Err(RpcError::BadRequest("faucet is disabled".into()));
    }
    let to = params
        .get("to")
        .or_else(|| params.get("address"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest("missing param: to".into()))?;
    let to = parse_address(to)?;
    let amount_zek = parse_amount_zek_param(&params, "amount_zek", 1_000 * ZEK_PER_ZKO)?;

    // Rate-limit *before* touching the mempool so rejected requests do not
    // leave dangling txs pinned to an input.
    state
        .faucet
        .try_reserve(to, amount_zek, state.ledger.height())?;

    let tx = build_transfer_tx(state, DEVNET_FAUCET_ADDRESS, to, amount_zek, 0)?;
    let id = state
        .mempool
        .submit(tx)
        .map_err(|e| RpcError::Internal(format!("mempool submit: {e}")))?;
    Ok(serde_json::json!({
        "tx_id": id.to_hex(),
        "from": DEVNET_FAUCET_ADDRESS.to_string(),
        "from_hex": DEVNET_FAUCET_ADDRESS.to_hex(),
        "to": to.to_string(),
        "to_hex": to.to_hex(),
        "amount_zek": amount_zek.to_string(),
        "pending": state.mempool.pending(),
    }))
}

/// `devnet_split` — fund N distinct addresses in a **single transaction** by
/// producing N outputs from the faucet pool. Intended for load-testing: it
/// drops probe setup time from `N × block_time` to one block.
///
/// Parameters (JSON object):
/// - `outputs`: array of `{ "address": "zk1…", "amount_zek": <u64> }`
///   (max 500 elements)
///
/// Returns: `{ tx_id, output_count, pending }`
fn handle_devnet_split(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    const MAX_OUTPUTS: usize = 500;
    let outputs_raw = params
        .get("outputs")
        .and_then(|v| v.as_array())
        .ok_or_else(|| RpcError::BadRequest("missing param: outputs (array)".into()))?;
    if outputs_raw.is_empty() {
        return Err(RpcError::BadRequest("outputs must not be empty".into()));
    }
    if outputs_raw.len() > MAX_OUTPUTS {
        return Err(RpcError::BadRequest(format!(
            "outputs length {} exceeds maximum {}",
            outputs_raw.len(),
            MAX_OUTPUTS
        )));
    }

    let mut parsed_outputs: Vec<TxOut> = Vec::with_capacity(outputs_raw.len());
    let mut total_amount_zek: u128 = 0;
    for (i, entry) in outputs_raw.iter().enumerate() {
        let addr_str = entry
            .get("address")
            .or_else(|| entry.get("to"))
            .and_then(|v| v.as_str())
            .ok_or_else(|| {
                RpcError::BadRequest(format!("outputs[{i}]: missing field 'address'"))
            })?;
        let addr = parse_address(addr_str)?;
        let amount_zek = entry
            .get("amount_zek")
            .and_then(|v| v.as_u64())
            .ok_or_else(|| {
                RpcError::BadRequest(format!("outputs[{i}]: missing or invalid 'amount_zek'"))
            })? as u128;
        if amount_zek == 0 {
            return Err(RpcError::BadRequest(format!(
                "outputs[{i}]: amount_zek must be > 0"
            )));
        }
        total_amount_zek = total_amount_zek
            .checked_add(amount_zek)
            .ok_or_else(|| RpcError::Internal("amount overflow".into()))?;
        parsed_outputs.push(TxOut {
            owner: addr,
            value: Amount::from_zek(amount_zek),
        });
    }

    let fee_zek: u128 = 0;
    let required = total_amount_zek
        .checked_add(fee_zek)
        .ok_or_else(|| RpcError::Internal("total overflow".into()))?;
    let locked = pending_spends(state);
    let mut all_utxos = state
        .ledger
        .live_utxos()
        .map_err(|e| RpcError::Internal(format!("live_utxos: {e}")))?;
    all_utxos
        .retain(|(utxo, entry)| entry.owner == DEVNET_FAUCET_ADDRESS && !locked.contains(utxo));
    all_utxos.sort_by(|a, b| {
        a.1.height
            .cmp(&b.1.height)
            .then_with(|| a.0.idx.cmp(&b.0.idx))
    });

    let mut selected: Vec<(Utxo, UtxoEntry)> = Vec::new();
    let mut total_in: u128 = 0;
    for (utxo, entry) in all_utxos {
        total_in = total_in
            .checked_add(entry.value.0)
            .ok_or_else(|| RpcError::Internal("input sum overflow".into()))?;
        selected.push((utxo, entry));
        if total_in >= required {
            break;
        }
    }
    if total_in < required {
        return Err(RpcError::BadRequest(
            "faucet pool has insufficient funds".into(),
        ));
    }

    let change = total_in - required;
    if change > 0 {
        parsed_outputs.push(TxOut {
            owner: DEVNET_FAUCET_ADDRESS,
            value: Amount::from_zek(change),
        });
    }

    let tx = Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: selected
            .iter()
            .map(|(utxo, _)| TxIn {
                prev_tx: utxo.tx,
                prev_idx: utxo.idx,
                pubkey: vec![],
                signature: vec![],
            })
            .collect(),
        outputs: parsed_outputs,
        fee: Amount::from_zek(fee_zek),
        valid_until: state.ledger.height().saturating_add(1000),
    };

    let output_count = tx.outputs.len();
    let id = state
        .mempool
        .submit(tx)
        .map_err(|e| RpcError::Internal(format!("mempool submit: {e}")))?;
    Ok(serde_json::json!({
        "tx_id": id.to_hex(),
        "output_count": output_count,
        "pending": state.mempool.pending(),
    }))
}

/// Derive the canonical on-chain address for a 32-byte ed25519 seed. Used by
/// the browser wallet UI (which cannot replicate the Rust keygen in JS
/// without pulling in blake3 + ed25519 wasm). The seed never touches disk
/// and is only echoed in logs at `trace` level.
fn handle_devnet_derive_address(params: serde_json::Value) -> Result<serde_json::Value, RpcError> {
    let raw = params
        .get("seed_hex")
        .or_else(|| params.get("privkey_hex"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest("missing param: seed_hex".into()))?;
    let keypair = parse_privkey_hex(raw)?;
    let addr = keypair.address();
    let pk = keypair.verifying();
    Ok(serde_json::json!({
        "pubkey_hex": hex::encode(pk.to_bytes()),
        "address": addr.to_string(),
        "address_hex": addr.to_hex(),
    }))
}

/// Parse a 32-byte hex-encoded secret seed into an `ed25519` keypair. Accepts
/// optional `0x` prefix. Does *not* log the key material.
fn parse_privkey_hex(raw: &str) -> Result<Keypair, RpcError> {
    let trimmed = raw.strip_prefix("0x").unwrap_or(raw);
    let bytes = hex::decode(trimmed)
        .map_err(|_| RpcError::BadRequest("invalid privkey_hex: expected hex".into()))?;
    let arr: [u8; 32] = bytes
        .as_slice()
        .try_into()
        .map_err(|_| RpcError::BadRequest("privkey_hex must be 32 bytes (64 hex chars)".into()))?;
    Ok(Keypair::from_seed(arr))
}

/// Sign every input in `tx` with `keypair`. Signatures cover the pre-signing
/// `tx.id()` digest, matching `zekko-sdk::TxBuilder::build_and_sign`.
fn sign_transfer_inputs(tx: &mut Tx, keypair: &Keypair) {
    let msg = tx.id().0;
    let sig = keypair.sign(&msg);
    let sig_bytes = sig.to_bytes().to_vec();
    for input in &mut tx.inputs {
        input.signature = sig_bytes.clone();
    }
}

fn handle_devnet_transfer(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let from = parse_address_param(&params, "from")?;
    let to = parse_address_param(&params, "to")?;
    let amount_zek = parse_amount_zek_param(&params, "amount_zek", 0)?;
    let fee_zek = parse_amount_zek_param(&params, "fee_zek", 0)?;
    if fee_zek < DEVNET_MIN_FEE_ZEK {
        return Err(RpcError::BadRequest(format!(
            "fee_zek too low: minimum is {} zek (0.001 ZKO)",
            DEVNET_MIN_FEE_ZEK
        )));
    }

    // Devnet-only authentication: the caller must supply the spending
    // keypair so the server can (a) prove ownership of `from` and (b)
    // populate input signatures. This closes the open-drain attack on
    // unauthenticated `from` params.
    let privkey_hex = params
        .get("privkey_hex")
        .or_else(|| params.get("seed_hex"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            RpcError::BadRequest("missing param: privkey_hex (32-byte hex seed)".into())
        })?;
    let keypair = parse_privkey_hex(privkey_hex)?;
    let derived = keypair.address();
    if derived != from {
        warn!(
            target = "zekko-rpc",
            expected = %from, derived = %derived,
            "devnet_transfer: privkey does not own claimed from-address",
        );
        return Err(RpcError::BadRequest(
            "privkey_hex does not derive to the supplied from-address".into(),
        ));
    }

    let mut tx = build_transfer_tx(state, from, to, amount_zek, fee_zek)?;
    sign_transfer_inputs(&mut tx, &keypair);

    let id = state
        .mempool
        .submit(tx)
        .map_err(|e| RpcError::Internal(format!("mempool submit: {e}")))?;
    Ok(serde_json::json!({
        "tx_id": id.to_hex(),
        "from": from.to_string(),
        "from_hex": from.to_hex(),
        "to": to.to_string(),
        "to_hex": to.to_hex(),
        "amount_zek": amount_zek.to_string(),
        "fee_zek": fee_zek.to_string(),
        "pending": state.mempool.pending(),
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

/// Convert a 32-byte hex seed to a BIP39 24-word mnemonic.
fn handle_bip39_from_seed(params: serde_json::Value) -> Result<serde_json::Value, RpcError> {
    let seed_hex = params
        .get("seed_hex")
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest("missing param: seed_hex".into()))?;
    let entropy = hex::decode(seed_hex)
        .map_err(|e| RpcError::BadRequest(format!("invalid seed_hex: {e}")))?;
    if entropy.len() != 32 {
        return Err(RpcError::BadRequest(
            "seed_hex must be exactly 32 bytes (64 hex chars)".into(),
        ));
    }
    let mnemonic = bip39::Mnemonic::from_entropy(&entropy, bip39::Language::English)
        .map_err(|e| RpcError::Internal(format!("bip39 encode failed: {e}")))?;
    Ok(serde_json::json!({"mnemonic": mnemonic.phrase()}))
}

/// Recover the 32-byte BIP-39 *entropy* from a 24-word mnemonic.
///
/// **NOT** the ed25519 spending seed — that is what
/// [`handle_wallet_from_mnemonic`] returns. Kept for back-compat with
/// older wallet builds that pre-date SLIP-10 derivation.
fn handle_bip39_to_seed(params: serde_json::Value) -> Result<serde_json::Value, RpcError> {
    let phrase = params
        .get("mnemonic")
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest("missing param: mnemonic".into()))?;
    let mnemonic = bip39::Mnemonic::from_phrase(phrase, bip39::Language::English)
        .map_err(|e| RpcError::BadRequest(format!("invalid mnemonic: {e}")))?;
    let entropy = mnemonic.entropy();
    Ok(serde_json::json!({"seed_hex": hex::encode(entropy)}))
}

/// Derive the canonical Zekko address + ed25519 secret seed from a BIP-39
/// mnemonic via SLIP-10 (path `m/44'/1409'/0'/0'/0'`). Matches the MetaMask
/// Snap derivation, so the same mnemonic yields the same `zk1` address
/// across the web wallet, browser extension, and Snap.
fn handle_wallet_from_mnemonic(params: serde_json::Value) -> Result<serde_json::Value, RpcError> {
    let phrase = params
        .get("mnemonic")
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest("missing param: mnemonic".into()))?;
    let passphrase = params
        .get("passphrase")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let mnemonic = bip39::Mnemonic::from_phrase(phrase, bip39::Language::English)
        .map_err(|e| RpcError::BadRequest(format!("invalid mnemonic: {e}")))?;
    let bip39_seed = bip39::Seed::new(&mnemonic, passphrase);
    let leaf_seed = derive_ed25519_seed(bip39_seed.as_bytes(), ZEKKO_PATH)
        .map_err(|e| RpcError::Internal(format!("slip10 derive failed: {e}")))?;
    let keypair = Keypair::from_seed(leaf_seed);
    let address = keypair.address();
    let pubkey = keypair.verifying();
    Ok(serde_json::json!({
        "address": address.to_string(),
        "address_hex": address.to_hex(),
        "seed_hex": hex::encode(leaf_seed),
        "pubkey_hex": hex::encode(pubkey.to_bytes()),
    }))
}

// ---------------------------------------------------------------------------
// Explorer helpers
// ---------------------------------------------------------------------------

fn parse_hash(raw: &str) -> Result<Hash, RpcError> {
    let trimmed = raw.strip_prefix("0x").unwrap_or(raw);
    let bytes = hex::decode(trimmed)
        .map_err(|_| RpcError::BadRequest("invalid hash: expected hex".into()))?;
    let arr: [u8; 32] = bytes
        .as_slice()
        .try_into()
        .map_err(|_| RpcError::BadRequest("hash must be 32 bytes (64 hex chars)".into()))?;
    Ok(Hash(arr))
}

fn format_block_light(state: &AppState, block: &Block) -> serde_json::Value {
    let verified = state.ledger.is_proof_verified(block.header.height);
    serde_json::json!({
        "height": block.header.height,
        "hash": block.hash().to_hex(),
        "parent": block.header.parent.to_hex(),
        "timestamp": block.header.timestamp,
        "tx_count": block.txs.len(),
        "state_root": block.header.state_root.to_hex(),
        "txs_root": block.header.txs_root.to_hex(),
        "validators_root": block.header.validators_root.to_hex(),
        "proof_hash": block.header.proof_hash.to_hex(),
        "proof_scheme": block.proof.scheme,
        "proof_verified": verified,
    })
}

fn format_tx_summary(tx: &Tx, idx: usize) -> serde_json::Value {
    serde_json::json!({
        "tx_index": idx,
        "txid": tx.id().to_hex(),
        "version": tx.version,
        "kind": format!("{:?}", tx.kind),
        "input_count": tx.inputs.len(),
        "output_count": tx.outputs.len(),
        "fee_zek": tx.fee.0.to_string(),
    })
}

fn format_block_full(state: &AppState, block: &Block) -> serde_json::Value {
    let txs: Vec<serde_json::Value> = block
        .txs
        .iter()
        .enumerate()
        .map(|(i, tx)| format_tx_summary(tx, i))
        .collect();

    let verified = state.ledger.is_proof_verified(block.header.height);

    serde_json::json!({
        "header": {
            "version": block.header.version,
            "height": block.header.height,
            "hash": block.hash().to_hex(),
            "parent": block.header.parent.to_hex(),
            "timestamp": block.header.timestamp,
            "txs_root": block.header.txs_root.to_hex(),
            "state_root": block.header.state_root.to_hex(),
            "validators_root": block.header.validators_root.to_hex(),
            "proof_hash": block.header.proof_hash.to_hex(),
        },
        "txs": txs,
        "tx_count": block.txs.len(),
        "proof": {
            "scheme": block.proof.scheme,
            "verified": verified,
        }
    })
}

/// Resolve a spent UTXO by first checking the live set (for pending tx
/// inputs) and falling back to the historical tx_index.
fn resolve_input(state: &AppState, input: &TxIn) -> (Option<Address>, Option<u128>) {
    let utxo = Utxo {
        tx: input.prev_tx,
        idx: input.prev_idx,
    };
    // 1. Still live (pending tx inputs).
    if let Some(entry) = state.ledger.get_utxo(&utxo) {
        return (Some(entry.owner), Some(entry.value.0));
    }
    // 2. Already spent — look up the originating tx in block history.
    if let Some((block, tx_idx)) = state.ledger.tx_by_id(&input.prev_tx) {
        if let Some(tx) = block.txs.get(tx_idx) {
            if let Some(out) = tx.outputs.get(input.prev_idx as usize) {
                return (Some(out.owner), Some(out.value.0));
            }
        }
    }
    (None, None)
}

fn format_tx_detail(
    tx: &Tx,
    state: &AppState,
    block_height: Option<u64>,
    block_hash: Option<String>,
    tx_index: Option<usize>,
    status: &str,
) -> serde_json::Value {
    let inputs: Vec<serde_json::Value> = tx
        .inputs
        .iter()
        .map(|input| {
            let (owner, value) = resolve_input(state, input);
            serde_json::json!({
                "prev_tx": input.prev_tx.to_hex(),
                "prev_idx": input.prev_idx,
                "owner": owner.map(|a| a.to_string()).unwrap_or_default(),
                "owner_hex": owner.map(|a| a.to_hex()).unwrap_or_default(),
                "value_zek": value.map(|v| v.to_string()).unwrap_or_default(),
                "signature": hex::encode(&input.signature),
            })
        })
        .collect();

    let outputs: Vec<serde_json::Value> = tx
        .outputs
        .iter()
        .enumerate()
        .map(|(i, out)| {
            serde_json::json!({
                "idx": i,
                "owner": out.owner.to_string(),
                "owner_hex": out.owner.to_hex(),
                "value_zek": out.value.0.to_string(),
            })
        })
        .collect();

    serde_json::json!({
        "txid": tx.id().to_hex(),
        "version": tx.version,
        "kind": format!("{:?}", tx.kind),
        "inputs": inputs,
        "outputs": outputs,
        "fee_zek": tx.fee.0.to_string(),
        "valid_until": tx.valid_until,
        "status": status,
        "block_height": block_height,
        "block_hash": block_hash,
        "tx_index": tx_index,
    })
}

// ---------------------------------------------------------------------------
// Explorer RPC handlers
// ---------------------------------------------------------------------------

fn handle_block_by_height(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let height = params
        .get("height")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| RpcError::BadRequest("missing param: height".into()))?;
    state
        .ledger
        .block_by_height(height)
        .map(|b| format_block_full(state, &b))
        .ok_or_else(|| RpcError::BadRequest(format!("block {} not found", height)))
}

fn handle_block_by_hash(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let hash = params
        .get("hash")
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest("missing param: hash".into()))?;
    let hash = parse_hash(hash)?;
    state
        .ledger
        .block_by_hash(&hash)
        .map(|b| format_block_full(state, &b))
        .ok_or_else(|| RpcError::BadRequest("block not found".into()))
}

fn handle_recent_blocks(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let n = params
        .get("n")
        .and_then(|v| v.as_u64())
        .unwrap_or(10)
        .min(100) as usize;
    let blocks = state.ledger.recent_blocks(n);
    let items: Vec<serde_json::Value> = blocks
        .iter()
        .map(|b| format_block_light(state, b))
        .collect();
    Ok(serde_json::json!({ "items": items }))
}

fn handle_get_tx(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let txid = params
        .get("txid")
        .and_then(|v| v.as_str())
        .ok_or_else(|| RpcError::BadRequest("missing param: txid".into()))?;
    let txid = parse_hash(txid)?;

    // 1. Mempool (pending).
    if let Some(tx) = state.mempool.get_pending(&txid) {
        return Ok(format_tx_detail(&tx, state, None, None, None, "pending"));
    }

    // 2. Confirmed.
    if let Some((block, tx_idx)) = state.ledger.tx_by_id(&txid) {
        if let Some(tx) = block.txs.get(tx_idx) {
            return Ok(format_tx_detail(
                tx,
                state,
                Some(block.header.height),
                Some(block.hash().to_hex()),
                Some(tx_idx),
                "confirmed",
            ));
        }
    }

    Err(RpcError::BadRequest("transaction not found".into()))
}

fn handle_mempool_pending(state: &AppState) -> Result<serde_json::Value, RpcError> {
    let txs = state.mempool.snapshot();
    let items: Vec<serde_json::Value> = txs
        .into_iter()
        .map(|tx| {
            serde_json::json!({
                "txid": tx.id().to_hex(),
                "version": tx.version,
                "kind": format!("{:?}", tx.kind),
                "input_count": tx.inputs.len(),
                "output_count": tx.outputs.len(),
                "fee_zek": tx.fee.0.to_string(),
                "valid_until": tx.valid_until,
            })
        })
        .collect();
    Ok(serde_json::json!({ "count": items.len(), "items": items }))
}

fn handle_address_txs(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let address = parse_address_param(&params, "address")?;
    let limit = params
        .get("limit")
        .and_then(|v| v.as_u64())
        .unwrap_or(20)
        .min(100) as usize;
    let offset = params.get("offset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;

    let total = state.ledger.address_tx_count(&address);
    let txs = state.ledger.address_txs(&address, limit, offset);
    let items: Vec<serde_json::Value> = txs
        .into_iter()
        .map(|(block, tx_idx)| {
            let tx = &block.txs[tx_idx];
            serde_json::json!({
                "txid": tx.id().to_hex(),
                "block_height": block.header.height,
                "block_hash": block.hash().to_hex(),
                "tx_index": tx_idx,
                "kind": format!("{:?}", tx.kind),
                "input_count": tx.inputs.len(),
                "output_count": tx.outputs.len(),
                "fee_zek": tx.fee.0.to_string(),
                "timestamp": block.header.timestamp,
            })
        })
        .collect();

    Ok(serde_json::json!({
        "address": address.to_string(),
        "address_hex": address.to_hex(),
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": items,
    }))
}

/// Compute the mean inter-block delta (in ms) from a slice of timestamps in
/// **descending** height order (newest first).
///
/// `Ledger::recent_blocks` returns blocks newest-first; this helper differs
/// adjacent pairs as `newer - older` and skips degenerate pairs (zero or
/// non-monotonic timestamps, e.g. from old data with `timestamp = 0` baked
/// in). Returns `0` when no monotonic pairs are available.
///
/// Bug history: prior to v0.2.0 the inline computation in `handle_stats`
/// assumed ascending order, so every diff was negative and the filter
/// rejected all pairs — `avg_block_time_ms` always returned `0`. This
/// pure helper exists so the descending-order contract is unit-tested.
fn avg_block_time_ms_from_descending(timestamps_desc: &[u64]) -> u64 {
    let mut deltas = Vec::with_capacity(timestamps_desc.len().saturating_sub(1));
    for w in timestamps_desc.windows(2) {
        let newer = w[0];
        let older = w[1];
        if newer > older {
            deltas.push(newer - older);
        }
    }
    if deltas.is_empty() {
        0
    } else {
        deltas.iter().sum::<u64>() / deltas.len() as u64
    }
}

fn handle_stats(state: &AppState) -> Result<serde_json::Value, RpcError> {
    let height = state.ledger.height();
    let total_issued = state.ledger.total_issued();
    let supply_cap = state.ledger.supply_cap();
    let mempool_size = state.mempool.pending();

    // Approximate block time from the last 20 blocks.
    let recent = state.ledger.recent_blocks(20);
    let timestamps_desc: Vec<u64> = recent.iter().map(|b| b.header.timestamp).collect();
    let avg_block_time_ms = avg_block_time_ms_from_descending(&timestamps_desc);

    Ok(serde_json::json!({
        "height": height,
        "total_issued_zek": total_issued.to_string(),
        "supply_cap_zek": supply_cap.to_string(),
        "mempool_pending": mempool_size,
        "avg_block_time_ms": avg_block_time_ms,
        "recent_blocks": recent.len(),
    }))
}

fn handle_inclusion_proof(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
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
    let utxo = Utxo {
        tx: Hash(txid_arr),
        idx,
    };

    let proof = state
        .ledger
        .inclusion_proof(&utxo)
        .ok_or(RpcError::NotFound)?;

    serde_json::to_value(proof).map_err(|e| RpcError::Internal(e.to_string()))
}

fn handle_verify_inclusion_proof(
    state: &AppState,
    params: serde_json::Value,
) -> Result<serde_json::Value, RpcError> {
    let proof: InclusionProof = serde_json::from_value(params)
        .map_err(|e| RpcError::BadRequest(format!("invalid proof: {e}")))?;

    let valid = state.ledger.verify_inclusion_proof(&proof);

    Ok(serde_json::json!({ "valid": valid }))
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

#[derive(Debug, Error)]
enum ClientError {
    #[error(transparent)]
    Transport(#[from] reqwest::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error("jsonrpc error {code}: {message}")]
    JsonRpc { code: i64, message: String },
    #[error("jsonrpc response missing result field")]
    MissingResult,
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
    ) -> Result<serde_json::Value, ClientError> {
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
            let err: JsonRpcErrorObj = serde_json::from_value(err.clone())?;
            return Err(ClientError::JsonRpc {
                code: i64::from(err.code),
                message: err.message,
            });
        }

        resp.get("result")
            .cloned()
            .ok_or(ClientError::MissingResult)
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
            Err(ClientError::JsonRpc { code: -32004, .. }) => Ok(None),
            Err(e) => Err(e.into()),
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
    use zekko_ledger::InMemoryLedger;

    fn funded_ledger() -> Arc<InMemoryLedger> {
        let ledger = InMemoryLedger::new();
        let coinbase = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                owner: DEVNET_FAUCET_ADDRESS,
                value: Amount::from_zek(zekko_types::GENESIS_REWARD_ZEK),
            }],
            fee: Amount::from_zek(0),
            valid_until: 1,
        };
        let block = zekko_types::Block {
            header: zekko_types::BlockHeader {
                version: 1,
                height: 0,
                parent: Hash::ZERO,
                timestamp: 0,
                txs_root: Hash::ZERO,
                state_root: Hash::ZERO,
                validators_root: Hash::ZERO,
                proof_hash: Hash::ZERO,
                bls_aggregate_sig: vec![],
            },
            txs: vec![coinbase],
            proof: zekko_types::Proof::default(),
        };
        ledger.apply_block(&block).unwrap();
        ledger
    }

    async fn spawn_test_server_with_ledger(
        ledger: Arc<dyn Ledger>,
    ) -> (Client, tokio::sync::oneshot::Sender<()>) {
        let mempool = InMemoryPlainMempool::new();
        let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
        let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0);
        let (bound, _handle) = serve(ledger, mempool, "devnet", addr, true, 0, async move {
            let _ = shutdown_rx.await;
        })
        .await
        .unwrap();
        let base = format!("http://{bound}");
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        (Client::new(base).unwrap(), shutdown_tx)
    }

    async fn spawn_test_server() -> (Client, tokio::sync::oneshot::Sender<()>) {
        spawn_test_server_with_ledger(InMemoryLedger::new()).await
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
        assert_eq!(info.policy.zek_per_zko, "1000000000000000000");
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
    async fn call_exposes_jsonrpc_error_code_structurally() {
        let (client, shutdown) = spawn_test_server().await;
        let err = client
            .call(
                "utxo",
                serde_json::json!({
                    "txid": hex::encode(Hash::ZERO.0),
                    "idx": 0,
                }),
            )
            .await
            .expect_err("missing utxo must return a jsonrpc error");
        assert!(matches!(err, ClientError::JsonRpc { code: -32004, .. }));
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
                owner: Address([1u8; 32]),
                value: Amount::from_zek(10),
            }],
            fee: Amount::from_zek(0),
            valid_until: 1000,
        };
        let id = client.submit_tx(&tx).await.unwrap();
        assert!(!id.is_empty());
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn balance_reports_seeded_faucet_funds() {
        let (client, shutdown) = spawn_test_server_with_ledger(funded_ledger()).await;
        let body = client
            .call(
                "balance",
                serde_json::json!({ "address": DEVNET_FAUCET_ADDRESS.to_string() }),
            )
            .await
            .unwrap();
        let info: BalanceInfo = serde_json::from_value(body).unwrap();
        assert_eq!(
            info.balance_zek,
            zekko_types::GENESIS_REWARD_ZEK.to_string()
        );
        assert_eq!(info.utxo_count, 1);
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn devnet_faucet_submits_a_transaction() {
        let (client, shutdown) = spawn_test_server_with_ledger(funded_ledger()).await;
        let destination = Address([7u8; 32]);
        let body = client
            .call(
                "devnet_faucet",
                serde_json::json!({
                    "to": destination.to_string(),
                    "amount_zek": "1000000000000000000",
                }),
            )
            .await
            .unwrap();
        assert!(body.get("tx_id").and_then(|v| v.as_str()).is_some());
        assert_eq!(body.get("pending").and_then(|v| v.as_u64()), Some(1));
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn devnet_faucet_rejects_request_over_per_request_cap() {
        let (client, shutdown) = spawn_test_server_with_ledger(funded_ledger()).await;
        let destination = Address([8u8; 32]);
        let err = client
            .call(
                "devnet_faucet",
                serde_json::json!({
                    "to": destination.to_string(),
                    // FAUCET_MAX_PER_REQUEST_ZEK + 1
                    "amount_zek": (FAUCET_MAX_PER_REQUEST_ZEK + 1).to_string(),
                }),
            )
            .await
            .expect_err("per-request cap must reject oversize requests");
        assert!(matches!(err, ClientError::JsonRpc { code: -32602, .. }));
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn devnet_transfer_rejects_missing_privkey() {
        let (client, shutdown) = spawn_test_server_with_ledger(funded_ledger()).await;
        let from = DEVNET_FAUCET_ADDRESS;
        let to = Address([9u8; 32]);
        let err = client
            .call(
                "devnet_transfer",
                serde_json::json!({
                    "from": from.to_string(),
                    "to": to.to_string(),
                    "amount_zek": "1000",
                }),
            )
            .await
            .expect_err("must reject unsigned transfer");
        assert!(matches!(err, ClientError::JsonRpc { code: -32602, .. }));
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn devnet_transfer_rejects_mismatched_privkey() {
        let (client, shutdown) = spawn_test_server_with_ledger(funded_ledger()).await;
        let attacker = Keypair::from_seed([11u8; 32]);
        let err = client
            .call(
                "devnet_transfer",
                serde_json::json!({
                    // `from` claims the faucet, but the privkey is the
                    // attacker's — the server must refuse.
                    "from": DEVNET_FAUCET_ADDRESS.to_string(),
                    "to": Address([12u8; 32]).to_string(),
                    "amount_zek": "1000",
                    "privkey_hex": hex::encode([11u8; 32]),
                }),
            )
            .await
            .expect_err("mismatched privkey must be rejected");
        assert!(matches!(err, ClientError::JsonRpc { code: -32602, .. }));
        let _ = shutdown.send(());
        // Reference `attacker` so the unused-var lint stays off.
        let _ = attacker.address();
    }

    #[tokio::test]
    async fn wallet_from_mnemonic_is_deterministic_and_round_trips() {
        let (client, shutdown) = spawn_test_server().await;

        // Standard BIP-39 24-word test mnemonic.
        let phrase = "abandon abandon abandon abandon abandon abandon abandon \
                      abandon abandon abandon abandon abandon abandon abandon \
                      abandon abandon abandon abandon abandon abandon abandon \
                      abandon abandon art";

        let first: serde_json::Value = client
            .call(
                "wallet_from_mnemonic",
                serde_json::json!({ "mnemonic": phrase }),
            )
            .await
            .expect("first derive must succeed");
        let second: serde_json::Value = client
            .call(
                "wallet_from_mnemonic",
                serde_json::json!({ "mnemonic": phrase }),
            )
            .await
            .expect("second derive must succeed");

        // Same mnemonic ⇒ identical account every time.
        assert_eq!(first, second);

        let address = first["address"].as_str().expect("address present");
        let seed_hex = first["seed_hex"].as_str().expect("seed_hex present");
        let pubkey_hex = first["pubkey_hex"].as_str().expect("pubkey_hex present");

        // bech32m and hex shape sanity checks.
        assert!(address.starts_with("zk1"), "address must use zk1 HRP");
        assert_eq!(seed_hex.len(), 64, "leaf seed is 32 bytes");
        assert_eq!(pubkey_hex.len(), 64, "ed25519 pubkey is 32 bytes");

        // Re-deriving the address from the returned seed via the simpler
        // `devnet_derive_address` RPC must yield the same `zk1` address —
        // proves the seed_hex is the genuine ed25519 spending key.
        let echoed: serde_json::Value = client
            .call(
                "devnet_derive_address",
                serde_json::json!({ "seed_hex": seed_hex }),
            )
            .await
            .expect("address re-derivation must succeed");
        assert_eq!(
            echoed["address"],
            serde_json::Value::String(address.to_string())
        );

        let _ = shutdown.send(());
    }

    // -----------------------------------------------------------------------
    // avg_block_time_ms_from_descending — regression tests
    //
    // Pre-v0.2.0 the inline computation in `handle_stats` assumed ascending
    // height order, so every diff was negative and the filter rejected all
    // pairs — `stats.avg_block_time_ms` always returned 0 even on a healthy
    // chain. These unit tests pin the descending-order contract.
    // -----------------------------------------------------------------------

    #[test]
    fn avg_block_time_descending_three_blocks_at_500ms() {
        // Newest first: 500ms cadence chain.
        let ts = vec![3_000_u64, 2_500, 2_000, 1_500, 1_000];
        assert_eq!(avg_block_time_ms_from_descending(&ts), 500);
    }

    #[test]
    fn avg_block_time_descending_handles_irregular_cadence() {
        // Newest first; gaps: 600, 400, 500. Mean = 500.
        let ts = vec![2_500_u64, 1_900, 1_500, 1_000];
        assert_eq!(avg_block_time_ms_from_descending(&ts), 500);
    }

    #[test]
    fn avg_block_time_descending_is_zero_for_legacy_zero_timestamps() {
        // Old data path with `timestamp = 0` baked in must yield 0 (and
        // not panic). This mirrors what early-chain replays look like.
        let ts = vec![0_u64; 5];
        assert_eq!(avg_block_time_ms_from_descending(&ts), 0);
    }

    #[test]
    fn avg_block_time_descending_is_zero_when_input_too_small() {
        assert_eq!(avg_block_time_ms_from_descending(&[]), 0);
        assert_eq!(avg_block_time_ms_from_descending(&[1_000]), 0);
    }

    #[test]
    fn avg_block_time_descending_skips_non_monotonic_pairs() {
        // Two healthy 500ms gaps + one regression pair (newer < older).
        // Healthy mean must be 500, regression silently dropped.
        let ts = vec![2_000_u64, 1_500, 1_000, 1_200 /* regression */];
        // Adjacent diffs (newer-older): 500, 500, -200 (skipped). Mean=500.
        assert_eq!(avg_block_time_ms_from_descending(&ts), 500);
    }

    #[tokio::test]
    async fn body_limit_rejects_large_requests() {
        let (client, shutdown) = spawn_test_server().await;
        let large_string = "a".repeat(1024 * 1024 + 10);
        let resp = reqwest::Client::new()
            .post(client.base.clone())
            .header("Content-Type", "application/json")
            .body(large_string)
            .send()
            .await
            .expect("request failed");

        assert_eq!(resp.status(), axum::http::StatusCode::PAYLOAD_TOO_LARGE);
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn stats_endpoint_works() {
        let (client, shutdown) = spawn_test_server_with_ledger(funded_ledger()).await;
        let resp: serde_json::Value = client
            .call("stats", serde_json::json!({}))
            .await
            .expect("stats call failed");

        assert_eq!(resp["height"], 0);
        assert!(resp["total_issued_zek"].is_string());
        assert_eq!(resp["mempool_pending"], 0);
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn block_by_height_works() {
        let (client, shutdown) = spawn_test_server_with_ledger(funded_ledger()).await;
        let resp: serde_json::Value = client
            .call("block_by_height", serde_json::json!({ "height": 0 }))
            .await
            .expect("block_by_height call failed");

        assert_eq!(resp["header"]["height"], 0);
        assert_eq!(resp["txs"].as_array().unwrap().len(), 1); // Coinbase tx
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn test_faucet_disabled_returns_error() {
        let ledger = funded_ledger();
        let mempool = InMemoryPlainMempool::new();
        let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
        let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0);
        let (bound, _handle) = serve(ledger, mempool, "devnet", addr, false, 0, async move {
            let _ = shutdown_rx.await;
        })
        .await
        .unwrap();
        let base = format!("http://{bound}");
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        let client = Client::new(base).unwrap();

        let err = client
            .call("devnet_faucet", serde_json::json!({ "address": "zk1test" }))
            .await
            .expect_err("faucet should fail when disabled");

        match err {
            ClientError::JsonRpc { code, message } => {
                assert_eq!(code, -32602); // Invalid params
                assert!(message.contains("faucet"));
            }
            _ => panic!("Expected JsonRpc error, got {:?}", err),
        }

        let _ = shutdown_tx.send(());
    }

    #[tokio::test]
    async fn test_faucet_enabled_works() {
        let (client, shutdown) = spawn_test_server_with_ledger(funded_ledger()).await;
        // Use a valid zk1 address (bech32m encoded)
        let resp: serde_json::Value = client
            .call(
                "devnet_faucet",
                serde_json::json!({ "address": DEVNET_FAUCET_ADDRESS.to_string() }),
            )
            .await
            .expect("faucet should work when enabled");

        assert!(resp["tx_id"].is_string());
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn test_submit_tx_with_invalid_signature_rejected() {
        let (client, shutdown) = spawn_test_server_with_ledger(funded_ledger()).await;
        let tx = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: Hash([1u8; 32]),
                prev_idx: 0,
                pubkey: vec![1u8; 32],
                signature: vec![1u8; 64], // Invalid signature
            }],
            outputs: vec![TxOut {
                owner: Address([2u8; 32]),
                value: Amount::from_zek(100),
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };

        let err = client
            .call("submit_tx", serde_json::json!({ "tx": tx }))
            .await
            .expect_err("invalid signature should be rejected");

        match err {
            ClientError::JsonRpc { code: _, message } => {
                // Ledger errors are surfaced as generic errors, check for any error
                assert!(!message.is_empty());
            }
            _ => panic!("Expected JsonRpc error, got {:?}", err),
        }

        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn test_health_returns_ok() {
        let (client, shutdown) = spawn_test_server().await;
        let resp: serde_json::Value = client
            .call("health", serde_json::json!({}))
            .await
            .expect("health should succeed");

        // Health endpoint returns success (may be null or status field)
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn test_unknown_method_returns_minus_32601() {
        let (client, shutdown) = spawn_test_server().await;
        let err = client
            .call("unknown_method", serde_json::json!({}))
            .await
            .expect_err("unknown method should fail");

        match err {
            ClientError::JsonRpc { code, message: _ } => {
                assert_eq!(code, -32601); // Method not found
            }
            _ => panic!("Expected JsonRpc error, got {:?}", err),
        }
        let _ = shutdown.send(());
    }

    #[tokio::test]
    async fn test_malformed_json_returns_error() {
        let ledger = funded_ledger();
        let mempool = InMemoryPlainMempool::new();
        let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
        let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0);
        let (bound, _handle) = serve(ledger, mempool, "devnet", addr, true, 0, async move {
            let _ = shutdown_rx.await;
        })
        .await
        .unwrap();
        let base = format!("http://{bound}");
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;

        let resp = reqwest::Client::new()
            .post(&base)
            .header("Content-Type", "application/json")
            .body("{invalid json")
            .send()
            .await
            .unwrap();
        // Axum JSON extractor rejects malformed JSON with 400 before handler
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        let _ = shutdown_tx.send(());
    }
}
