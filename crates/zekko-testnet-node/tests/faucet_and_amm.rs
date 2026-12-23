// SPDX-License-Identifier: MIT OR Apache-2.0
//! Integration tests for rate-limited faucet, constant-product AMM swaps, and `/metrics`.

#![deny(unsafe_code)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

use reqwest::StatusCode;
use serde_json::{json, Value};
use std::time::Duration;
use tempfile::TempDir;
use tokio::net::TcpListener;
use tokio::sync::watch;
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_testnet_node::{
    build_router_with_faucet_cooldown, mul_div_u128, spawn_block_sealer, AddressSummary,
    FaucetDripResponse, NodeMetrics, NodeState, PoolsResponse, SubmitSwapResponse, SwapIntent,
    SwapQuoteResponse, TxRecord, CHAIN_ID, FAUCET_DRIP_USDC, FAUCET_DRIP_ZKO,
    GENESIS_POOL_USDC_USDC, GENESIS_POOL_USDC_ZKO, MIN_TX_FEE_ZEK, SWAP_DOMAIN, TX_DOMAIN,
};
use zekko_types::{Address, CryptoScheme, HybridEnvelope, ZEK_PER_ZKO};

struct EphemeralTestNode {
    base_url: String,
    state: NodeState,
    shutdown_tx: watch::Sender<bool>,
    server_handle: tokio::task::JoinHandle<()>,
    sealer_handle: tokio::task::JoinHandle<()>,
}

impl EphemeralTestNode {
    async fn start(db_path: &std::path::Path, cooldown_secs: u64) -> Self {
        let state = NodeState::open(db_path).expect("open redb state");
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let sealer_handle = spawn_block_sealer(state.clone(), shutdown_tx.subscribe());

        let app = build_router_with_faucet_cooldown(
            state.clone(),
            "http://localhost:3000",
            cooldown_secs,
        );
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

#[allow(clippy::too_many_arguments)]
fn sign_swap(
    kp: &AgileKeypair,
    domain: &str,
    pool_id: &str,
    token_in: &str,
    amount_in: u128,
    min_amount_out: u128,
    fee_zek: u128,
    nonce: u64,
    expires_at_unix: u64,
) -> HybridEnvelope {
    let intent = SwapIntent {
        chain_id: CHAIN_ID.to_owned(),
        from: address_of(kp).to_bech32m(),
        pool_id: pool_id.to_owned(),
        token_in: token_in.to_owned(),
        amount_in: amount_in.to_string(),
        min_amount_out: min_amount_out.to_string(),
        fee_zek: fee_zek.to_string(),
        nonce,
        expires_at_unix,
    };
    let payload = serde_json::to_vec(&intent).unwrap();
    kp.sign_envelope(domain, &payload).unwrap()
}

#[tokio::test]
async fn faucet_rate_limit_ip_and_address_cooldown_and_expiry() {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("testnet.redb");
    let node = EphemeralTestNode::start(&db_path, 2).await;
    let client = reqwest::Client::new();

    let alice = AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0xA1; 32])
        .expect("alice keypair");
    let bob = AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0xB2; 32])
        .expect("bob keypair");
    let alice_bech32 = address_of(&alice).to_bech32m();
    let bob_bech32 = address_of(&bob).to_bech32m();

    // 1. Invalid address rejected with 400
    let bad_resp = client
        .post(format!("{}/v1/faucet", node.base_url))
        .json(&json!({ "address": "not-a-zk-address" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_resp.status(), StatusCode::BAD_REQUEST);

    // 2. First drip without ConnectInfo or X-Forwarded-For falls back safely to "local" (no 500)
    let ok_resp = client
        .post(format!("{}/v1/faucet", node.base_url))
        .json(&json!({ "address": alice_bech32 }))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_resp.status(), StatusCode::OK);
    let drip: FaucetDripResponse = ok_resp.json().await.unwrap();
    assert_eq!(drip.amounts.zko, FAUCET_DRIP_ZKO.to_string());
    assert_eq!(drip.amounts.usdc, FAUCET_DRIP_USDC.to_string());
    assert!(drip.height_hint >= 1);
    assert!(drip.next_allowed_unix >= now_unix());

    // 3. Same fallback IP ("local") + different address (bob) succeeds under per-IP hourly quota (20/h)
    let bob_ok = client
        .post(format!("{}/v1/faucet", node.base_url))
        .json(&json!({ "address": bob_bech32 }))
        .send()
        .await
        .unwrap();
    assert_eq!(bob_ok.status(), StatusCode::OK);

    // 4. Different IP (203.0.113.10) + same address (alice) -> 429 via per-address cooldown with scope="address"
    let addr_limited = client
        .post(format!("{}/v1/faucet", node.base_url))
        .header("x-forwarded-for", "1.2.3.4, 203.0.113.10")
        .json(&json!({ "address": alice_bech32 }))
        .send()
        .await
        .unwrap();
    assert_eq!(addr_limited.status(), StatusCode::TOO_MANY_REQUESTS);
    assert!(addr_limited.headers().get("retry-after").is_some());
    let limit_body: Value = addr_limited.json().await.unwrap();
    assert_eq!(limit_body["scope"], "address");
    assert!(limit_body["retry_after_secs"].as_u64().unwrap() >= 1);

    // 5. JSON-RPC zekko_requestFaucet for bob during cooldown returns -32029 with scope="address"
    let rpc_429: Value = client
        .post(format!("{}/rpc", node.base_url))
        .header("x-forwarded-for", "198.51.100.8")
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 12,
            "method": "zekko_requestFaucet",
            "params": { "address": bob_bech32 }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(rpc_429["error"]["code"], -32029);
    assert_eq!(rpc_429["error"]["data"]["scope"], "address");
    assert!(
        rpc_429["error"]["data"]["retry_after_secs"]
            .as_u64()
            .unwrap()
            >= 1
    );

    // 6. Wait for 2s cooldown to expire and confirm sealing credited both accounts
    tokio::time::sleep(Duration::from_millis(2300)).await;

    let alice_summary: AddressSummary = client
        .get(format!("{}/v1/address/{}", node.base_url, alice_bech32))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(alice_summary.balances.zko, FAUCET_DRIP_ZKO.to_string());
    assert_eq!(alice_summary.balances.usdc, FAUCET_DRIP_USDC.to_string());
    assert_eq!(alice_summary.pending_count, 0);
    assert!(alice_summary.pending_txs.is_empty());

    // After cooldown expires, alice can claim again cleanly with a distinct tx_id
    let second_drip: FaucetDripResponse = client
        .post(format!("{}/v1/faucet", node.base_url))
        .json(&json!({ "address": alice_bech32 }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_ne!(second_drip.tx_id, drip.tx_id);

    // And immediately after drip, alice sees it in pending_txs before block seals
    let pending_summary: AddressSummary = client
        .get(format!("{}/v1/address/{}", node.base_url, alice_bech32))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(pending_summary.tx_count, 1);
    assert_eq!(pending_summary.pending_count, 1);
    assert_eq!(pending_summary.pending_txs[0].tx_id, second_drip.tx_id);
    assert_eq!(pending_summary.pending_txs[0].status, "pending");
    assert_eq!(pending_summary.pending_txs[0].block_height, None);

    // Verify per-IP quota rejects after 20 total claims from default IP; spin a tight test
    // in `be_matrix.rs` for full BE-07/BE-08 assertions.
    let rpc_ok: Value = client
        .post(format!("{}/rpc", node.base_url))
        .header("x-forwarded-for", "198.51.100.7")
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 13,
            "method": "zekko_requestFaucet",
            "params": { "address": bob_bech32 }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(rpc_ok["error"].is_null(), "unexpected rpc error: {rpc_ok}");
    assert_eq!(
        rpc_ok["result"]["amounts"]["ZKO"],
        FAUCET_DRIP_ZKO.to_string()
    );

    node.stop().await;
}

#[tokio::test]
async fn amm_quotes_buy_sell_swaps_slippage_tamper_and_metrics() {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("testnet.redb");
    let node = EphemeralTestNode::start(&db_path, 0).await;
    let client = reqwest::Client::new();

    // 1. Verify genesis pools via REST and JSON-RPC
    let pools_resp: PoolsResponse = client
        .get(format!("{}/v1/pools", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(pools_resp.pools.len(), 2);
    let usdc_pool = pools_resp
        .pools
        .iter()
        .find(|p| p.pool.pool_id == "ZKO-USDC")
        .expect("ZKO-USDC pool");
    assert_eq!(usdc_pool.pool.fee_bps, 30);
    assert_eq!(usdc_pool.spot_price_b_per_a, "0.00500000");
    assert_eq!(usdc_pool.spot_price_a_per_b, "200.00000000");

    let rpc_pools: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "zekko_getPools",
            "params": []
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(rpc_pools["error"].is_null());
    assert_eq!(rpc_pools["result"]["pools"].as_array().unwrap().len(), 2);

    // 2. Fund Alice (Ed25519+ML-DSA-65) and Carol (secp256k1+ML-DSA-65) via faucet
    let alice = AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0xC1; 32])
        .expect("alice");
    let carol = AgileKeypair::from_master_seed(CryptoScheme::HybridSecp256k1MlDsa65, [0xD2; 32])
        .expect("carol");

    for kp in [&alice, &carol] {
        let resp = client
            .post(format!("{}/v1/faucet", node.base_url))
            .json(&json!({ "address": address_of(kp).to_bech32m() }))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
    }
    let sealed = node.state.seal_block(false).unwrap();
    assert!(sealed.is_some());

    // 3. Check deterministic constant-product quote (sell 50 ZKO for USDC)
    let sell_amount = 50 * ZEK_PER_ZKO;
    let quote_sell: SwapQuoteResponse = client
        .get(format!(
            "{}/v1/swap/quote?pool=ZKO-USDC&token_in=ZKO&amount_in={}",
            node.base_url, sell_amount
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();

    let expected_fee = (sell_amount * 30) / 10_000;
    let amount_in_after_fee = sell_amount - expected_fee;
    let r_in: u128 = GENESIS_POOL_USDC_ZKO;
    let r_out: u128 = GENESIS_POOL_USDC_USDC;
    let expected_out =
        mul_div_u128(amount_in_after_fee, r_out, r_in + amount_in_after_fee).unwrap();
    assert_eq!(quote_sell.token_out, "USDC");
    assert_eq!(quote_sell.fee_amount, expected_fee.to_string());
    assert_eq!(quote_sell.amount_out, expected_out.to_string());
    assert_eq!(
        quote_sell.min_amount_out_1pct,
        ((expected_out * 99) / 100).to_string()
    );

    // 4. Rejections before valid swaps:
    // 4a. Slippage rejection (min_amount_out = expected_out + 1)
    let bad_slippage_env = sign_swap(
        &alice,
        SWAP_DOMAIN,
        "ZKO-USDC",
        "ZKO",
        sell_amount,
        expected_out + 1,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    let slippage_res = client
        .post(format!("{}/v1/swap/submit", node.base_url))
        .json(&json!({ "envelope": bad_slippage_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(slippage_res.status(), StatusCode::BAD_REQUEST);
    let slippage_err: Value = slippage_res.json().await.unwrap();
    assert!(slippage_err["error"].as_str().unwrap().contains("slippage"));

    // 4b. Tampered PQ signature on swap
    let mut tampered_swap = sign_swap(
        &alice,
        SWAP_DOMAIN,
        "ZKO-USDC",
        "ZKO",
        sell_amount,
        expected_out,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    tampered_swap.pq_sig[0] ^= 0xFF;
    let tampered_res = client
        .post(format!("{}/v1/swap/submit", node.base_url))
        .json(&json!({ "envelope": tampered_swap }))
        .send()
        .await
        .unwrap();
    assert_eq!(tampered_res.status(), StatusCode::BAD_REQUEST);

    // 4c. Wrong domain (TX_DOMAIN instead of SWAP_DOMAIN)
    let wrong_domain_swap = sign_swap(
        &alice,
        TX_DOMAIN,
        "ZKO-USDC",
        "ZKO",
        sell_amount,
        expected_out,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    let wrong_domain_res = client
        .post(format!("{}/v1/swap/submit", node.base_url))
        .json(&json!({ "envelope": wrong_domain_swap }))
        .send()
        .await
        .unwrap();
    assert_eq!(wrong_domain_res.status(), StatusCode::BAD_REQUEST);

    // 4d. Classical-only downgrade via JSON-RPC zekko_sendRawSwapTx
    let ed_only = AgileKeypair::from_master_seed(CryptoScheme::Ed25519, [0xE3; 32]).unwrap();
    let ed_swap = sign_swap(
        &ed_only,
        SWAP_DOMAIN,
        "ZKO-USDC",
        "ZKO",
        sell_amount,
        1,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    let rpc_downgrade: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 9,
            "method": "zekko_sendRawSwapTx",
            "params": [{ "envelope": ed_swap }]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(rpc_downgrade["error"]["message"]
        .as_str()
        .unwrap()
        .contains("post-quantum signature required"));

    // 4e. Signer mismatch on swap (Alice signs, claims Carol as `from`)
    let spoof_intent = SwapIntent {
        chain_id: CHAIN_ID.to_owned(),
        from: address_of(&carol).to_bech32m(),
        pool_id: "ZKO-USDC".to_owned(),
        token_in: "ZKO".to_owned(),
        amount_in: sell_amount.to_string(),
        min_amount_out: expected_out.to_string(),
        fee_zek: MIN_TX_FEE_ZEK.to_string(),
        nonce: 0,
        expires_at_unix: now_unix() + 300,
    };
    let spoof_env = alice
        .sign_envelope(SWAP_DOMAIN, &serde_json::to_vec(&spoof_intent).unwrap())
        .unwrap();
    let spoof_res = client
        .post(format!("{}/v1/swap/submit", node.base_url))
        .json(&json!({ "envelope": spoof_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(spoof_res.status(), StatusCode::BAD_REQUEST);

    // 4f. Expired swap intent
    let expired_swap = sign_swap(
        &alice,
        SWAP_DOMAIN,
        "ZKO-USDC",
        "ZKO",
        sell_amount,
        1,
        MIN_TX_FEE_ZEK,
        0,
        1,
    );
    let expired_res = client
        .post(format!("{}/v1/swap/submit", node.base_url))
        .json(&json!({ "envelope": expired_swap }))
        .send()
        .await
        .unwrap();
    assert_eq!(expired_res.status(), StatusCode::BAD_REQUEST);

    // 5. Execute Alice SELL swap (50 ZKO -> USDC) via POST /v1/swap/submit
    let alice_sell_env = sign_swap(
        &alice,
        SWAP_DOMAIN,
        "ZKO-USDC",
        "ZKO",
        sell_amount,
        expected_out,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    let sell_resp: SubmitSwapResponse = client
        .post(format!("{}/v1/swap/submit", node.base_url))
        .json(&json!({ "envelope": alice_sell_env }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(sell_resp.status, "pending");
    assert_eq!(sell_resp.quoted_amount_out, expected_out.to_string());

    node.state.seal_block(false).unwrap();

    // Verify Alice's updated balances & confirmed swap record
    let alice_after_sell: AddressSummary = client
        .get(format!(
            "{}/v1/address/{}",
            node.base_url,
            address_of(&alice).to_bech32m()
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(alice_after_sell.nonce, 1);
    assert_eq!(
        alice_after_sell.balances.zko,
        (FAUCET_DRIP_ZKO - sell_amount - MIN_TX_FEE_ZEK).to_string()
    );
    assert_eq!(
        alice_after_sell.balances.usdc,
        (FAUCET_DRIP_USDC + expected_out).to_string()
    );

    let sell_tx: TxRecord = client
        .get(format!("{}/v1/tx/{}", node.base_url, sell_resp.tx_id))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(sell_tx.status, "confirmed");
    assert_eq!(sell_tx.tx_type, "swap");
    assert!(sell_tx.pq_verified);
    assert!(verify_envelope(&sell_tx.envelope).is_ok());
    assert_eq!(
        sell_tx.swap_details.as_ref().unwrap().amount_out,
        expected_out.to_string()
    );

    // 6. Execute Carol BUY swap (200 USDC -> ZKO) via JSON-RPC zekko_sendRawSwapTx
    let buy_in = 200 * 1_000_000;
    let quote_buy: SwapQuoteResponse = client
        .get(format!(
            "{}/v1/swap/quote?pool=ZKO-USDC&token_in=USDC&amount_in={}",
            node.base_url, buy_in
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(quote_buy.token_out, "ZKO");
    let min_buy_out: u128 = quote_buy.min_amount_out_1pct.parse().unwrap();

    let carol_buy_env = sign_swap(
        &carol,
        SWAP_DOMAIN,
        "ZKO-USDC",
        "USDC",
        buy_in,
        min_buy_out,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    let rpc_buy: Value = client
        .post(format!("{}/rpc", node.base_url))
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 77,
            "method": "zekko_sendRawSwapTx",
            "params": [{ "envelope": carol_buy_env }]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(rpc_buy["error"].is_null(), "rpc buy error: {rpc_buy}");
    let buy_tx_id = rpc_buy["result"]["tx_id"].as_str().unwrap().to_owned();
    let expected_buy_out: u128 = quote_buy.amount_out.parse().unwrap();

    node.state.seal_block(false).unwrap();

    let carol_after_buy: AddressSummary = client
        .get(format!(
            "{}/v1/address/{}",
            node.base_url,
            address_of(&carol).to_bech32m()
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(carol_after_buy.nonce, 1);
    assert_eq!(
        carol_after_buy.balances.usdc,
        (FAUCET_DRIP_USDC - buy_in).to_string()
    );
    assert_eq!(
        carol_after_buy.balances.zko,
        (FAUCET_DRIP_ZKO + expected_buy_out - MIN_TX_FEE_ZEK).to_string()
    );

    let buy_tx: TxRecord = client
        .get(format!("{}/v1/tx/{}", node.base_url, buy_tx_id))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(buy_tx.status, "confirmed");
    assert_eq!(buy_tx.scheme, "hybrid-secp256k1-mldsa65");

    // Verify pool reserves & swap count updated after both swaps
    let pools_after: PoolsResponse = client
        .get(format!("{}/v1/pools", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let pool_after = pools_after
        .pools
        .iter()
        .find(|p| p.pool.pool_id == "ZKO-USDC")
        .unwrap();
    assert_eq!(pool_after.pool.swap_count, 2);
    assert_eq!(
        pool_after.pool.reserve_a,
        (r_in + sell_amount - expected_buy_out).to_string()
    );
    assert_eq!(
        pool_after.pool.reserve_b,
        (r_out - expected_out + buy_in).to_string()
    );

    // 6b. Execute Alice ZKO -> WBTC swap (10 ZKO) and verify nonce replay rejection
    let wbtc_quote: SwapQuoteResponse = client
        .get(format!(
            "{}/v1/swap/quote?pool=ZKO-WBTC&token_in=ZKO&amount_in={}",
            node.base_url,
            10 * ZEK_PER_ZKO
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(wbtc_quote.token_out, "WBTC");
    let expected_wbtc_out: u128 = wbtc_quote.amount_out.parse().unwrap();
    assert!(expected_wbtc_out > 0);

    // Wrong nonce (nonce 0 already consumed by Alice)
    let replay_swap = sign_swap(
        &alice,
        SWAP_DOMAIN,
        "ZKO-WBTC",
        "ZKO",
        10 * ZEK_PER_ZKO,
        1,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 300,
    );
    let replay_res = client
        .post(format!("{}/v1/swap/submit", node.base_url))
        .json(&json!({ "envelope": replay_swap }))
        .send()
        .await
        .unwrap();
    assert_eq!(replay_res.status(), StatusCode::BAD_REQUEST);

    let alice_wbtc_env = sign_swap(
        &alice,
        SWAP_DOMAIN,
        "ZKO-WBTC",
        "ZKO",
        10 * ZEK_PER_ZKO,
        expected_wbtc_out,
        MIN_TX_FEE_ZEK,
        1,
        now_unix() + 300,
    );
    let wbtc_submit = client
        .post(format!("{}/v1/swap/submit", node.base_url))
        .json(&json!({ "envelope": alice_wbtc_env }))
        .send()
        .await
        .unwrap();
    assert_eq!(wbtc_submit.status(), StatusCode::OK);
    node.state.seal_block(false).unwrap();

    let alice_after_wbtc: AddressSummary = client
        .get(format!(
            "{}/v1/address/{}",
            node.base_url,
            address_of(&alice).to_bech32m()
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(alice_after_wbtc.nonce, 2);
    assert_eq!(
        alice_after_wbtc.balances.wbtc,
        expected_wbtc_out.to_string()
    );

    // 7. Verify /metrics (Prometheus text + JSON via query & Accept header) and /v1/metrics
    let prom_resp = client
        .get(format!("{}/metrics", node.base_url))
        .send()
        .await
        .unwrap();
    assert_eq!(prom_resp.status(), StatusCode::OK);
    let prom_text = prom_resp.text().await.unwrap();
    assert!(prom_text.contains("# TYPE zekko_chain_height gauge"));
    assert!(prom_text.contains("zekko_chain_height 4"));
    assert!(prom_text.contains("zekko_pq_verified_txs 5"));
    assert!(prom_text.contains("zekko_pool_reserve{pool=\"ZKO-USDC\",asset=\"ZKO\"}"));
    assert!(prom_text.contains("zekko_pool_reserve{pool=\"ZKO-WBTC\",asset=\"WBTC\"}"));

    let json_metrics: NodeMetrics = client
        .get(format!("{}/metrics?format=json", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(json_metrics.height, 4);
    assert_eq!(json_metrics.pq_verified_txs, 5);
    assert_eq!(json_metrics.pools.len(), 2);

    let accept_json_metrics: NodeMetrics = client
        .get(format!("{}/metrics", node.base_url))
        .header("accept", "application/json")
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(accept_json_metrics.height, 4);

    let v1_metrics: NodeMetrics = client
        .get(format!("{}/v1/metrics", node.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(v1_metrics.height, json_metrics.height);

    node.stop().await;
}
