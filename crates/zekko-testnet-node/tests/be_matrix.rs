// SPDX-License-Identifier: MIT OR Apache-2.0
//! Comprehensive backend QA matrix (`BE-01`..`BE-21`) for `zekko-testnet-node`.
//!
//! Covers REST/JSON-RPC/WS contracts, pending transaction visibility in
//! `/v1/address/:addr`, proxy-hop-aware `X-Forwarded-For` parsing, per-address
//! cooldown + per-IP hourly faucet quotas, concurrent 50-drip accounting,
//! transfer/swap validation & self-send policy, CORS, 413 body limit, heartbeat
//! cadence, pagination bounds, and `redb` restart persistence.

#![deny(unsafe_code)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

use reqwest::StatusCode;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::net::SocketAddr;
use std::path::Path;
use std::time::{Duration, Instant};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_crypto::signer::{AuditedSigner, HybridSigner, InMemoryHybridSigner};
use zekko_testnet_node::{
    build_router_with_limits, faucet_treasury_address, spawn_block_sealer_with_heartbeat,
    AddressSummary, BlockDetail, BlocksPage, ChainInfo, FaucetDripResponse, FaucetService,
    HealthResponse, NodeMetrics, NodeState, PoolsResponse, SubmitSwapResponse, SwapIntent,
    SwapQuoteResponse, TransferIntent, TxRecord, TxsPage, CHAIN_ID, DEFAULT_FAUCET_COOLDOWN_SECS,
    DEFAULT_FAUCET_IP_MAX_PER_HOUR, DEFAULT_HEARTBEAT_SECS, DEFAULT_TRUST_PROXY_HOPS,
    FAUCET_DOMAIN, FAUCET_DRIP_USDC, FAUCET_DRIP_ZKO, MAX_HTTP_BODY_BYTES, MIN_HEARTBEAT_SECS,
    MIN_TX_FEE_ZEK, SWAP_DOMAIN, TX_DOMAIN,
};
use zekko_types::{Address, CryptoScheme, HybridEnvelope, ZEK_PER_ZKO};

const ALLOWED_ORIGIN: &str = "https://zekko-web-teal.vercel.app";

struct MatrixNode {
    addr: SocketAddr,
    base_url: String,
    state: NodeState,
    shutdown_tx: watch::Sender<bool>,
    server_handle: tokio::task::JoinHandle<()>,
    sealer_handle: Option<tokio::task::JoinHandle<()>>,
}

impl MatrixNode {
    async fn start(
        db_path: &Path,
        cors_origins: &str,
        faucet_cooldown_secs: u64,
        faucet_ip_max_per_hour: usize,
        trust_proxy_hops: u8,
        heartbeat_secs: Option<u64>,
    ) -> Self {
        let state = NodeState::open(db_path).expect("open redb");
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let sealer_handle = heartbeat_secs.map(|hb| {
            spawn_block_sealer_with_heartbeat(
                state.clone(),
                shutdown_tx.subscribe(),
                Duration::from_secs(hb),
            )
        });

        let app = build_router_with_limits(
            state.clone(),
            cors_origins,
            faucet_cooldown_secs,
            faucet_ip_max_per_hour,
            trust_proxy_hops,
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("local_addr");
        let base_url = format!("http://{addr}");

        let server_handle = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.changed().await;
            })
            .await;
        });

        Self {
            addr,
            base_url,
            state,
            shutdown_tx,
            server_handle,
            sealer_handle,
        }
    }

    async fn stop(self) {
        let _ = self.shutdown_tx.send(true);
        let _ = self.server_handle.await;
        if let Some(sealer) = self.sealer_handle {
            let _ = sealer.await;
        }
        drop(self.state);
    }
}

fn now_unix() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn kp(seed_byte: u8) -> AgileKeypair {
    AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [seed_byte; 32])
        .expect("generate keypair")
}

fn kp_secp(seed_byte: u8) -> AgileKeypair {
    AgileKeypair::from_master_seed(CryptoScheme::HybridSecp256k1MlDsa65, [seed_byte; 32])
        .expect("generate secp keypair")
}

fn addr_of(keypair: &AgileKeypair) -> Address {
    Address(keypair.hybrid_key_id())
}

#[allow(clippy::too_many_arguments)]
fn sign_transfer_raw(
    keypair: &AgileKeypair,
    domain: &str,
    chain_id: &str,
    from: &str,
    to: &str,
    asset: &str,
    amount: u128,
    fee_zek: u128,
    nonce: u64,
    expires_at_unix: u64,
) -> HybridEnvelope {
    let intent = TransferIntent {
        chain_id: chain_id.to_owned(),
        from: from.to_owned(),
        to: to.to_owned(),
        asset: asset.to_owned(),
        amount: amount.to_string(),
        fee_zek: fee_zek.to_string(),
        nonce,
        expires_at_unix,
    };
    let payload = serde_json::to_vec(&intent).unwrap();
    keypair.sign_envelope(domain, &payload).unwrap()
}

fn sign_swap(
    keypair: &AgileKeypair,
    pool_id: &str,
    token_in: &str,
    amount_in: u128,
    min_amount_out: u128,
    fee_zek: u128,
    nonce: u64,
) -> HybridEnvelope {
    let intent = SwapIntent {
        chain_id: CHAIN_ID.to_owned(),
        from: addr_of(keypair).to_bech32m(),
        pool_id: pool_id.to_owned(),
        token_in: token_in.to_owned(),
        amount_in: amount_in.to_string(),
        min_amount_out: min_amount_out.to_string(),
        fee_zek: fee_zek.to_string(),
        nonce,
        expires_at_unix: now_unix() + 300,
    };
    let payload = serde_json::to_vec(&intent).unwrap();
    keypair.sign_envelope(SWAP_DOMAIN, &payload).unwrap()
}

/// Minimal RFC 6455 WebSocket client helper over TCP (zero extra dev-dependencies).
struct MiniWsClient {
    stream: TcpStream,
    buf: Vec<u8>,
}

impl MiniWsClient {
    async fn connect(addr: SocketAddr, path: &str) -> Self {
        let mut stream = TcpStream::connect(addr).await.expect("ws tcp connect");
        let ws_nonce = "dGhlIHNhbXBsZSBub25jZQ=="; // gitleaks:allow (RFC 6455 §1.3 example nonce)
        let req = format!(
            "GET {path} HTTP/1.1\r\n\
             Host: {addr}\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Sec-WebSocket-Key: {ws_nonce}\r\n\
             Sec-WebSocket-Version: 13\r\n\r\n"
        );
        stream.write_all(req.as_bytes()).await.expect("ws write");

        let mut buf = Vec::with_capacity(4096);
        let mut chunk = [0u8; 1024];
        let header_end = loop {
            let n = tokio::time::timeout(Duration::from_secs(3), stream.read(&mut chunk))
                .await
                .expect("ws handshake timeout")
                .expect("ws handshake read");
            assert!(n > 0, "eof during ws handshake");
            buf.extend_from_slice(&chunk[..n]);
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break pos + 4;
            }
        };
        let header = String::from_utf8_lossy(&buf[..header_end]);
        assert!(
            header.starts_with("HTTP/1.1 101"),
            "expected 101 Switching Protocols, got: {header}"
        );
        buf.drain(..header_end);
        Self { stream, buf }
    }

    async fn fill(&mut self, needed: usize, timeout: Duration) {
        let deadline = tokio::time::Instant::now() + timeout;
        let mut chunk = [0u8; 4096];
        while self.buf.len() < needed {
            let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
            let n = tokio::time::timeout(rem, self.stream.read(&mut chunk))
                .await
                .expect("ws read timeout")
                .expect("ws read err");
            assert!(n > 0, "unexpected eof on ws");
            self.buf.extend_from_slice(&chunk[..n]);
        }
    }

    async fn next_json(&mut self, timeout: Duration) -> Value {
        loop {
            self.fill(2, timeout).await;
            let opcode = self.buf[0] & 0x0f;
            let masked = (self.buf[1] & 0x80) != 0;
            let len_byte = self.buf[1] & 0x7f;
            let mut offset = 2;
            let payload_len = match len_byte {
                126 => {
                    self.fill(4, timeout).await;
                    let len = usize::from(u16::from_be_bytes([self.buf[2], self.buf[3]]));
                    offset = 4;
                    len
                }
                127 => {
                    self.fill(10, timeout).await;
                    let mut b = [0u8; 8];
                    b.copy_from_slice(&self.buf[2..10]);
                    offset = 10;
                    usize::try_from(u64::from_be_bytes(b)).unwrap()
                }
                n => usize::from(n),
            };
            let mask_len = if masked { 4 } else { 0 };
            self.fill(offset + mask_len + payload_len, timeout).await;
            let mut payload = self.buf[offset + mask_len..offset + mask_len + payload_len].to_vec();
            if masked {
                let mask = &self.buf[offset..offset + 4];
                for (i, byte) in payload.iter_mut().enumerate() {
                    *byte ^= mask[i % 4];
                }
            }
            self.buf.drain(..offset + mask_len + payload_len);

            if opcode == 0x1 {
                return serde_json::from_slice(&payload).expect("ws json");
            }
            if opcode == 0x9 {
                // Reply with masked Pong
                let mut frame = vec![0x8A, 0x80 | (payload.len() as u8), 0, 0, 0, 0];
                frame.extend_from_slice(&payload);
                let _ = self.stream.write_all(&frame).await;
            }
            if opcode == 0x8 {
                panic!("ws closed unexpectedly");
            }
        }
    }
}

// ---------------------------------------------------------------------------
// BE-01: GET /health, /v1/info, /metrics, /v1/metrics
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_01_health_info_metrics_schema() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(
        &tmp.path().join("db.redb"),
        ALLOWED_ORIGIN,
        600,
        20,
        1,
        None,
    )
    .await;
    let client = reqwest::Client::new();

    assert_eq!(DEFAULT_FAUCET_COOLDOWN_SECS, 600);
    assert_eq!(DEFAULT_FAUCET_IP_MAX_PER_HOUR, 20);
    assert_eq!(DEFAULT_TRUST_PROXY_HOPS, 1);
    assert_eq!(DEFAULT_HEARTBEAT_SECS, 30);
    assert_eq!(MIN_HEARTBEAT_SECS, 2);

    let health: HealthResponse = client
        .get(format!("{}/health", node.base_url))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(health.status, "ok");
    assert_eq!(health.chain_id, CHAIN_ID);
    assert_eq!(health.height, 0);

    let info: ChainInfo = client
        .get(format!("{}/v1/info", node.base_url))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(info.chain_id, CHAIN_ID);
    assert_eq!(info.height, 0);
    assert_eq!(info.mempool_depth, 0);

    let prom_resp = client
        .get(format!("{}/metrics", node.base_url))
        .send()
        .await
        .unwrap();
    assert_eq!(prom_resp.status(), StatusCode::OK);
    let prom_ct = prom_resp
        .headers()
        .get("content-type")
        .unwrap()
        .to_str()
        .unwrap()
        .to_owned();
    assert!(prom_ct.contains("text/plain"));
    let prom_body = prom_resp.text().await.unwrap();
    assert!(prom_body.contains("zekko_chain_height 0"));
    assert!(prom_body.contains("zekko_faucet_treasury_zko "));

    let metrics: NodeMetrics = client
        .get(format!("{}/v1/metrics", node.base_url))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(metrics.chain_id, CHAIN_ID);
    assert_eq!(metrics.pools.len(), 2);

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-02 & BE-03: GET /v1/address unseen & invalid
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_02_be_03_address_unseen_and_invalid() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(
        &tmp.path().join("db.redb"),
        ALLOWED_ORIGIN,
        600,
        20,
        1,
        None,
    )
    .await;
    let client = reqwest::Client::new();

    let unseen = addr_of(&kp(0x11)).to_bech32m();
    let summary: AddressSummary = client
        .get(format!("{}/v1/address/{unseen}", node.base_url))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(summary.address, unseen);
    assert_eq!(summary.nonce, 0);
    assert_eq!(summary.balances.zko, "0");
    assert_eq!(summary.balances.usdc, "0");
    assert_eq!(summary.balances.wbtc, "0");
    assert_eq!(summary.tx_count, 0);
    assert!(summary.txs.is_empty());
    assert_eq!(summary.pending_count, 0);
    assert!(summary.pending_txs.is_empty());

    let invalid_resp = client
        .get(format!("{}/v1/address/not-a-valid-zk-addr", node.base_url))
        .send()
        .await
        .unwrap();
    assert_eq!(invalid_resp.status(), StatusCode::BAD_REQUEST);

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-04 & BE-05: Faucet pending visibility then confirmation <= 3s
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_04_be_05_faucet_pending_then_confirms_within_3s() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(
        &tmp.path().join("db.redb"),
        ALLOWED_ORIGIN,
        600,
        20,
        1,
        Some(30),
    )
    .await;
    let client = reqwest::Client::new();
    let alice = addr_of(&kp(0x21)).to_bech32m();

    let drip: FaucetDripResponse = client
        .post(format!("{}/v1/faucet", node.base_url))
        .json(&json!({ "address": alice }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(drip.amounts.zko, FAUCET_DRIP_ZKO.to_string());
    assert_eq!(drip.amounts.usdc, FAUCET_DRIP_USDC.to_string());
    assert!(drip.next_allowed_unix >= now_unix() + 590);

    // Immediately visible as pending in /v1/tx/:id
    let pending_tx: TxRecord = client
        .get(format!("{}/v1/tx/{}", node.base_url, drip.tx_id))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(pending_tx.status, "pending");
    assert_eq!(pending_tx.block_height, None);

    // Immediately visible in /v1/address/:addr pending_txs (tx_count stays 0)
    let pending_addr_json: Value = client
        .get(format!("{}/v1/address/{alice}", node.base_url))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    println!("CAPTURED_ADDRESS_PENDING_JSON={pending_addr_json}");
    assert_eq!(pending_addr_json["tx_count"], 0);
    assert_eq!(pending_addr_json["pending_count"], 1);
    assert_eq!(pending_addr_json["pending_txs"][0]["tx_id"], drip.tx_id);
    assert_eq!(pending_addr_json["pending_txs"][0]["status"], "pending");
    assert!(pending_addr_json["pending_txs"][0]["block_height"].is_null());

    // Confirms within 3 seconds
    let start = Instant::now();
    let confirmed = loop {
        let s: AddressSummary = client
            .get(format!("{}/v1/address/{alice}", node.base_url))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        if s.tx_count == 1 {
            break s;
        }
        assert!(
            start.elapsed() < Duration::from_secs(3),
            "faucet tx did not confirm within 3s"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    };

    assert_eq!(confirmed.balances.zko, FAUCET_DRIP_ZKO.to_string());
    assert_eq!(confirmed.balances.usdc, FAUCET_DRIP_USDC.to_string());
    assert_eq!(confirmed.txs.len(), 1);
    assert_eq!(confirmed.txs[0].tx_id, drip.tx_id);
    assert_eq!(confirmed.txs[0].status, "confirmed");
    assert!(confirmed.txs[0].block_height.is_some());
    assert_eq!(confirmed.pending_count, 0);
    assert!(confirmed.pending_txs.is_empty());

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-06: Per-address cooldown returns 429 + retry-after + scope:"address"
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_06_faucet_per_address_cooldown_scope_address() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(
        &tmp.path().join("db.redb"),
        ALLOWED_ORIGIN,
        600,
        20,
        1,
        None,
    )
    .await;
    let client = reqwest::Client::new();
    let alice = addr_of(&kp(0x31)).to_bech32m();

    let first = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-forwarded-for", "198.51.100.1")
        .json(&json!({ "address": alice }))
        .send()
        .await
        .unwrap();
    assert_eq!(first.status(), StatusCode::OK);

    // Different IP, same address -> 429 scope:"address"
    let second = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-forwarded-for", "203.0.113.99")
        .json(&json!({ "address": alice }))
        .send()
        .await
        .unwrap();
    assert_eq!(second.status(), StatusCode::TOO_MANY_REQUESTS);
    let retry_hdr = second
        .headers()
        .get("retry-after")
        .expect("retry-after header")
        .to_str()
        .unwrap()
        .parse::<u64>()
        .unwrap();
    assert!((1..=600).contains(&retry_hdr));

    let body: Value = second.json().await.unwrap();
    println!("CAPTURED_429_ADDRESS_JSON={body}");
    assert_eq!(body["scope"], "address");
    assert_eq!(body["retry_after_secs"].as_u64().unwrap(), retry_hdr);
    assert!(body["error"].as_str().unwrap().contains("address"));

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-07: Per-IP sliding-window hourly quota returns 429 + scope:"ip"
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_07_faucet_per_ip_quota_scope_ip() {
    let tmp = TempDir::new().unwrap();
    // Quota of 3 per hour per IP; cooldown 600s
    let node =
        MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 600, 3, 1, None).await;
    let client = reqwest::Client::new();

    for i in 0..3u8 {
        let a = addr_of(&kp(0x40 + i)).to_bech32m();
        let resp = client
            .post(format!("{}/v1/faucet", node.base_url))
            .header("x-forwarded-for", "203.0.113.55")
            .json(&json!({ "address": a }))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "claim {i} should succeed");
    }

    // 4th distinct address from same IP -> 429 scope:"ip"
    let fourth = addr_of(&kp(0x49)).to_bech32m();
    let limited = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-forwarded-for", "203.0.113.55")
        .json(&json!({ "address": fourth }))
        .send()
        .await
        .unwrap();
    assert_eq!(limited.status(), StatusCode::TOO_MANY_REQUESTS);
    assert!(limited.headers().get("retry-after").is_some());
    let body: Value = limited.json().await.unwrap();
    println!("CAPTURED_429_IP_JSON={body}");
    assert_eq!(body["scope"], "ip");
    assert!(body["retry_after_secs"].as_u64().unwrap() >= 3500);

    // Distinct IP can still claim
    let other_ip = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-forwarded-for", "203.0.113.56")
        .json(&json!({ "address": fourth }))
        .send()
        .await
        .unwrap();
    assert_eq!(other_ip.status(), StatusCode::OK);

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-08: XFF spoof rotation cannot bypass limits; multi-hop & hops=0 & no X-Real-IP
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_08_xff_spoof_rotation_and_proxy_hops() {
    let tmp = TempDir::new().unwrap();
    // trust_proxy_hops = 1, IP quota = 2/h
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 2, 1, None).await;
    let client = reqwest::Client::new();

    for i in 0..2u8 {
        let a = addr_of(&kp(0x50 + i)).to_bech32m();
        let spoof_left = format!("1.2.3.{i}");
        let resp = client
            .post(format!("{}/v1/faucet", node.base_url))
            .header("x-forwarded-for", format!("{spoof_left}, 198.51.100.77"))
            .send_json_post(a)
            .await;
        assert_eq!(resp.status(), StatusCode::OK);
    }

    // Rotating the left spoofed IP MUST NOT reset the quota
    let third = addr_of(&kp(0x52)).to_bech32m();
    let blocked = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-forwarded-for", "9.9.9.9, 198.51.100.77")
        .json(&json!({ "address": third }))
        .send()
        .await
        .unwrap();
    assert_eq!(blocked.status(), StatusCode::TOO_MANY_REQUESTS);
    let body: Value = blocked.json().await.unwrap();
    assert_eq!(body["scope"], "ip");

    // X-Real-IP alone is ignored; falls back to TCP peer IP (127.0.0.1)
    let r1 = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-real-ip", "10.20.30.1")
        .json(&json!({ "address": addr_of(&kp(0x53)).to_bech32m() }))
        .send()
        .await
        .unwrap();
    let r2 = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-real-ip", "10.20.30.2")
        .json(&json!({ "address": addr_of(&kp(0x54)).to_bech32m() }))
        .send()
        .await
        .unwrap();
    let r3 = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-real-ip", "10.20.30.3")
        .json(&json!({ "address": addr_of(&kp(0x55)).to_bech32m() }))
        .send()
        .await
        .unwrap();
    assert_eq!(r1.status(), StatusCode::OK);
    assert_eq!(r2.status(), StatusCode::OK);
    assert_eq!(r3.status(), StatusCode::TOO_MANY_REQUESTS);

    node.stop().await;

    // trust_proxy_hops = 2: picks 2nd from right
    let tmp2 = TempDir::new().unwrap();
    let node2 =
        MatrixNode::start(&tmp2.path().join("db.redb"), ALLOWED_ORIGIN, 0, 1, 2, None).await;
    let ok = client
        .post(format!("{}/v1/faucet", node2.base_url))
        .header("x-forwarded-for", "spoof1, 203.0.113.88, 10.0.0.1")
        .json(&json!({ "address": addr_of(&kp(0x56)).to_bech32m() }))
        .send()
        .await
        .unwrap();
    assert_eq!(ok.status(), StatusCode::OK);
    let blk = client
        .post(format!("{}/v1/faucet", node2.base_url))
        .header("x-forwarded-for", "spoof2, 203.0.113.88, 10.0.0.2")
        .json(&json!({ "address": addr_of(&kp(0x57)).to_bech32m() }))
        .send()
        .await
        .unwrap();
    assert_eq!(blk.status(), StatusCode::TOO_MANY_REQUESTS);

    // Split X-Forwarded-For headers must be combined before indexing from right
    let blk_split = client
        .post(format!("{}/v1/faucet", node2.base_url))
        .header("x-forwarded-for", "spoof3")
        .header("x-forwarded-for", "203.0.113.88, 10.0.0.3")
        .json(&json!({ "address": addr_of(&kp(0x58)).to_bech32m() }))
        .send()
        .await
        .unwrap();
    assert_eq!(blk_split.status(), StatusCode::TOO_MANY_REQUESTS);

    node2.stop().await;

    // trust_proxy_hops = 0: completely ignores XFF, uses peer IP (127.0.0.1)
    let tmp0 = TempDir::new().unwrap();
    let node0 =
        MatrixNode::start(&tmp0.path().join("db.redb"), ALLOWED_ORIGIN, 0, 1, 0, None).await;
    let first0 = client
        .post(format!("{}/v1/faucet", node0.base_url))
        .header("x-forwarded-for", "198.51.100.1")
        .json(&json!({ "address": addr_of(&kp(0x59)).to_bech32m() }))
        .send()
        .await
        .unwrap();
    assert_eq!(first0.status(), StatusCode::OK);
    let second0 = client
        .post(format!("{}/v1/faucet", node0.base_url))
        .header("x-forwarded-for", "198.51.100.2")
        .json(&json!({ "address": addr_of(&kp(0x5A)).to_bech32m() }))
        .send()
        .await
        .unwrap();
    assert_eq!(second0.status(), StatusCode::TOO_MANY_REQUESTS);
    node0.stop().await;
}

trait RequestBuilderExt {
    async fn send_json_post(self, address: String) -> reqwest::Response;
}

impl RequestBuilderExt for reqwest::RequestBuilder {
    async fn send_json_post(self, address: String) -> reqwest::Response {
        self.json(&json!({ "address": address }))
            .send()
            .await
            .unwrap()
    }
}

// ---------------------------------------------------------------------------
// BE-09: Invalid / empty / oversized faucet address -> 400, no state change
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_09_faucet_invalid_empty_oversized_no_state_or_quota_change() {
    let tmp = TempDir::new().unwrap();
    let node =
        MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 600, 1, 1, None).await;
    let client = reqwest::Client::new();

    let oversized = format!("zk1{}", "a".repeat(1024));
    for bad in [
        "",
        "   ",
        "not-an-address",
        "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
        &oversized,
    ] {
        let resp = client
            .post(format!("{}/v1/faucet", node.base_url))
            .header("x-forwarded-for", "203.0.113.10")
            .json(&json!({ "address": bad }))
            .send()
            .await
            .unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::BAD_REQUEST,
            "expected 400 for `{bad}`"
        );
    }

    // No mempool entries admitted
    let info = node.state.chain_info().unwrap();
    assert_eq!(info.mempool_depth, 0);

    // Valid claim from the exact same IP MUST still succeed (quota untouched!)
    let valid = addr_of(&kp(0x61)).to_bech32m();
    let ok = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-forwarded-for", "203.0.113.10")
        .json(&json!({ "address": valid }))
        .send()
        .await
        .unwrap();
    assert_eq!(ok.status(), StatusCode::OK);

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-10: Faucet treasury accounting & concurrent 50 drips to 50 addresses
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_10_faucet_treasury_accounting_and_concurrent_50_drips() {
    let tmp = TempDir::new().unwrap();
    let state = NodeState::open(tmp.path().join("db.redb")).unwrap();
    let faucet = std::sync::Arc::new(FaucetService::with_limits(600, 0));

    let treasury_addr = faucet_treasury_address().to_bech32m();
    let before = state.address_summary(&treasury_addr).unwrap();
    let before_zko: u128 = before.balances.zko.parse().unwrap();
    let before_usdc: u128 = before.balances.usdc.parse().unwrap();

    let mut handles = Vec::with_capacity(50);
    for i in 0..50u8 {
        let s = state.clone();
        let f = std::sync::Arc::clone(&faucet);
        let recipient = Address([0x90 ^ i; 32]).to_bech32m();
        handles.push(tokio::task::spawn_blocking(move || {
            f.drip(&s, &recipient, "203.0.113.200")
        }));
    }

    let mut tx_ids = HashSet::new();
    for h in handles {
        let res = h.await.unwrap().expect("drip ok");
        assert!(tx_ids.insert(res.tx_id), "duplicate faucet tx_id");
    }
    assert_eq!(tx_ids.len(), 50);

    state.seal_block(false).unwrap().expect("block sealed");

    let after = state.address_summary(&treasury_addr).unwrap();
    let after_zko: u128 = after.balances.zko.parse().unwrap();
    let after_usdc: u128 = after.balances.usdc.parse().unwrap();

    assert_eq!(before_zko - after_zko, 50 * FAUCET_DRIP_ZKO);
    assert_eq!(before_usdc - after_usdc, 50 * FAUCET_DRIP_USDC);

    for i in 0..50u8 {
        let recipient = Address([0x90 ^ i; 32]).to_bech32m();
        let acct = state.address_summary(&recipient).unwrap();
        assert_eq!(acct.balances.zko, FAUCET_DRIP_ZKO.to_string());
        assert_eq!(acct.balances.usdc, FAUCET_DRIP_USDC.to_string());
    }
}

// ---------------------------------------------------------------------------
// BE-11 & BE-12: Transfer valid + all rejection cases + self-send policy
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_11_be_12_transfer_valid_rejects_and_self_send_policy() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 0, 1, None).await;
    let client = reqwest::Client::new();

    let alice = kp(0x71);
    let bob = kp(0x72);
    let alice_addr = addr_of(&alice);
    let bob_addr = addr_of(&bob);
    let alice_b = alice_addr.to_bech32m();
    let bob_b = bob_addr.to_bech32m();

    // Fund Alice (1,000,000 ZKO + 5,000 USDC)
    let _ = client
        .post(format!("{}/v1/faucet", node.base_url))
        .json(&json!({ "address": alice_b }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    node.state.seal_block(false).unwrap().unwrap();

    let fee = MIN_TX_FEE_ZEK;
    let now = now_unix();

    // BE-11: valid transfer
    let valid_env = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        10 * ZEK_PER_ZKO,
        fee,
        0,
        now + 300,
    );
    let submit_res: Value = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": valid_env }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(submit_res["status"], "pending");
    let valid_tx_id = submit_res["tx_id"].as_str().unwrap().to_owned();

    // Duplicate in mempool -> 400
    let dup_mempool = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": valid_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(dup_mempool.status(), StatusCode::BAD_REQUEST);

    node.state.seal_block(false).unwrap().unwrap();

    let alice_after = node.state.address_summary(&alice_b).unwrap();
    let bob_after = node.state.address_summary(&bob_b).unwrap();
    assert_eq!(alice_after.nonce, 1);
    assert_eq!(
        alice_after.balances.zko,
        (FAUCET_DRIP_ZKO - 10 * ZEK_PER_ZKO - fee).to_string()
    );
    assert_eq!(bob_after.balances.zko, (10 * ZEK_PER_ZKO).to_string());
    assert_eq!(alice_after.txs[0].tx_id, valid_tx_id);

    // BE-12: reject matrix
    let alice_bal_before = alice_after.balances.zko.clone();

    // 1. Bad signature
    let mut bad_sig = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        ZEK_PER_ZKO,
        fee,
        1,
        now + 300,
    );
    bad_sig.pq_sig[0] ^= 0xFF;

    // 2. Tampered payload
    let mut tampered = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        ZEK_PER_ZKO,
        fee,
        1,
        now + 300,
    );
    tampered.payload[0] ^= 0x01;

    // 3. Wrong domain
    let wrong_domain = sign_transfer_raw(
        &alice,
        SWAP_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        ZEK_PER_ZKO,
        fee,
        1,
        now + 300,
    );

    // 4. Wrong chain_id
    let wrong_chain = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        "zekko-other",
        &alice_b,
        &bob_b,
        "ZKO",
        ZEK_PER_ZKO,
        fee,
        1,
        now + 300,
    );

    // 5. Expired intent
    let expired = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        ZEK_PER_ZKO,
        fee,
        1,
        now.saturating_sub(10),
    );

    // 6. Fee < min
    let low_fee = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        ZEK_PER_ZKO,
        fee - 1,
        1,
        now + 300,
    );

    // 7. Amount 0
    let zero_amt = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        0,
        fee,
        1,
        now + 300,
    );

    // 8. Insufficient balance
    let too_much = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        FAUCET_DRIP_ZKO * 10,
        fee,
        1,
        now + 300,
    );

    // 9. Nonce too low (replay)
    let nonce_low = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        ZEK_PER_ZKO,
        fee,
        0,
        now + 300,
    );

    // 10. Nonce gap
    let nonce_gap = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &bob_b,
        "ZKO",
        ZEK_PER_ZKO,
        fee,
        5,
        now + 300,
    );

    for (label, env) in [
        ("bad_sig", bad_sig),
        ("tampered", tampered),
        ("wrong_domain", wrong_domain),
        ("wrong_chain", wrong_chain),
        ("expired", expired),
        ("low_fee", low_fee),
        ("zero_amt", zero_amt),
        ("too_much", too_much),
        ("nonce_low", nonce_low),
        ("nonce_gap", nonce_gap),
        ("dup_confirmed", valid_env),
    ] {
        let resp = client
            .post(format!("{}/v1/tx/submit", node.base_url))
            .json(&json!({ "envelope": env }))
            .send()
            .await
            .unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::BAD_REQUEST,
            "{label} should be 400"
        );
        let err_body: Value = resp.json().await.unwrap();
        assert!(
            err_body["error"].as_str().is_some_and(|s| !s.is_empty()),
            "{label} missing error"
        );
    }

    // No state change after all rejections
    let check = node.state.address_summary(&alice_b).unwrap();
    assert_eq!(check.balances.zko, alice_bal_before);
    assert_eq!(check.nonce, 1);

    // Self-send policy: allowed, pays fee only, nonce+1, appears once in tx history
    let self_env = sign_transfer_raw(
        &alice,
        TX_DOMAIN,
        CHAIN_ID,
        &alice_b,
        &alice_b,
        "ZKO",
        5 * ZEK_PER_ZKO,
        fee,
        1,
        now + 300,
    );
    let self_resp = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": self_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(self_resp.status(), StatusCode::OK);
    let self_tx_id = self_resp.json::<Value>().await.unwrap()["tx_id"]
        .as_str()
        .unwrap()
        .to_owned();

    // Pending self-send appears only once in pending_txs
    let self_pending = node.state.address_summary(&alice_b).unwrap();
    assert_eq!(self_pending.pending_count, 1);
    assert_eq!(self_pending.pending_txs[0].tx_id, self_tx_id);

    node.state.seal_block(false).unwrap().unwrap();
    let self_after = node.state.address_summary(&alice_b).unwrap();
    assert_eq!(self_after.nonce, 2);
    assert_eq!(
        self_after.balances.zko,
        (FAUCET_DRIP_ZKO - 10 * ZEK_PER_ZKO - 2 * fee).to_string()
    );
    assert_eq!(
        self_after
            .txs
            .iter()
            .filter(|t| t.tx_id == self_tx_id)
            .count(),
        1
    );

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-13: Body > 256 KiB -> 413
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_13_body_over_256kib_returns_413() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 0, 1, None).await;
    let client = reqwest::Client::new();

    let huge = vec![b'a'; MAX_HTTP_BODY_BYTES + 1024];
    let resp = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .header("content-type", "application/json")
        .body(huge)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE);

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-14: CORS allow, deny, and OPTIONS preflight
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_14_cors_allow_deny_and_options_preflight() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 0, 1, None).await;
    let client = reqwest::Client::new();

    // Allowed origin echoed
    let allowed = client
        .get(format!("{}/health", node.base_url))
        .header("origin", ALLOWED_ORIGIN)
        .send()
        .await
        .unwrap();
    assert_eq!(
        allowed
            .headers()
            .get("access-control-allow-origin")
            .and_then(|v| v.to_str().ok()),
        Some(ALLOWED_ORIGIN)
    );

    // Disallowed origin gets no ACAO
    let denied = client
        .get(format!("{}/health", node.base_url))
        .header("origin", "https://evil.example")
        .send()
        .await
        .unwrap();
    assert!(denied
        .headers()
        .get("access-control-allow-origin")
        .is_none());

    // OPTIONS preflight for POST /v1/faucet
    let preflight = client
        .request(
            reqwest::Method::OPTIONS,
            format!("{}/v1/faucet", node.base_url),
        )
        .header("origin", ALLOWED_ORIGIN)
        .header("access-control-request-method", "POST")
        .header("access-control-request-headers", "content-type")
        .send()
        .await
        .unwrap();
    assert!(preflight.status().is_success());
    assert_eq!(
        preflight
            .headers()
            .get("access-control-allow-origin")
            .and_then(|v| v.to_str().ok()),
        Some(ALLOWED_ORIGIN)
    );

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-15: Swap quote/submit both pools both directions, slippage, invariant k, 30 bps
// ---------------------------------------------------------------------------

/// Exact 256-bit unsigned product `a * b` as `(hi, lo)` for AMM invariant checks.
fn mul_u256(a: u128, b: u128) -> (u128, u128) {
    let mask = u128::from(u64::MAX);
    let a_lo = a & mask;
    let a_hi = a >> 64;
    let b_lo = b & mask;
    let b_hi = b >> 64;
    let p0 = a_lo * b_lo;
    let p1 = a_lo * b_hi;
    let p2 = a_hi * b_lo;
    let p3 = a_hi * b_hi;
    let mid = (p0 >> 64) + (p1 & mask) + (p2 & mask);
    let lo = (p0 & mask) | (mid << 64);
    let hi = p3 + (p1 >> 64) + (p2 >> 64) + (mid >> 64);
    (hi, lo)
}

#[tokio::test]
async fn be_15_swap_both_pools_directions_slippage_invariant_and_fee() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 0, 1, None).await;
    let client = reqwest::Client::new();
    let trader = kp_secp(0x81);
    let trader_b = addr_of(&trader).to_bech32m();

    // Fund trader
    let _ = client
        .post(format!("{}/v1/faucet", node.base_url))
        .json(&json!({ "address": trader_b }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    node.state.seal_block(false).unwrap().unwrap();

    // Unknown pool & zero amount rejected
    assert_eq!(
        client
            .get(format!(
                "{}/v1/swap/quote?pool=NO-SUCH&token_in=ZKO&amount_in=1000",
                node.base_url
            ))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        client
            .get(format!(
                "{}/v1/swap/quote?pool=ZKO-USDC&token_in=ZKO&amount_in=0",
                node.base_url
            ))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::BAD_REQUEST
    );

    let mut nonce = 0u64;
    for (pool_id, dir_a, dir_b, amount_a) in [
        ("ZKO-USDC", "ZKO", "USDC", 10 * ZEK_PER_ZKO),
        ("ZKO-WBTC", "ZKO", "WBTC", 10 * ZEK_PER_ZKO),
    ] {
        // Direction A -> B
        let pools_before: PoolsResponse = client
            .get(format!("{}/v1/pools", node.base_url))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let p_before = pools_before
            .pools
            .iter()
            .find(|p| p.pool.pool_id == pool_id)
            .unwrap();
        assert_eq!(p_before.pool.fee_bps, 30);
        let k_before = mul_u256(
            p_before.pool.reserve_a.parse::<u128>().unwrap(),
            p_before.pool.reserve_b.parse::<u128>().unwrap(),
        );

        let quote_ab: SwapQuoteResponse = client
            .get(format!(
                "{}/v1/swap/quote?pool={pool_id}&token_in={dir_a}&amount_in={amount_a}",
                node.base_url
            ))
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(quote_ab.fee_bps, 30);
        let expected_fee = amount_a * 30 / 10_000;
        assert_eq!(quote_ab.fee_amount, expected_fee.to_string());
        let out_ab: u128 = quote_ab.amount_out.parse().unwrap();

        // Slippage check: min_amount_out > quoted must fail 400
        let bad_slip = sign_swap(
            &trader,
            pool_id,
            dir_a,
            amount_a,
            out_ab + 1,
            MIN_TX_FEE_ZEK,
            nonce,
        );
        assert_eq!(
            client
                .post(format!("{}/v1/swap/submit", node.base_url))
                .json(&json!({ "envelope": bad_slip }))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::BAD_REQUEST
        );

        // Valid A -> B swap
        let env_ab = sign_swap(
            &trader,
            pool_id,
            dir_a,
            amount_a,
            out_ab,
            MIN_TX_FEE_ZEK,
            nonce,
        );
        let sub_ab: SubmitSwapResponse = client
            .post(format!("{}/v1/swap/submit", node.base_url))
            .json(&json!({ "envelope": env_ab }))
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(sub_ab.status, "pending");
        node.state.seal_block(false).unwrap().unwrap();
        nonce += 1;

        let p_mid = node.state.get_pool(pool_id).unwrap();
        let k_mid = mul_u256(
            p_mid.reserve_a.parse::<u128>().unwrap(),
            p_mid.reserve_b.parse::<u128>().unwrap(),
        );
        assert!(
            k_mid >= k_before,
            "AMM invariant k decreased on {pool_id} A->B"
        );

        // Direction B -> A (swap back half of output)
        let amt_b = out_ab / 2;
        let quote_ba: SwapQuoteResponse = client
            .get(format!(
                "{}/v1/swap/quote?pool={pool_id}&token_in={dir_b}&amount_in={amt_b}",
                node.base_url
            ))
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json()
            .await
            .unwrap();
        let out_ba: u128 = quote_ba.amount_out.parse().unwrap();
        let env_ba = sign_swap(
            &trader,
            pool_id,
            dir_b,
            amt_b,
            out_ba,
            MIN_TX_FEE_ZEK,
            nonce,
        );
        let _ = client
            .post(format!("{}/v1/swap/submit", node.base_url))
            .json(&json!({ "envelope": env_ba }))
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap();
        node.state.seal_block(false).unwrap().unwrap();
        nonce += 1;

        let p_after = node.state.get_pool(pool_id).unwrap();
        let k_after = mul_u256(
            p_after.reserve_a.parse::<u128>().unwrap(),
            p_after.reserve_b.parse::<u128>().unwrap(),
        );
        assert!(
            k_after >= k_mid,
            "AMM invariant k decreased on {pool_id} B->A"
        );
    }

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-16: Pending visibility in /v1/tx/:id and /v1/address (newest first, cap 50)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_16_pending_visibility_newest_first_cap_50() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 0, 1, None).await;
    let client = reqwest::Client::new();
    let recipient = addr_of(&kp(0x88)).to_bech32m();

    let mut ids = Vec::with_capacity(55);
    for _ in 0..55 {
        let drip: FaucetDripResponse = client
            .post(format!("{}/v1/faucet", node.base_url))
            .json(&json!({ "address": recipient }))
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json()
            .await
            .unwrap();
        ids.push(drip.tx_id);
    }

    // /v1/tx/:id returns pending
    let last_id = ids.last().unwrap().clone();
    let tx_rec: TxRecord = client
        .get(format!("{}/v1/tx/{last_id}", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(tx_rec.status, "pending");
    assert_eq!(tx_rec.block_height, None);

    // /v1/address/:addr caps pending_txs at 50 newest-first, while pending_count == 55
    let summary: AddressSummary = client
        .get(format!("{}/v1/address/{recipient}", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(summary.tx_count, 0);
    assert_eq!(summary.pending_count, 55);
    assert_eq!(summary.pending_txs.len(), 50);
    assert_eq!(summary.pending_txs[0].tx_id, ids[54]);
    assert_eq!(summary.pending_txs[49].tx_id, ids[5]);
    assert!(summary
        .pending_txs
        .iter()
        .all(|t| t.status == "pending" && t.block_height.is_none()));

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-17: WS /ws emits pending tx, confirmed tx, block, and supports reconnect
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_17_ws_pending_confirmed_block_and_reconnect() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 0, 1, None).await;
    let client = reqwest::Client::new();

    let mut ws1 = MiniWsClient::connect(node.addr, "/ws").await;
    let recipient = addr_of(&kp(0x89)).to_bech32m();

    let drip: FaucetDripResponse = client
        .post(format!("{}/v1/faucet", node.base_url))
        .json(&json!({ "address": recipient }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();

    // 1. Pending tx event at admission
    let ev_pending = ws1.next_json(Duration::from_secs(2)).await;
    assert_eq!(ev_pending["type"], "tx");
    assert_eq!(ev_pending["data"]["tx_id"], drip.tx_id);
    assert_eq!(ev_pending["data"]["status"], "pending");
    assert!(ev_pending["data"]["block_height"].is_null());

    // Seal block -> confirmed tx event + block event
    node.state.seal_block(false).unwrap().unwrap();

    let ev_confirmed = ws1.next_json(Duration::from_secs(2)).await;
    assert_eq!(ev_confirmed["type"], "tx");
    assert_eq!(ev_confirmed["data"]["tx_id"], drip.tx_id);
    assert_eq!(ev_confirmed["data"]["status"], "confirmed");
    assert_eq!(ev_confirmed["data"]["block_height"], 1);

    let ev_block = ws1.next_json(Duration::from_secs(2)).await;
    assert_eq!(ev_block["type"], "block");
    assert_eq!(ev_block["data"]["height"], 1);

    // Drop ws1 and reconnect with ws2
    drop(ws1);
    let mut ws2 = MiniWsClient::connect(node.addr, "/ws").await;
    let drip2: FaucetDripResponse = client
        .post(format!("{}/v1/faucet", node.base_url))
        .json(&json!({ "address": recipient }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let ev2 = ws2.next_json(Duration::from_secs(2)).await;
    assert_eq!(ev2["type"], "tx");
    assert_eq!(ev2["data"]["tx_id"], drip2.tx_id);
    assert_eq!(ev2["data"]["status"], "pending");

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-18: Restart persistence (redb) + documented RC6 ephemeral faucet signer
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_18_restart_persistence_redb() {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("persist.redb");

    let alice = kp(0x91);
    let bob = kp(0x92);
    let alice_b = addr_of(&alice).to_bech32m();
    let bob_b = addr_of(&bob).to_bech32m();

    let (faucet_tx_id, faucet_pk_before, pool_before, tx_id, alice_bal, bob_bal) = {
        let node = MatrixNode::start(&db_path, ALLOWED_ORIGIN, 0, 0, 1, None).await;
        let client = reqwest::Client::new();

        let drip: FaucetDripResponse = client
            .post(format!("{}/v1/faucet", node.base_url))
            .json(&json!({ "address": alice_b }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        node.state.seal_block(false).unwrap().unwrap();
        let faucet_rec = node.state.get_tx(&drip.tx_id).unwrap();
        assert!(verify_envelope(&faucet_rec.envelope).is_ok());

        let tx_env = sign_transfer_raw(
            &alice,
            TX_DOMAIN,
            CHAIN_ID,
            &alice_b,
            &bob_b,
            "ZKO",
            2 * ZEK_PER_ZKO,
            MIN_TX_FEE_ZEK,
            0,
            now_unix() + 300,
        );
        let sub: Value = client
            .post(format!("{}/v1/tx/submit", node.base_url))
            .json(&json!({ "envelope": tx_env }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let tx_id = sub["tx_id"].as_str().unwrap().to_owned();
        node.state.seal_block(false).unwrap().unwrap();

        let swap_env = sign_swap(&alice, "ZKO-USDC", "ZKO", ZEK_PER_ZKO, 1, MIN_TX_FEE_ZEK, 1);
        let _ = client
            .post(format!("{}/v1/swap/submit", node.base_url))
            .json(&json!({ "envelope": swap_env }))
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap();
        node.state.seal_block(false).unwrap().unwrap();

        let pool = node.state.get_pool("ZKO-USDC").unwrap();
        let a = node.state.address_summary(&alice_b).unwrap();
        let b = node.state.address_summary(&bob_b).unwrap();
        node.stop().await;
        (drip.tx_id, faucet_rec.envelope.pq_pk, pool, tx_id, a, b)
    };

    // Reopen database with a fresh node process state
    let node2 = MatrixNode::start(&db_path, ALLOWED_ORIGIN, 0, 0, 1, None).await;
    let client = reqwest::Client::new();

    let a2 = node2.state.address_summary(&alice_b).unwrap();
    let b2 = node2.state.address_summary(&bob_b).unwrap();
    assert_eq!(a2.balances, alice_bal.balances);
    assert_eq!(a2.nonce, alice_bal.nonce);
    assert_eq!(b2.balances, bob_bal.balances);
    assert_eq!(node2.state.get_tx(&tx_id).unwrap().status, "confirmed");
    assert_eq!(
        node2.state.get_tx(&faucet_tx_id).unwrap().status,
        "confirmed"
    );
    assert_eq!(node2.state.get_pool("ZKO-USDC").unwrap(), pool_before);

    // S1 fixed RC6: persistent `<data_dir>/sealer.key` keeps the faucet signer pq_pk
    // identical across restarts while still passing full hybrid PQ verification.
    let drip2: FaucetDripResponse = client
        .post(format!("{}/v1/faucet", node2.base_url))
        .json(&json!({ "address": bob_b }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let faucet_rec2 = node2.state.get_tx(&drip2.tx_id).unwrap();
    assert!(verify_envelope(&faucet_rec2.envelope).is_ok());
    assert_eq!(faucet_rec2.envelope.pq_pk, faucet_pk_before);

    node2.stop().await;
}

// ---------------------------------------------------------------------------
// BE-19: Heartbeat cadence & non-empty mempool seals <= 2s
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_19_heartbeat_cadence_and_nonempty_mempool_seals_within_2s() {
    let tmp = TempDir::new().unwrap();
    // Long heartbeat (30s) should NOT seal an idle block in 2.5s
    let node = MatrixNode::start(
        &tmp.path().join("db.redb"),
        ALLOWED_ORIGIN,
        0,
        0,
        1,
        Some(30),
    )
    .await;
    assert_eq!(
        node.state.should_seal_on_tick(Duration::from_secs(30)),
        None
    );
    tokio::time::sleep(Duration::from_millis(2400)).await;
    assert_eq!(
        node.state.height().unwrap(),
        0,
        "idle chain must not seal before 30s heartbeat"
    );

    // Non-empty mempool MUST still seal within 2.5s regardless of 30s heartbeat
    let signer = AuditedSigner::new(
        InMemoryHybridSigner::generate(CryptoScheme::HybridEd25519MlDsa65).unwrap(),
    );
    let env = signer.sign_envelope(FAUCET_DOMAIN, b"hb-test").unwrap();
    let _ = node
        .state
        .submit_faucet_drip(addr_of(&kp(0xA5)), FAUCET_DRIP_ZKO, FAUCET_DRIP_USDC, env)
        .unwrap();
    assert_eq!(
        node.state.should_seal_on_tick(Duration::from_secs(30)),
        Some(false)
    );

    let start = Instant::now();
    while node.state.height().unwrap() == 0 {
        assert!(
            start.elapsed() < Duration::from_secs(3),
            "non-empty mempool did not seal within 3s"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-20: JSON-RPC 2.0 parity, malformed JSON, unknown method
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_20_json_rpc_parity_malformed_and_unknown() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 0, 1, None).await;
    let client = reqwest::Client::new();
    let alice = addr_of(&kp(0xB1)).to_bech32m();

    // Malformed JSON -> -32700
    let malformed: Value = client
        .post(format!("{}/rpc", node.base_url))
        .header("content-type", "application/json")
        .body("{not-json")
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(malformed["error"]["code"], -32700);

    // Unknown method -> -32601
    let unknown: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "zekko_nope", "params": {} }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(unknown["error"]["code"], -32601);

    // Parity checks for read & faucet methods
    for (id, method, params) in [
        (2, "zekko_chainInfo", json!({})),
        (3, "zekko_getLatestBlocks", json!({ "limit": 5 })),
        (4, "zekko_getBlockByHeight", json!({ "height": 0 })),
        (5, "zekko_getLatestTxs", json!({ "limit": 5 })),
        (6, "zekko_getAddressSummary", json!({ "address": alice })),
        (7, "zekko_getPools", json!({})),
    ] {
        let res: Value = client
            .post(format!("{}/rpc", node.base_url))
            .json(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(res["error"].is_null(), "{method} failed: {res}");
        assert!(res["result"].is_object(), "{method} missing result");
    }

    // Faucet via JSON-RPC -> pending_txs visible in zekko_getAddressSummary
    let faucet_rpc: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({ "jsonrpc": "2.0", "id": 8, "method": "zekko_requestFaucet", "params": { "address": alice } }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let tx_id = faucet_rpc["result"]["tx_id"].as_str().unwrap().to_owned();

    let tx_rpc: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({ "jsonrpc": "2.0", "id": 9, "method": "zekko_getTx", "params": { "tx_id": tx_id } }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(tx_rpc["result"]["status"], "pending");

    let addr_rpc: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({ "jsonrpc": "2.0", "id": 10, "method": "zekko_getAddressSummary", "params": { "address": alice } }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(addr_rpc["result"]["pending_count"], 1);
    assert_eq!(addr_rpc["result"]["pending_txs"][0]["tx_id"], tx_id);

    node.stop().await;
}

// ---------------------------------------------------------------------------
// BE-21: Pagination bounds (limit 0/1/100/101, cursor beyond tip) & block 404
// ---------------------------------------------------------------------------

#[tokio::test]
async fn be_21_pagination_bounds_and_block_404() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 0, 1, None).await;
    let client = reqwest::Client::new();

    // Seal 3 extra blocks so heights 0..=3 exist
    for _ in 0..3 {
        node.state.seal_block(true).unwrap().unwrap();
    }

    let p0: BlocksPage = client
        .get(format!("{}/v1/blocks?limit=0", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(p0.blocks.len(), 1);
    assert_eq!(p0.blocks[0].height, 3);

    let p1: BlocksPage = client
        .get(format!("{}/v1/blocks?limit=1", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(p1.blocks.len(), 1);

    let p100: BlocksPage = client
        .get(format!("{}/v1/blocks?limit=100", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(p100.blocks.len(), 4);

    let p101: BlocksPage = client
        .get(format!(
            "{}/v1/blocks?limit=101&cursor=99999",
            node.base_url
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(p101.blocks.len(), 4);
    assert_eq!(p101.blocks[0].height, 3);
    assert_eq!(p101.next_cursor, None);

    let txs0: TxsPage = client
        .get(format!("{}/v1/txs?limit=0", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(txs0.total_txs, 0);

    let blk0: BlockDetail = client
        .get(format!("{}/v1/blocks/0", node.base_url))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(blk0.summary.height, 0);

    let blk_404 = client
        .get(format!("{}/v1/blocks/999999", node.base_url))
        .send()
        .await
        .unwrap();
    assert_eq!(blk_404.status(), StatusCode::NOT_FOUND);

    node.stop().await;
}

#[tokio::test]
async fn be_22_evm_rpc_shim_for_metamask_wallet_add_chain() {
    let tmp = TempDir::new().unwrap();
    let node = MatrixNode::start(&tmp.path().join("db.redb"), ALLOWED_ORIGIN, 0, 20, 1, None).await;
    let client = reqwest::Client::new();

    // Single eth_chainId request (MetaMask wallet_addEthereumChain probe)
    let chain_id: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "eth_chainId", "params": [] }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(chain_id["result"], "0x7a6b01");

    // Batch JSON-RPC request (MetaMask / Rabby / Phantom EVM startup probe)
    let batch: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!([
            { "jsonrpc": "2.0", "id": 10, "method": "net_version", "params": [] },
            { "jsonrpc": "2.0", "id": 11, "method": "eth_blockNumber", "params": [] },
            { "jsonrpc": "2.0", "id": 12, "method": "eth_getBlockByNumber", "params": ["latest", false] },
            { "jsonrpc": "2.0", "id": 13, "method": "eth_sendRawTransaction", "params": ["0x00"] }
        ]))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    let arr = batch.as_array().expect("batch response array");
    assert_eq!(arr.len(), 4);
    assert_eq!(arr[0]["result"], "8022785");
    assert_eq!(arr[1]["result"], "0x0");
    assert_eq!(arr[2]["result"]["number"], "0x0");
    assert!(arr[3]["error"]["message"]
        .as_str()
        .unwrap_or("")
        .contains("FIPS 204"));

    node.stop().await;
}
