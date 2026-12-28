// SPDX-License-Identifier: MIT OR Apache-2.0
//! HTTP REST, JSON-RPC 2.0, Prometheus telemetry, and WebSocket server for `zekko-testnet-node`.
//!
//! Enforces a 256 KiB request body limit, explicit CORS origin allowlisting via
//! `ZEKKO_CORS_ORIGINS`, proxy-hop-aware client IP extraction via
//! `ZEKKO_TRUST_PROXY_HOPS`, per-address cooldown + per-IP hourly faucet quotas,
//! and zero transmission or acceptance of private keys.

use crate::amm::{
    self, PoolView, PoolsResponse, SubmitSwapResponse, SwapQuoteQuery, SwapQuoteResponse,
};
use crate::faucet::{
    FaucetDripResponse, FaucetError, FaucetRequest, FaucetService, RateLimitScope,
};
use crate::genesis::GenesisResponse;
use crate::state::{
    BlockDetail, BlocksPage, ChainInfo, NodeError, NodeState, SyncBlocksResponse, TxsPage, WsEvent,
};
use crate::tx::TxRecord;
use axum::async_trait;
use axum::body::Bytes;
use axum::extract::ws::{Message, WebSocket};
use axum::extract::{
    ConnectInfo, DefaultBodyLimit, FromRequestParts, Path, Query, State, WebSocketUpgrade,
};
use axum::http::request::Parts;
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::convert::Infallible;
use std::fmt::Write as _;
use std::net::SocketAddr;
use std::sync::Arc;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;
use zekko_types::HybridEnvelope;

/// Maximum allowed HTTP request body size (`256 KiB`).
pub const MAX_HTTP_BODY_BYTES: usize = 256 * 1024;

/// Environment variable specifying how many trusted reverse proxies sit in front of the node.
///
/// The client IP is extracted as the entry `ZEKKO_TRUST_PROXY_HOPS` positions from the **right**
/// of `X-Forwarded-For` (rightmost = appended by the nearest trusted proxy). Setting `0`
/// disables `X-Forwarded-For` parsing and uses only the TCP peer IP (`ConnectInfo`).
pub const ENV_TRUST_PROXY_HOPS: &str = "ZEKKO_TRUST_PROXY_HOPS";

/// Default number of trusted reverse proxy hops (`1`, e.g. Railway / Fly edge).
pub const DEFAULT_TRUST_PROXY_HOPS: u8 = 1;

/// Default CORS allowlist when `ZEKKO_CORS_ORIGINS` is unset.
const DEFAULT_CORS_ORIGINS: &str = "http://localhost:3000,http://127.0.0.1:3000";

/// Shared router state combining the persistent ledger, rate-limited faucet, and proxy config.
#[derive(Clone)]
struct AppState {
    node: NodeState,
    faucet: Arc<FaucetService>,
    trust_proxy_hops: u8,
}

fn parse_trust_proxy_hops_env() -> u8 {
    std::env::var(ENV_TRUST_PROXY_HOPS)
        .ok()
        .and_then(|v| v.trim().parse::<u8>().ok())
        .unwrap_or(DEFAULT_TRUST_PROXY_HOPS)
}

/// Build the Axum [`Router`] wired to `state` with security layers applied.
pub fn build_router(state: NodeState) -> Router {
    let cors_origins = std::env::var("ZEKKO_CORS_ORIGINS")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_CORS_ORIGINS.to_owned());

    build_router_with_cors(state, &cors_origins)
}

/// Build the Axum [`Router`] with an explicit comma-separated CORS origin string.
pub fn build_router_with_cors(state: NodeState, cors_origins: &str) -> Router {
    let faucet = match state.sealer_signer() {
        Some(signer) => FaucetService::from_env_with_signer(signer),
        None => FaucetService::from_env(),
    };
    build_router_inner(state, cors_origins, faucet, parse_trust_proxy_hops_env())
}

/// Build the Axum [`Router`] with explicit CORS origins and a custom faucet cooldown (for tests).
pub fn build_router_with_faucet_cooldown(
    state: NodeState,
    cors_origins: &str,
    faucet_cooldown_secs: u64,
) -> Router {
    let faucet = match state.sealer_signer() {
        Some(signer) => FaucetService::with_limits_and_signer(
            faucet_cooldown_secs,
            crate::faucet::DEFAULT_FAUCET_IP_MAX_PER_HOUR,
            signer,
        ),
        None => FaucetService::new(faucet_cooldown_secs),
    };
    build_router_inner(state, cors_origins, faucet, DEFAULT_TRUST_PROXY_HOPS)
}

/// Build the Axum [`Router`] with explicit CORS origins, faucet limits, and trusted proxy hops.
pub fn build_router_with_limits(
    state: NodeState,
    cors_origins: &str,
    faucet_cooldown_secs: u64,
    faucet_ip_max_per_hour: usize,
    trust_proxy_hops: u8,
) -> Router {
    let faucet = match state.sealer_signer() {
        Some(signer) => FaucetService::with_limits_and_signer(
            faucet_cooldown_secs,
            faucet_ip_max_per_hour,
            signer,
        ),
        None => FaucetService::with_limits(faucet_cooldown_secs, faucet_ip_max_per_hour),
    };
    build_router_inner(state, cors_origins, faucet, trust_proxy_hops)
}

fn build_router_inner(
    state: NodeState,
    cors_origins: &str,
    faucet: FaucetService,
    trust_proxy_hops: u8,
) -> Router {
    let cors = build_cors_layer(cors_origins);
    let app_state = AppState {
        node: state,
        faucet: Arc::new(faucet),
        trust_proxy_hops,
    };

    Router::new()
        .route("/health", get(handle_health))
        .route("/metrics", get(handle_metrics))
        .route("/v1/metrics", get(handle_metrics_json))
        .route("/v1/info", get(handle_info))
        .route("/v1/genesis", get(handle_genesis))
        .route("/v1/sync/blocks", get(handle_sync_blocks))
        .route("/v1/blocks", get(handle_blocks))
        .route("/v1/blocks/:height", get(handle_block_by_height))
        .route("/v1/txs", get(handle_txs))
        .route("/v1/tx/:txid", get(handle_tx_by_id))
        .route("/v1/address/:addr", get(handle_address))
        .route("/v1/tx/submit", post(handle_tx_submit))
        .route("/v1/faucet", post(handle_faucet))
        .route("/v1/pools", get(handle_pools))
        .route("/v1/swap/quote", get(handle_swap_quote))
        .route("/v1/swap/submit", post(handle_swap_submit))
        .route("/rpc", post(handle_json_rpc))
        .route("/ws", get(handle_ws))
        .layer(DefaultBodyLimit::max(MAX_HTTP_BODY_BYTES))
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(app_state)
}

fn build_cors_layer(raw_origins: &str) -> CorsLayer {
    let trimmed = raw_origins.trim();
    let allow_origin = if trimmed == "*" {
        AllowOrigin::any()
    } else {
        let parsed: Vec<HeaderValue> = trimmed
            .split(',')
            .filter_map(|origin| {
                let s = origin.trim();
                if s.is_empty() {
                    None
                } else {
                    HeaderValue::from_str(s).ok()
                }
            })
            .collect();
        AllowOrigin::list(parsed)
    };

    CorsLayer::new()
        .allow_origin(allow_origin)
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION])
}

// ---------------------------------------------------------------------------
// Proxy-Hop-Aware Client IP Extraction (never trusts leftmost XFF or X-Real-IP)
// ---------------------------------------------------------------------------

struct ClientIp(String);

fn extract_trusted_client_ip(
    headers: &HeaderMap,
    peer_addr: Option<SocketAddr>,
    trust_proxy_hops: u8,
) -> String {
    if trust_proxy_hops > 0 {
        let entries: Vec<&str> = headers
            .get_all("x-forwarded-for")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|s| s.split(','))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        let hops = usize::from(trust_proxy_hops);
        if entries.len() >= hops {
            if let Some(ip) = entries.get(entries.len() - hops) {
                return (*ip).to_owned();
            }
        }
    }
    if let Some(addr) = peer_addr {
        return addr.ip().to_string();
    }
    "local".to_owned()
}

#[async_trait]
impl FromRequestParts<AppState> for ClientIp {
    type Rejection = Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let peer_addr = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|ci| ci.0);
        Ok(Self(extract_trusted_client_ip(
            &parts.headers,
            peer_addr,
            state.trust_proxy_hops,
        )))
    }
}

// ---------------------------------------------------------------------------
// DTOs & Error Mapping
// ---------------------------------------------------------------------------

/// Health response returned by `GET /health`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct HealthResponse {
    /// Service status (`"ok"`).
    pub status: String,
    /// Chain identifier (`"zekko-testnet-2"`).
    pub chain_id: String,
    /// Current tip block height.
    pub height: u64,
    /// Node uptime in seconds.
    pub uptime_secs: u64,
    /// Crate semantic version.
    pub version: String,
}

/// JSON telemetry payload returned by `GET /v1/metrics` and `GET /metrics?format=json`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct NodeMetrics {
    /// Chain identifier (`"zekko-testnet-2"`).
    pub chain_id: String,
    /// Current tip block height.
    pub height: u64,
    /// Node uptime in seconds.
    pub uptime_seconds: u64,
    /// Number of pending transactions in the mempool.
    pub mempool_depth: usize,
    /// Total confirmed transactions.
    pub total_txs: u64,
    /// Total confirmed PQ-verified transactions.
    pub pq_verified_txs: u64,
    /// Rolling average interval in milliseconds across all sealed blocks, including
    /// idle heartbeat blocks emitted every `ZEKKO_HEARTBEAT_SECS` (default `30s`).
    /// Non-empty mempools still seal within `2s`.
    pub avg_block_time_ms: u64,
    /// Cumulative ZKO issued in `zek` (decimal string).
    pub total_issued_zek: String,
    /// Maximum 21T ZKO supply cap in `zek` (decimal string).
    pub max_supply_zek: String,
    /// Remaining `ZKO` in the Faucet Treasury (in `zek`, decimal string).
    pub faucet_treasury_zko: String,
    /// Active AMM pools and reserves.
    pub pools: Vec<PoolView>,
}

/// Query parameters for `GET /metrics`.
#[derive(Clone, Debug, Deserialize)]
pub struct MetricsQuery {
    /// Optional output format override (`"json"` for JSON, Prometheus text otherwise).
    pub format: Option<String>,
}

/// Query parameters for `GET /v1/sync/blocks`.
#[derive(Clone, Debug, Deserialize)]
pub struct SyncBlocksQuery {
    /// Starting block height (inclusive, default `0`).
    pub from: Option<u64>,
    /// Maximum number of full blocks to return (`1..=100`, default `50`).
    pub limit: Option<usize>,
}

/// Query parameters for `GET /v1/blocks`.
#[derive(Clone, Debug, Deserialize)]
pub struct BlocksQuery {
    /// Maximum number of blocks to return (`1..=100`, default `20`).
    pub limit: Option<usize>,
    /// Starting block height cursor (descending).
    pub cursor: Option<u64>,
}

/// Query parameters for `GET /v1/txs`.
#[derive(Clone, Debug, Deserialize)]
pub struct TxsQuery {
    /// Maximum number of transactions to return (`1..=100`, default `20`).
    pub limit: Option<usize>,
}

/// Request payload accepted by `POST /v1/tx/submit` and `POST /v1/swap/submit`.
#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum SubmitEnvelopeRequest {
    /// Standard wrapped format: `{ "envelope": HybridEnvelope }`.
    Wrapped {
        /// Signed post-quantum hybrid envelope.
        envelope: HybridEnvelope,
    },
    /// Direct `HybridEnvelope` JSON object.
    Direct(HybridEnvelope),
}

impl SubmitEnvelopeRequest {
    fn into_envelope(self) -> HybridEnvelope {
        match self {
            Self::Wrapped { envelope } => envelope,
            Self::Direct(env) => env,
        }
    }
}

/// Response returned on accepted transaction submission.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SubmitTxResponse {
    /// Deterministic transaction identifier (64-char hex).
    pub tx_id: String,
    /// Initial admission status (`"pending"`).
    pub status: String,
}

#[derive(Serialize)]
struct ApiErrorBody {
    error: String,
}

#[derive(Serialize)]
struct FaucetRateLimitBody {
    error: String,
    retry_after_secs: u64,
    scope: &'static str,
}

struct ApiError(NodeError);

impl From<NodeError> for ApiError {
    fn from(err: NodeError) -> Self {
        Self(err)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        if let NodeError::ReadOnlyFollower(leader_url) = self.0 {
            return (
                StatusCode::CONFLICT,
                Json(json!({
                    "error": format!("node is a read-only follower; submit writes to the leader at {leader_url}"),
                    "leader_url": leader_url,
                })),
            )
                .into_response();
        }
        let status = match &self.0 {
            NodeError::NotFound(_) => StatusCode::NOT_FOUND,
            NodeError::Storage(_) => StatusCode::INTERNAL_SERVER_ERROR,
            NodeError::ReadOnlyFollower(_) => StatusCode::CONFLICT,
            NodeError::VerificationFailed(_)
            | NodeError::Validation(_)
            | NodeError::InvalidNonce { .. }
            | NodeError::InsufficientBalance { .. }
            | NodeError::DuplicateTx(_)
            | NodeError::BadRequest(_)
            | NodeError::SwapFailed(_) => StatusCode::BAD_REQUEST,
        };
        (
            status,
            Json(ApiErrorBody {
                error: self.0.to_string(),
            }),
        )
            .into_response()
    }
}

struct FaucetApiError(FaucetError);

impl From<FaucetError> for FaucetApiError {
    fn from(err: FaucetError) -> Self {
        Self(err)
    }
}

impl IntoResponse for FaucetApiError {
    fn into_response(self) -> Response {
        match self.0 {
            FaucetError::RateLimited {
                retry_after_secs,
                scope,
            } => {
                let error = match scope {
                    RateLimitScope::Address => {
                        format!("faucet address cooldown active; retry in {retry_after_secs}s")
                    }
                    RateLimitScope::Ip => {
                        format!("faucet IP hourly quota exceeded; retry in {retry_after_secs}s")
                    }
                };
                let body = FaucetRateLimitBody {
                    error,
                    retry_after_secs,
                    scope: scope.as_str(),
                };
                let mut resp = (StatusCode::TOO_MANY_REQUESTS, Json(body)).into_response();
                if let Ok(val) = HeaderValue::from_str(&retry_after_secs.to_string()) {
                    resp.headers_mut().insert(header::RETRY_AFTER, val);
                }
                resp
            }
            FaucetError::InvalidAddress { .. } => (
                StatusCode::BAD_REQUEST,
                Json(ApiErrorBody {
                    error: self.0.to_string(),
                }),
            )
                .into_response(),
            FaucetError::Signing(_) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ApiErrorBody {
                    error: self.0.to_string(),
                }),
            )
                .into_response(),
            FaucetError::Node(node_err) => ApiError(node_err).into_response(),
        }
    }
}

// ---------------------------------------------------------------------------
// REST Handlers
// ---------------------------------------------------------------------------

async fn handle_health(State(app): State<AppState>) -> Result<Json<HealthResponse>, ApiError> {
    let height = app.node.height()?;
    Ok(Json(HealthResponse {
        status: "ok".to_owned(),
        chain_id: app.node.chain_id().to_owned(),
        height,
        uptime_secs: app.node.uptime_secs(),
        version: env!("CARGO_PKG_VERSION").to_owned(),
    }))
}

async fn handle_genesis(State(app): State<AppState>) -> Result<Json<GenesisResponse>, ApiError> {
    Ok(Json(app.node.genesis()?))
}

async fn handle_sync_blocks(
    State(app): State<AppState>,
    Query(query): Query<SyncBlocksQuery>,
) -> Result<Json<SyncBlocksResponse>, ApiError> {
    let from = query.from.unwrap_or(0);
    let limit = query.limit.unwrap_or(50);
    Ok(Json(app.node.sync_blocks(from, limit)?))
}

async fn handle_metrics(
    State(app): State<AppState>,
    Query(query): Query<MetricsQuery>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let metrics = collect_metrics(&app.node)?;
    let wants_json = query
        .format
        .as_deref()
        .is_some_and(|f| f.eq_ignore_ascii_case("json"))
        || headers
            .get(header::ACCEPT)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|accept| accept.contains("application/json"));

    if wants_json {
        return Ok(Json(metrics).into_response());
    }

    let body = render_prometheus_metrics(&metrics);
    let mut resp = (StatusCode::OK, body).into_response();
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; version=0.0.4; charset=utf-8"),
    );
    Ok(resp)
}

async fn handle_metrics_json(State(app): State<AppState>) -> Result<Json<NodeMetrics>, ApiError> {
    Ok(Json(collect_metrics(&app.node)?))
}

async fn handle_info(State(app): State<AppState>) -> Result<Json<ChainInfo>, ApiError> {
    Ok(Json(app.node.chain_info()?))
}

async fn handle_blocks(
    State(app): State<AppState>,
    Query(query): Query<BlocksQuery>,
) -> Result<Json<BlocksPage>, ApiError> {
    let limit = query.limit.unwrap_or(20);
    Ok(Json(app.node.latest_blocks(limit, query.cursor)?))
}

async fn handle_block_by_height(
    State(app): State<AppState>,
    Path(height): Path<u64>,
) -> Result<Json<BlockDetail>, ApiError> {
    Ok(Json(app.node.block_by_height(height)?))
}

async fn handle_txs(
    State(app): State<AppState>,
    Query(query): Query<TxsQuery>,
) -> Result<Json<TxsPage>, ApiError> {
    let limit = query.limit.unwrap_or(20);
    Ok(Json(app.node.latest_txs(limit)?))
}

async fn handle_tx_by_id(
    State(app): State<AppState>,
    Path(txid): Path<String>,
) -> Result<Json<TxRecord>, ApiError> {
    Ok(Json(app.node.get_tx(&txid)?))
}

async fn handle_address(
    State(app): State<AppState>,
    Path(addr): Path<String>,
) -> Result<Json<crate::state::AddressSummary>, ApiError> {
    Ok(Json(app.node.address_summary(&addr)?))
}

async fn handle_tx_submit(
    State(app): State<AppState>,
    body: Bytes,
) -> Result<Json<SubmitTxResponse>, ApiError> {
    if let Some(leader_url) = app.node.follow_url() {
        return Err(ApiError(NodeError::ReadOnlyFollower(leader_url.to_owned())));
    }
    let req: SubmitEnvelopeRequest = serde_json::from_slice(&body)
        .map_err(|e| NodeError::BadRequest(format!("invalid JSON body: {e}")))?;
    let envelope = req.into_envelope();
    let node = app.node.clone();
    let rec = tokio::task::spawn_blocking(move || node.submit_hybrid_tx(envelope))
        .await
        .map_err(|e| NodeError::Storage(format!("verify task join error: {e}")))??;

    Ok(Json(SubmitTxResponse {
        tx_id: rec.tx_id,
        status: rec.status,
    }))
}

async fn handle_faucet(
    State(app): State<AppState>,
    ClientIp(client_ip): ClientIp,
    body: Bytes,
) -> Result<Json<FaucetDripResponse>, FaucetApiError> {
    if let Some(leader_url) = app.node.follow_url() {
        return Err(FaucetApiError(FaucetError::Node(
            NodeError::ReadOnlyFollower(leader_url.to_owned()),
        )));
    }
    let req: FaucetRequest = serde_json::from_slice(&body)
        .map_err(|e| FaucetError::Node(NodeError::BadRequest(format!("invalid JSON body: {e}"))))?;
    let node = app.node.clone();
    let faucet = Arc::clone(&app.faucet);
    let address = req.address;
    let res = tokio::task::spawn_blocking(move || faucet.drip(&node, &address, &client_ip))
        .await
        .map_err(|e| FaucetError::Signing(format!("faucet task join error: {e}")))??;

    Ok(Json(res))
}

async fn handle_pools(State(app): State<AppState>) -> Result<Json<PoolsResponse>, ApiError> {
    Ok(Json(amm::list_pool_views(&app.node)?))
}

async fn handle_swap_quote(
    State(app): State<AppState>,
    Query(query): Query<SwapQuoteQuery>,
) -> Result<Json<SwapQuoteResponse>, ApiError> {
    Ok(Json(amm::quote_swap(
        &app.node,
        &query.pool,
        &query.token_in,
        &query.amount_in,
    )?))
}

async fn handle_swap_submit(
    State(app): State<AppState>,
    body: Bytes,
) -> Result<Json<SubmitSwapResponse>, ApiError> {
    if let Some(leader_url) = app.node.follow_url() {
        return Err(ApiError(NodeError::ReadOnlyFollower(leader_url.to_owned())));
    }
    let req: SubmitEnvelopeRequest = serde_json::from_slice(&body)
        .map_err(|e| NodeError::BadRequest(format!("invalid JSON body: {e}")))?;
    let envelope = req.into_envelope();
    let node = app.node.clone();
    let res = tokio::task::spawn_blocking(move || amm::verify_and_submit_swap(&node, envelope))
        .await
        .map_err(|e| NodeError::Storage(format!("swap verify task join error: {e}")))??;

    Ok(Json(res))
}

fn collect_metrics(node: &NodeState) -> Result<NodeMetrics, NodeError> {
    let info = node.chain_info()?;
    let pools = amm::list_pool_views(node)?.pools;
    Ok(NodeMetrics {
        chain_id: info.chain_id,
        height: info.height,
        uptime_seconds: node.uptime_secs(),
        mempool_depth: info.mempool_depth,
        total_txs: info.total_txs,
        pq_verified_txs: info.pq_verified_txs,
        avg_block_time_ms: info.avg_block_time_ms,
        total_issued_zek: info.total_issued_zek,
        max_supply_zek: info.max_supply_zek,
        faucet_treasury_zko: info.faucet_treasury_zek,
        pools,
    })
}

fn render_prometheus_metrics(m: &NodeMetrics) -> String {
    let mut out = String::with_capacity(1024);
    let _ = writeln!(
        out,
        "# HELP zekko_chain_height Current tip block height of zekko-testnet-2.\n\
         # TYPE zekko_chain_height gauge\n\
         zekko_chain_height {}\n\
         # HELP zekko_uptime_seconds Node uptime in seconds.\n\
         # TYPE zekko_uptime_seconds counter\n\
         zekko_uptime_seconds {}\n\
         # HELP zekko_mempool_depth Number of pending transactions in the mempool.\n\
         # TYPE zekko_mempool_depth gauge\n\
         zekko_mempool_depth {}\n\
         # HELP zekko_total_txs Total confirmed transactions.\n\
         # TYPE zekko_total_txs counter\n\
         zekko_total_txs {}\n\
         # HELP zekko_pq_verified_txs Total confirmed post-quantum-verified transactions.\n\
         # TYPE zekko_pq_verified_txs counter\n\
         zekko_pq_verified_txs {}\n\
         # HELP zekko_faucet_treasury_zko Remaining faucet treasury ZKO balance in zek.\n\
         # TYPE zekko_faucet_treasury_zko gauge\n\
         zekko_faucet_treasury_zko {}\n\
         # HELP zekko_pool_reserve Current AMM pool reserve in asset base units.\n\
         # TYPE zekko_pool_reserve gauge",
        m.height,
        m.uptime_seconds,
        m.mempool_depth,
        m.total_txs,
        m.pq_verified_txs,
        m.faucet_treasury_zko
    );

    for p in &m.pools {
        let pool_id = escape_prom_label(&p.pool.pool_id);
        let token_a = escape_prom_label(&p.pool.token_a);
        let token_b = escape_prom_label(&p.pool.token_b);
        let _ = writeln!(
            out,
            "zekko_pool_reserve{{pool=\"{pool_id}\",asset=\"{token_a}\"}} {}",
            p.pool.reserve_a
        );
        let _ = writeln!(
            out,
            "zekko_pool_reserve{{pool=\"{pool_id}\",asset=\"{token_b}\"}} {}",
            p.pool.reserve_b
        );
    }

    out
}

fn escape_prom_label(raw: &str) -> String {
    raw.replace('\\', "\\\\").replace('"', "\\\"")
}

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 Dispatcher
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
    jsonrpc: String,
    #[serde(default)]
    id: Value,
    method: String,
    #[serde(default)]
    params: Value,
}

#[derive(Debug, Serialize)]
struct JsonRpcResponse {
    jsonrpc: &'static str,
    id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<JsonRpcError>,
}

#[derive(Debug, Serialize)]
struct JsonRpcError {
    code: i32,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
}

struct RpcFailure {
    code: i32,
    message: String,
    data: Option<Value>,
}

impl RpcFailure {
    fn new(code: i32, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            data: None,
        }
    }

    fn with_data(code: i32, message: impl Into<String>, data: Value) -> Self {
        Self {
            code,
            message: message.into(),
            data: Some(data),
        }
    }
}

impl From<(i32, String)> for RpcFailure {
    fn from((code, message): (i32, String)) -> Self {
        Self::new(code, message)
    }
}

impl JsonRpcResponse {
    fn ok(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: Some(result),
            error: None,
        }
    }

    fn err(id: Value, failure: RpcFailure) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: None,
            error: Some(JsonRpcError {
                code: failure.code,
                message: failure.message,
                data: failure.data,
            }),
        }
    }
}

/// EVM-compatible numeric chain ID for `wallet_addEthereumChain` (`0x7a6b01` = `"zk\x01"` = `8_022_785`).
pub const EVM_CHAIN_ID_DEC: u64 = 8_022_785;

/// Hexadecimal EVM chain ID returned by `eth_chainId`.
pub const EVM_CHAIN_ID_HEX: &str = "0x7a6b01";

/// Maximum JSON-RPC requests permitted in a single batch array.
const MAX_JSON_RPC_BATCH: usize = 16;

async fn handle_json_rpc(
    State(app): State<AppState>,
    ClientIp(client_ip): ClientIp,
    body: axum::body::Bytes,
) -> (StatusCode, Json<Value>) {
    let parsed: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return (
                StatusCode::OK,
                Json(
                    serde_json::to_value(JsonRpcResponse::err(
                        Value::Null,
                        RpcFailure::new(-32700, format!("parse error: {e}")),
                    ))
                    .unwrap_or(Value::Null),
                ),
            );
        }
    };

    if let Value::Array(items) = parsed {
        if items.is_empty() || items.len() > MAX_JSON_RPC_BATCH {
            return (
                StatusCode::OK,
                Json(
                    serde_json::to_value(JsonRpcResponse::err(
                        Value::Null,
                        RpcFailure::new(
                            -32600,
                            format!("invalid batch size: expected 1..={MAX_JSON_RPC_BATCH}"),
                        ),
                    ))
                    .unwrap_or(Value::Null),
                ),
            );
        }
        let mut results = Vec::with_capacity(items.len());
        for item in items {
            let resp = process_single_rpc_value(app.clone(), item, client_ip.clone()).await;
            results.push(serde_json::to_value(resp).unwrap_or(Value::Null));
        }
        return (StatusCode::OK, Json(Value::Array(results)));
    }

    let resp = process_single_rpc_value(app, parsed, client_ip).await;
    (
        StatusCode::OK,
        Json(serde_json::to_value(resp).unwrap_or(Value::Null)),
    )
}

async fn process_single_rpc_value(app: AppState, raw: Value, client_ip: String) -> JsonRpcResponse {
    let req: JsonRpcRequest = match serde_json::from_value(raw) {
        Ok(r) => r,
        Err(e) => {
            return JsonRpcResponse::err(
                Value::Null,
                RpcFailure::new(-32600, format!("invalid request: {e}")),
            );
        }
    };

    if req.jsonrpc != "2.0" {
        return JsonRpcResponse::err(
            req.id,
            RpcFailure::new(-32600, "invalid jsonrpc version: expected \"2.0\""),
        );
    }

    let id = req.id.clone();
    match dispatch_rpc(app, req, client_ip).await {
        Ok(result) => JsonRpcResponse::ok(id, result),
        Err(failure) => JsonRpcResponse::err(id, failure),
    }
}

async fn dispatch_rpc(
    app: AppState,
    req: JsonRpcRequest,
    client_ip: String,
) -> Result<Value, RpcFailure> {
    match req.method.as_str() {
        "zekko_chainInfo" => {
            let info = app.node.chain_info().map_err(node_err_to_rpc)?;
            to_json_val(info)
        }
        "zekko_getLatestBlocks" => {
            let (limit, cursor) = parse_blocks_params(&req.params)?;
            let page = app
                .node
                .latest_blocks(limit, cursor)
                .map_err(node_err_to_rpc)?;
            to_json_val(page)
        }
        "zekko_getBlockByHeight" => {
            let height = extract_u64_param(&req.params, "height")?;
            let block = app.node.block_by_height(height).map_err(node_err_to_rpc)?;
            to_json_val(block)
        }
        "zekko_getTx" => {
            let tx_id = extract_str_param(&req.params, &["tx_id", "txid"])?;
            let tx = app.node.get_tx(&tx_id).map_err(node_err_to_rpc)?;
            to_json_val(tx)
        }
        "zekko_getLatestTxs" => {
            let limit = extract_optional_usize_param(&req.params, "limit")?.unwrap_or(20);
            let page = app.node.latest_txs(limit).map_err(node_err_to_rpc)?;
            to_json_val(page)
        }
        "zekko_getAddressSummary" => {
            let addr = extract_str_param(&req.params, &["address", "addr"])?;
            let summary = app.node.address_summary(&addr).map_err(node_err_to_rpc)?;
            to_json_val(summary)
        }
        "zekko_sendRawHybridTx" => {
            let envelope = extract_envelope_param(&req.params)?;
            let node = app.node.clone();
            let rec = tokio::task::spawn_blocking(move || node.submit_hybrid_tx(envelope))
                .await
                .map_err(|e| RpcFailure::new(-32603, format!("verify task join error: {e}")))?
                .map_err(node_err_to_rpc)?;
            Ok(json!({
                "tx_id": rec.tx_id,
                "status": rec.status,
            }))
        }
        "zekko_requestFaucet" => {
            let address = extract_str_param(&req.params, &["address", "addr"])?;
            let node = app.node.clone();
            let faucet = Arc::clone(&app.faucet);
            let drip =
                tokio::task::spawn_blocking(move || faucet.drip(&node, &address, &client_ip))
                    .await
                    .map_err(|e| RpcFailure::new(-32603, format!("faucet task join error: {e}")))?
                    .map_err(faucet_err_to_rpc)?;
            to_json_val(drip)
        }
        "zekko_getPools" => {
            let pools = amm::list_pool_views(&app.node).map_err(node_err_to_rpc)?;
            to_json_val(pools)
        }
        "zekko_sendRawSwapTx" => {
            let envelope = extract_envelope_param(&req.params)?;
            let node = app.node.clone();
            let res =
                tokio::task::spawn_blocking(move || amm::verify_and_submit_swap(&node, envelope))
                    .await
                    .map_err(|e| {
                        RpcFailure::new(-32603, format!("swap verify task join error: {e}"))
                    })?
                    .map_err(node_err_to_rpc)?;
            to_json_val(res)
        }
        // Read-only EVM RPC compatibility shim so MetaMask / Rabby / Phantom EVM
        // `wallet_addEthereumChain` handshakes succeed cleanly while disclosing
        // that PQ ML-DSA transaction signing uses native `zekko_*` RPC methods.
        "eth_chainId" => Ok(Value::String(EVM_CHAIN_ID_HEX.to_owned())),
        "net_version" => Ok(Value::String(EVM_CHAIN_ID_DEC.to_string())),
        "web3_clientVersion" => Ok(Value::String(format!(
            "zekko-testnet-node/{}",
            env!("CARGO_PKG_VERSION")
        ))),
        "eth_syncing" => Ok(Value::Bool(false)),
        "eth_blockNumber" => {
            let height = app.node.height().map_err(node_err_to_rpc)?;
            Ok(Value::String(format!("0x{height:x}")))
        }
        "eth_gasPrice" | "eth_maxPriorityFeePerGas" => {
            Ok(Value::String(format!("0x{:x}", crate::tx::MIN_TX_FEE_ZEK)))
        }
        "eth_getBalance" | "eth_getTransactionCount" => Ok(Value::String("0x0".to_owned())),
        "eth_getCode" => Ok(Value::String("0x".to_owned())),
        "eth_getBlockByNumber" => {
            let height = app.node.height().map_err(node_err_to_rpc)?;
            let detail = app.node.block_by_height(height).map_err(node_err_to_rpc)?;
            Ok(json!({
                "number": format!("0x{:x}", detail.summary.height),
                "hash": format!("0x{}", detail.summary.hash),
                "parentHash": format!("0x{}", detail.summary.prev_hash),
                "timestamp": format!("0x{:x}", detail.summary.timestamp_unix),
                "gasLimit": "0x1c9c380",
                "gasUsed": "0x0",
                "baseFeePerGas": format!("0x{:x}", crate::tx::MIN_TX_FEE_ZEK),
                "transactions": [],
            }))
        }
        "eth_sendRawTransaction" => Err(RpcFailure::new(
            -32000,
            "Zekko testnet requires NIST FIPS 204 ML-DSA hybrid signatures; submit via zekko_sendRawHybridTx using Zekko Wallet (browser), Zekko Chrome Extension, zekko-wallet CLI, or @zekko/snap (MetaMask Flask)",
        )),
        "eth_call" => Err(RpcFailure::new(
            -32000,
            "Zekko testnet is a native post-quantum UTXO/account ledger (no EVM bytecode VM); use zekko_* JSON-RPC or /v1/* REST endpoints",
        )),
        other => Err(RpcFailure::new(
            -32601,
            format!("method not found: {other}"),
        )),
    }
}

fn to_json_val<T: Serialize>(val: T) -> Result<Value, RpcFailure> {
    serde_json::to_value(val)
        .map_err(|e| RpcFailure::new(-32603, format!("serialize response: {e}")))
}

fn node_err_to_rpc(err: NodeError) -> RpcFailure {
    if let NodeError::ReadOnlyFollower(leader_url) = err {
        return RpcFailure::with_data(
            -32005,
            format!("node is a read-only follower; submit writes to the leader at {leader_url}"),
            json!({ "leader_url": leader_url }),
        );
    }
    RpcFailure::new(-32000, err.to_string())
}

fn faucet_err_to_rpc(err: FaucetError) -> RpcFailure {
    match err {
        FaucetError::RateLimited {
            retry_after_secs,
            scope,
        } => RpcFailure::with_data(
            -32029,
            match scope {
                RateLimitScope::Address => {
                    format!("faucet address cooldown active; retry in {retry_after_secs}s")
                }
                RateLimitScope::Ip => {
                    format!("faucet IP hourly quota exceeded; retry in {retry_after_secs}s")
                }
            },
            json!({
                "retry_after_secs": retry_after_secs,
                "scope": scope.as_str(),
            }),
        ),
        FaucetError::InvalidAddress { .. } => RpcFailure::new(-32602, err.to_string()),
        FaucetError::Signing(_) => RpcFailure::new(-32603, err.to_string()),
        FaucetError::Node(node_err) => node_err_to_rpc(node_err),
    }
}

fn parse_blocks_params(params: &Value) -> Result<(usize, Option<u64>), RpcFailure> {
    match params {
        Value::Null => Ok((20, None)),
        Value::Array(arr) => {
            let limit = match arr.first() {
                None | Some(Value::Null) => 20,
                Some(v) => v
                    .as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .ok_or_else(|| RpcFailure::new(-32602, "invalid limit parameter"))?,
            };
            let cursor = match arr.get(1) {
                None | Some(Value::Null) => None,
                Some(v) => Some(
                    v.as_u64()
                        .ok_or_else(|| RpcFailure::new(-32602, "invalid cursor parameter"))?,
                ),
            };
            Ok((limit, cursor))
        }
        Value::Object(map) => {
            let limit = match map.get("limit") {
                None | Some(Value::Null) => 20,
                Some(v) => v
                    .as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .ok_or_else(|| RpcFailure::new(-32602, "invalid limit parameter"))?,
            };
            let cursor = match map.get("cursor") {
                None | Some(Value::Null) => None,
                Some(v) => Some(
                    v.as_u64()
                        .ok_or_else(|| RpcFailure::new(-32602, "invalid cursor parameter"))?,
                ),
            };
            Ok((limit, cursor))
        }
        _ => Err(RpcFailure::new(-32602, "params must be array or object")),
    }
}

fn extract_optional_usize_param(params: &Value, field: &str) -> Result<Option<usize>, RpcFailure> {
    match params {
        Value::Null => Ok(None),
        Value::Array(arr) => match arr.first() {
            None | Some(Value::Null) => Ok(None),
            Some(v) => v
                .as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .map(Some)
                .ok_or_else(|| RpcFailure::new(-32602, format!("invalid {field} parameter"))),
        },
        Value::Object(map) => match map.get(field) {
            None | Some(Value::Null) => Ok(None),
            Some(v) => v
                .as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .map(Some)
                .ok_or_else(|| RpcFailure::new(-32602, format!("invalid {field} parameter"))),
        },
        _ => Err(RpcFailure::new(-32602, "params must be array or object")),
    }
}

fn extract_u64_param(params: &Value, field: &str) -> Result<u64, RpcFailure> {
    let val = match params {
        Value::Array(arr) => arr.first(),
        Value::Object(map) => map.get(field),
        _ => None,
    };
    val.and_then(Value::as_u64).ok_or_else(|| {
        RpcFailure::new(
            -32602,
            format!("missing or invalid `{field}` u64 parameter"),
        )
    })
}

fn extract_str_param(params: &Value, fields: &[&str]) -> Result<String, RpcFailure> {
    let val = match params {
        Value::Array(arr) => arr.first(),
        Value::Object(map) => fields.iter().find_map(|f| map.get(*f)),
        _ => None,
    };
    val.and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| RpcFailure::new(-32602, format!("missing string parameter `{}`", fields[0])))
}

fn extract_envelope_param(params: &Value) -> Result<HybridEnvelope, RpcFailure> {
    let candidate = match params {
        Value::Array(arr) => arr
            .first()
            .ok_or_else(|| RpcFailure::new(-32602, "missing envelope parameter"))?,
        Value::Object(_) => params,
        _ => return Err(RpcFailure::new(-32602, "params must be array or object")),
    };

    if let Some(inner) = candidate.get("envelope") {
        serde_json::from_value::<HybridEnvelope>(inner.clone())
            .map_err(|e| RpcFailure::new(-32602, format!("invalid HybridEnvelope: {e}")))
    } else {
        serde_json::from_value::<HybridEnvelope>(candidate.clone())
            .map_err(|e| RpcFailure::new(-32602, format!("invalid HybridEnvelope: {e}")))
    }
}

// ---------------------------------------------------------------------------
// WebSocket Live Stream
// ---------------------------------------------------------------------------

async fn handle_ws(ws: WebSocketUpgrade, State(app): State<AppState>) -> Response {
    ws.on_upgrade(move |socket| run_ws_stream(socket, app.node))
}

async fn run_ws_stream(mut socket: WebSocket, state: NodeState) {
    let mut rx = state.subscribe_events();

    loop {
        tokio::select! {
            recv_res = rx.recv() => {
                match recv_res {
                    Ok(event) => {
                        if send_ws_event(&mut socket, &event).await.is_err() {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Ping(payload))) => {
                        if socket.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    Some(Ok(_)) => {}
                }
            }
        }
    }
}

async fn send_ws_event(socket: &mut WebSocket, event: &WsEvent) -> Result<(), ()> {
    let json_text = serde_json::to_string(event).map_err(|_| ())?;
    socket.send(Message::Text(json_text)).await.map_err(|_| ())
}
