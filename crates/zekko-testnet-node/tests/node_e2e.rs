// SPDX-License-Identifier: MIT OR Apache-2.0
//! End-to-end integration tests for `zekko-testnet-node`.
//!
//! Spins up an ephemeral HTTP/RPC server backed by a temporary `redb` database,
//! exercises real NIST FIPS 204 hybrid signatures (`HybridEd25519MlDsa65` and
//! `HybridSecp256k1MlDsa65`), verifies block sealing, security rejections, and
//! full state persistence across node restarts.

#![deny(unsafe_code)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

use reqwest::StatusCode;
use serde_json::{json, Value};
use std::time::Duration;
use tempfile::TempDir;
use tokio::net::TcpListener;
use tokio::sync::watch;
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_crypto::signer::{AuditedSigner, HybridSigner, InMemoryHybridSigner};
use zekko_testnet_node::{
    build_router_with_cors, derive_address_from_envelope, spawn_block_sealer, AddressSummary,
    BlockDetail, BlocksPage, ChainInfo, HealthResponse, NodeState, TransferIntent, TxRecord,
    TxsPage, CHAIN_ID, FAUCET_DOMAIN, FAUCET_DRIP_USDC, FAUCET_DRIP_ZKO, GENESIS_FAUCET_ZKO,
    MIN_TX_FEE_ZEK, TX_DOMAIN,
};
use zekko_types::{Address, CryptoScheme, HybridEnvelope, ZEK_PER_ZKO};

struct EphemeralNode {
    base_url: String,
    state: NodeState,
    shutdown_tx: watch::Sender<bool>,
    server_handle: tokio::task::JoinHandle<()>,
    sealer_handle: tokio::task::JoinHandle<()>,
}

impl EphemeralNode {
    async fn start(db_path: &std::path::Path) -> Self {
        let state = NodeState::open(db_path).expect("open redb state");
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let sealer_handle = spawn_block_sealer(state.clone(), shutdown_tx.subscribe());

        let app = build_router_with_cors(state.clone(), "http://localhost:3000");
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral port");
        let addr = listener.local_addr().expect("local addr");
        let base_url = format!("http://{addr}");

        let server_handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    let _ = shutdown_rx.changed().await;
                })
                .await;
        });

        Self {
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
        let _ = self.sealer_handle.await;
        drop(self.state);
    }
}

fn now_unix() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn address_of(kp: &AgileKeypair) -> Address {
    Address(kp.hybrid_key_id())
}

fn sign_transfer(
    kp: &AgileKeypair,
    to: &Address,
    asset: &str,
    amount: u128,
    fee_zek: u128,
    nonce: u64,
    expires_at_unix: u64,
) -> HybridEnvelope {
    let from = address_of(kp).to_bech32m();
    let intent = TransferIntent {
        chain_id: CHAIN_ID.to_owned(),
        from,
        to: to.to_bech32m(),
        asset: asset.to_owned(),
        amount: amount.to_string(),
        fee_zek: fee_zek.to_string(),
        nonce,
        expires_at_unix,
    };
    let payload = serde_json::to_vec(&intent).unwrap();
    kp.sign_envelope(TX_DOMAIN, &payload).unwrap()
}

#[tokio::test]
async fn e2e_hybrid_ed25519_and_secp256k1_submit_seal_rejections_and_restart_persistence() {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("testnet.redb");
    let client = reqwest::Client::new();

    // -----------------------------------------------------------------------
    // 1. Start node and inspect genesis health & chain info
    // -----------------------------------------------------------------------
    let node = EphemeralNode::start(&db_path).await;

    let health: HealthResponse = client
        .get(format!("{}/health", node.base_url))
        .send()
        .await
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
        .json()
        .await
        .unwrap();
    assert_eq!(info.height, 0);
    assert_eq!(info.total_txs, 0);
    assert_eq!(info.faucet_treasury_zek, GENESIS_FAUCET_ZKO.to_string());

    // -----------------------------------------------------------------------
    // 2. Fund Alice (Ed25519+ML-DSA-65) and Carol (secp256k1+ML-DSA-65) from
    //    Genesis Faucet Treasury using an AuditedSigner attestation envelope
    // -----------------------------------------------------------------------
    let alice = AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x11; 32])
        .expect("alice keypair");
    let bob = AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x22; 32])
        .expect("bob keypair");
    let carol = AgileKeypair::from_master_seed(CryptoScheme::HybridSecp256k1MlDsa65, [0x33; 32])
        .expect("carol keypair");

    let alice_addr = address_of(&alice);
    let bob_addr = address_of(&bob);
    let carol_addr = address_of(&carol);

    let faucet_signer = AuditedSigner::new(
        InMemoryHybridSigner::generate(CryptoScheme::HybridEd25519MlDsa65).unwrap(),
    );
    let drip_alice_env = faucet_signer
        .sign_envelope(FAUCET_DOMAIN, alice_addr.to_bech32m().as_bytes())
        .unwrap();
    node.state
        .submit_faucet_drip(
            alice_addr,
            FAUCET_DRIP_ZKO,
            FAUCET_DRIP_USDC,
            drip_alice_env,
        )
        .unwrap();

    let drip_carol_env = faucet_signer
        .sign_envelope(FAUCET_DOMAIN, carol_addr.to_bech32m().as_bytes())
        .unwrap();
    node.state
        .submit_faucet_drip(
            carol_addr,
            FAUCET_DRIP_ZKO,
            FAUCET_DRIP_USDC,
            drip_carol_env,
        )
        .unwrap();

    // Wait for the live 2s background block sealer to seal block 1
    let mut confirmed_height = 0;
    for _ in 0..25 {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let h = node.state.height().unwrap();
        if h >= 1 {
            confirmed_height = h;
            break;
        }
    }
    assert!(
        confirmed_height >= 1,
        "2s background sealer should seal faucet block"
    );

    // -----------------------------------------------------------------------
    // 3. Submit HybridEd25519MlDsa65 transfer via REST POST /v1/tx/submit
    // -----------------------------------------------------------------------
    let valid_env_alice = sign_transfer(
        &alice,
        &bob_addr,
        "ZKO",
        10 * ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    assert_eq!(derive_address_from_envelope(&valid_env_alice), alice_addr);

    let rest_resp = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": valid_env_alice }))
        .send()
        .await
        .unwrap();
    assert_eq!(rest_resp.status(), StatusCode::OK);
    let rest_body: Value = rest_resp.json().await.unwrap();
    let alice_tx_id = rest_body["tx_id"].as_str().unwrap().to_owned();
    assert_eq!(rest_body["status"], "pending");

    // -----------------------------------------------------------------------
    // 4. Submit HybridSecp256k1MlDsa65 transfer via JSON-RPC zekko_sendRawHybridTx
    // -----------------------------------------------------------------------
    let valid_env_carol = sign_transfer(
        &carol,
        &bob_addr,
        "ZKO",
        25 * ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    assert_eq!(derive_address_from_envelope(&valid_env_carol), carol_addr);

    let rpc_resp = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 42,
            "method": "zekko_sendRawHybridTx",
            "params": [{ "envelope": valid_env_carol }]
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(rpc_resp.status(), StatusCode::OK);
    let rpc_body: Value = rpc_resp.json().await.unwrap();
    assert_eq!(rpc_body["id"], 42);
    assert!(
        rpc_body["error"].is_null(),
        "unexpected rpc error: {rpc_body}"
    );
    let carol_tx_id = rpc_body["result"]["tx_id"].as_str().unwrap().to_owned();
    assert_eq!(rpc_body["result"]["status"], "pending");

    // Wait for background 2s sealer to confirm both txs
    let mut alice_tx_confirmed = false;
    let mut carol_tx_confirmed = false;
    for _ in 0..25 {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let a_resp = client
            .get(format!("{}/v1/tx/{}", node.base_url, alice_tx_id))
            .send()
            .await
            .unwrap();
        assert_eq!(
            a_resp.status(),
            StatusCode::OK,
            "get alice tx failed: {}",
            a_resp.text().await.unwrap()
        );
        let a: TxRecord = a_resp.json().await.unwrap();
        let c: TxRecord = client
            .get(format!("{}/v1/tx/{}", node.base_url, carol_tx_id))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        if a.status == "confirmed" && c.status == "confirmed" {
            alice_tx_confirmed = true;
            carol_tx_confirmed = true;
            // Verify raw HybridEnvelope returned by GET /v1/tx/:txid passes verification
            assert!(verify_envelope(&a.envelope).is_ok());
            assert!(verify_envelope(&c.envelope).is_ok());
            assert!(a.pq_verified);
            assert!(c.pq_verified);
            assert_eq!(a.scheme, "hybrid-ed25519-mldsa65");
            assert_eq!(c.scheme, "hybrid-secp256k1-mldsa65");
            break;
        }
    }
    assert!(alice_tx_confirmed && carol_tx_confirmed);

    // -----------------------------------------------------------------------
    // 5. Rejections: tampered sig, wrong nonce, classical-only downgrade,
    //    wrong domain, expired intent, signer mismatch, oversized body
    // -----------------------------------------------------------------------
    // 5a. Tampered PQ signature
    let mut tampered = sign_transfer(
        &alice,
        &bob_addr,
        "ZKO",
        ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        1,
        now_unix() + 300,
    );
    tampered.pq_sig[0] ^= 0xFF;
    let res = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": tampered }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);

    // 5b. Tampered classical signature
    let mut tampered_classical = sign_transfer(
        &alice,
        &bob_addr,
        "ZKO",
        ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        1,
        now_unix() + 300,
    );
    tampered_classical.classical_sig[0] ^= 0x01;
    let res = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": tampered_classical }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);

    // 5c. Wrong nonce (nonce 0 already consumed -> replay must fail)
    let replay_env = sign_transfer(
        &alice,
        &bob_addr,
        "ZKO",
        ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    let res = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": replay_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);

    // 5d. Classical-only downgrade (Ed25519 without ML-DSA)
    let ed_only = AgileKeypair::from_master_seed(CryptoScheme::Ed25519, [0x44; 32]).unwrap();
    let ed_env = sign_transfer(
        &ed_only,
        &bob_addr,
        "ZKO",
        ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    let rpc_downgrade: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 99,
            "method": "zekko_sendRawHybridTx",
            "params": [{ "envelope": ed_env }]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(rpc_downgrade["error"].is_object());
    assert!(rpc_downgrade["error"]["message"]
        .as_str()
        .unwrap()
        .contains("post-quantum signature required"));

    // 5e. Wrong domain
    let bad_domain_payload = serde_json::to_vec(&TransferIntent {
        chain_id: CHAIN_ID.to_owned(),
        from: alice_addr.to_bech32m(),
        to: bob_addr.to_bech32m(),
        asset: "ZKO".to_owned(),
        amount: ZEK_PER_ZKO.to_string(),
        fee_zek: MIN_TX_FEE_ZEK.to_string(),
        nonce: 1,
        expires_at_unix: now_unix() + 300,
    })
    .unwrap();
    let bad_domain_env = alice
        .sign_envelope("wrong-domain:v1", &bad_domain_payload)
        .unwrap();
    let res = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": bad_domain_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);

    // 5f. Expired intent
    let expired_env = sign_transfer(&alice, &bob_addr, "ZKO", ZEK_PER_ZKO, MIN_TX_FEE_ZEK, 1, 1);
    let res = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": expired_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);

    // 5g. Body larger than 256 KiB rejected by DefaultBodyLimit
    let oversized_body = vec![b' '; 300 * 1024];
    let res = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .header("content-type", "application/json")
        .body(oversized_body)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::PAYLOAD_TOO_LARGE);

    // -----------------------------------------------------------------------
    // 6. Query REST + JSON-RPC read surfaces before shutdown
    // -----------------------------------------------------------------------
    let bob_summary: AddressSummary = client
        .get(format!(
            "{}/v1/address/{}",
            node.base_url,
            bob_addr.to_bech32m()
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(bob_summary.balances.zko, (35 * ZEK_PER_ZKO).to_string());
    assert_eq!(bob_summary.tx_count, 2);

    let alice_summary: AddressSummary = client
        .get(format!(
            "{}/v1/address/{}",
            node.base_url,
            alice_addr.to_bech32m()
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(alice_summary.nonce, 1);
    assert_eq!(
        alice_summary.balances.zko,
        (FAUCET_DRIP_ZKO - 10 * ZEK_PER_ZKO - MIN_TX_FEE_ZEK).to_string()
    );

    let blocks_page: BlocksPage = client
        .get(format!("{}/v1/blocks?limit=5", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(!blocks_page.blocks.is_empty());

    let latest_txs: TxsPage = client
        .get(format!("{}/v1/txs?limit=10", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(latest_txs.total_txs, 4);
    assert_eq!(latest_txs.txs.len(), 4);

    // Test JSON-RPC read methods
    for (method, params) in [
        ("zekko_chainInfo", json!([])),
        ("zekko_getLatestBlocks", json!({ "limit": 5 })),
        (
            "zekko_getBlockByHeight",
            json!({ "height": blocks_page.height }),
        ),
        ("zekko_getTx", json!({ "tx_id": alice_tx_id })),
        ("zekko_getLatestTxs", json!({ "limit": 5 })),
        (
            "zekko_getAddressSummary",
            json!({ "address": bob_addr.to_bech32m() }),
        ),
    ] {
        let r: Value = client
            .post(format!("{}/rpc", node.base_url))
            .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(r["error"].is_null(), "rpc {method} failed: {r}");
        assert!(!r["result"].is_null(), "rpc {method} returned null");
    }

    let pre_restart_info: ChainInfo = client
        .get(format!("{}/v1/info", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();

    // -----------------------------------------------------------------------
    // 7. Stop node, reopen on same redb file, verify full restart persistence
    // -----------------------------------------------------------------------
    node.stop().await;

    let restarted = EphemeralNode::start(&db_path).await;
    let post_restart_info: ChainInfo = client
        .get(format!("{}/v1/info", restarted.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(post_restart_info.height, pre_restart_info.height);
    assert_eq!(post_restart_info.state_root, pre_restart_info.state_root);
    assert_eq!(post_restart_info.total_txs, pre_restart_info.total_txs);
    assert_eq!(
        post_restart_info.pq_verified_txs,
        pre_restart_info.pq_verified_txs
    );

    let bob_after_restart: AddressSummary = client
        .get(format!(
            "{}/v1/address/{}",
            restarted.base_url,
            bob_addr.to_bech32m()
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        bob_after_restart.balances.zko,
        (35 * ZEK_PER_ZKO).to_string()
    );
    assert_eq!(bob_after_restart.tx_count, 2);

    let rpc_tx: Value = client
        .post(format!("{}/rpc", restarted.base_url))
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 7,
            "method": "zekko_getTx",
            "params": [carol_tx_id]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let recovered_carol_tx: TxRecord = serde_json::from_value(rpc_tx["result"].clone()).unwrap();
    assert_eq!(recovered_carol_tx.status, "confirmed");
    assert!(verify_envelope(&recovered_carol_tx.envelope).is_ok());

    let block_zero: BlockDetail = client
        .get(format!("{}/v1/blocks/0", restarted.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(block_zero.summary.height, 0);

    restarted.stop().await;
}

#[tokio::test]
async fn e2e_security_cors_signer_mismatch_balance_and_ws_broadcast() {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("testnet.redb");
    let node = EphemeralNode::start(&db_path).await;
    let client = reqwest::Client::new();

    // 1. CORS allowlist check
    let allowed_resp = client
        .get(format!("{}/health", node.base_url))
        .header("origin", "http://localhost:3000")
        .send()
        .await
        .unwrap();
    assert_eq!(
        allowed_resp
            .headers()
            .get("access-control-allow-origin")
            .and_then(|v| v.to_str().ok()),
        Some("http://localhost:3000")
    );

    let disallowed_resp = client
        .get(format!("{}/health", node.base_url))
        .header("origin", "https://evil.example")
        .send()
        .await
        .unwrap();
    assert!(disallowed_resp
        .headers()
        .get("access-control-allow-origin")
        .is_none());

    // 2. Address derivation parity across all PQ / hybrid schemes
    for scheme in [
        CryptoScheme::MlDsa44,
        CryptoScheme::MlDsa65,
        CryptoScheme::MlDsa87,
        CryptoScheme::HybridEd25519MlDsa65,
        CryptoScheme::HybridSecp256k1MlDsa65,
        CryptoScheme::HybridEd25519MlDsa87,
        CryptoScheme::HybridSecp256k1MlDsa87,
    ] {
        let kp = AgileKeypair::from_master_seed(scheme, [0x5A; 32]).unwrap();
        let env = kp.sign_envelope(TX_DOMAIN, b"{}").unwrap();
        assert_eq!(
            derive_address_from_envelope(&env),
            Address(kp.hybrid_key_id())
        );
    }

    // 3. Signer mismatch & insufficient balance rejections
    let alice =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x77; 32]).unwrap();
    let bob =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x88; 32]).unwrap();

    // Claim bob as `from` while signing with alice
    let spoof_payload = serde_json::to_vec(&TransferIntent {
        chain_id: CHAIN_ID.to_owned(),
        from: address_of(&bob).to_bech32m(),
        to: address_of(&bob).to_bech32m(),
        asset: "ZKO".to_owned(),
        amount: ZEK_PER_ZKO.to_string(),
        fee_zek: MIN_TX_FEE_ZEK.to_string(),
        nonce: 0,
        expires_at_unix: now_unix() + 300,
    })
    .unwrap();
    let spoof_env = alice.sign_envelope(TX_DOMAIN, &spoof_payload).unwrap();
    let spoof_res = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": spoof_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(spoof_res.status(), StatusCode::BAD_REQUEST);
    let spoof_err: Value = spoof_res.json().await.unwrap();
    assert!(spoof_err["error"]
        .as_str()
        .unwrap()
        .contains("signer mismatch"));

    // Unfunded account transfer rejected for insufficient balance
    let unfunded_env = sign_transfer(
        &alice,
        &address_of(&bob),
        "ZKO",
        ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    let unfund_res = client
        .post(format!("{}/v1/tx/submit", node.base_url))
        .json(&json!({ "envelope": unfunded_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(unfund_res.status(), StatusCode::BAD_REQUEST);
    let unfund_err: Value = unfund_res.json().await.unwrap();
    assert!(unfund_err["error"]
        .as_str()
        .unwrap()
        .contains("insufficient ZKO balance"));

    // 4. WebSocket broadcast stream emits Tx and Block events on faucet drip + seal
    let mut rx = node.state.subscribe_events();
    let faucet_signer = AuditedSigner::new(
        InMemoryHybridSigner::generate(CryptoScheme::HybridEd25519MlDsa65).unwrap(),
    );
    let drip_env = faucet_signer
        .sign_envelope(FAUCET_DOMAIN, address_of(&alice).to_bech32m().as_bytes())
        .unwrap();
    node.state
        .submit_faucet_drip(
            address_of(&alice),
            FAUCET_DRIP_ZKO,
            FAUCET_DRIP_USDC,
            drip_env,
        )
        .unwrap();

    let ev1 = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(matches!(ev1, zekko_testnet_node::WsEvent::Tx(_)));

    let sealed = node.state.seal_block(false).unwrap();
    assert!(sealed.is_some());

    let ev2 = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    let ev3 = tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(matches!(ev2, zekko_testnet_node::WsEvent::Tx(ref t) if t.status == "confirmed"));
    assert!(matches!(ev3, zekko_testnet_node::WsEvent::Block(ref b) if b.height == 1));

    node.stop().await;
}
