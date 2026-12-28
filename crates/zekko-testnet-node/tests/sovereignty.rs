// SPDX-License-Identifier: MIT OR Apache-2.0
//! S1 sovereignty acceptance tests:
//! 1. Live leader + verifying follower agree on exact BLAKE3 `state_root` after 1,005 blocks
//!    containing faucet, transfer, and AMM swap transactions (+ HTTP 409 write rejections on follower).
//! 2. Tamper rejections: flipped payload byte, wrong sealer key, and bad `prev_hash`.
//! 3. Restart stability: persistent `sealer.key`, stable faucet signer, zero divergence.
//! 4. Snapshot `export` -> `import` into a fresh `redb` (+ tampered snapshot rejection).
//! 5. Committed `genesis/zekko-testnet-2.json` validation.

#![deny(unsafe_code)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

use reqwest::StatusCode;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use tempfile::TempDir;
use tokio::net::TcpListener;
use tokio::sync::watch;
use zekko_crypto::agility::AgileKeypair;
use zekko_crypto::signer::{AuditedSigner, HybridSigner, InMemoryHybridSigner};
use zekko_testnet_node::{
    block_domain_for_chain, build_router_with_faucet_cooldown, export_snapshot,
    faucet_domain_for_chain, fetch_and_verify_genesis, import_snapshot, load_or_create_sealer_key,
    swap_domain_for_chain, sync_once, tx_domain_for_chain, BlockDetail, ChainInfo,
    FaucetDripResponse, GenesisConfig, GenesisResponse, GenesisSealer, NodeError, NodeState,
    SwapIntent, SyncBlocksResponse, TransferIntent, TxRecord, GENESIS_FAUCET_USDC,
    GENESIS_FAUCET_ZKO, GENESIS_POOL_USDC_USDC, GENESIS_POOL_USDC_ZKO, GENESIS_POOL_WBTC_WBTC,
    GENESIS_POOL_WBTC_ZKO, MIN_TX_FEE_ZEK, SEALER_KEY_FILENAME, TESTNET_2_CHAIN_ID,
};
use zekko_types::{Address, CryptoScheme, HybridEnvelope, ZEK_PER_ZKO};

struct TestServer {
    base_url: String,
    state: NodeState,
    shutdown_tx: watch::Sender<bool>,
    handle: tokio::task::JoinHandle<()>,
}

impl TestServer {
    async fn start(state: NodeState) -> Self {
        let app = build_router_with_faucet_cooldown(state.clone(), "http://localhost:3000", 0);
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral port");
        let addr = listener.local_addr().expect("local addr");
        let base_url = format!("http://{addr}");
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let handle = tokio::spawn(async move {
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
            handle,
        }
    }

    async fn stop(self) {
        let _ = self.shutdown_tx.send(true);
        let _ = self.handle.await;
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
fn sign_transfer_for_chain(
    chain_id: &str,
    kp: &AgileKeypair,
    to: &Address,
    asset: &str,
    amount: u128,
    fee_zek: u128,
    nonce: u64,
    expires_at_unix: u64,
) -> HybridEnvelope {
    let intent = TransferIntent {
        chain_id: chain_id.to_owned(),
        from: address_of(kp).to_bech32m(),
        to: to.to_bech32m(),
        asset: asset.to_owned(),
        amount: amount.to_string(),
        fee_zek: fee_zek.to_string(),
        nonce,
        expires_at_unix,
    };
    let payload = serde_json::to_vec(&intent).unwrap();
    kp.sign_envelope(&tx_domain_for_chain(chain_id), &payload)
        .unwrap()
}

#[allow(clippy::too_many_arguments)]
fn sign_swap_for_chain(
    chain_id: &str,
    kp: &AgileKeypair,
    pool_id: &str,
    token_in: &str,
    amount_in: u128,
    min_amount_out: u128,
    fee_zek: u128,
    nonce: u64,
    expires_at_unix: u64,
) -> HybridEnvelope {
    let intent = SwapIntent {
        chain_id: chain_id.to_owned(),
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
    kp.sign_envelope(&swap_domain_for_chain(chain_id), &payload)
        .unwrap()
}

fn sign_faucet_drip(
    chain_id: &str,
    signer: &AuditedSigner<InMemoryHybridSigner>,
    to: &Address,
    zko_amount: u128,
    usdc_amount: u128,
    seq: u64,
) -> HybridEnvelope {
    let payload = serde_json::to_vec(&json!({
        "chain_id": chain_id,
        "to": to.to_bech32m(),
        "amounts": {
            "ZKO": zko_amount.to_string(),
            "USDC": usdc_amount.to_string(),
        },
        "seq": seq,
        "timestamp_unix": now_unix(),
    }))
    .unwrap();
    signer
        .sign_envelope(&faucet_domain_for_chain(chain_id), &payload)
        .unwrap()
}

fn make_pinned_leader_genesis(data_dir: &Path) -> (GenesisConfig, GenesisSealer) {
    let (_kp, desc) = load_or_create_sealer_key(data_dir).unwrap();
    let genesis = GenesisConfig::testnet_2(Some(desc.clone()));
    (genesis, desc)
}

#[tokio::test]
async fn leader_and_follower_agree_after_1005_blocks_with_faucet_transfer_and_swap() {
    let leader_dir = TempDir::new().unwrap();
    let follower_dir = TempDir::new().unwrap();
    let (genesis, sealer_desc) = make_pinned_leader_genesis(leader_dir.path());
    let expected_hash = genesis.genesis_hash().unwrap();

    let leader_state =
        NodeState::open_with_genesis(leader_dir.path().join("testnet.redb"), genesis.clone())
            .unwrap();
    let leader = TestServer::start(leader_state).await;

    let client = reqwest::Client::new();

    // Follower fetches and verifies leader /v1/genesis before starting.
    let remote_genesis = fetch_and_verify_genesis(&client, &leader.base_url, Some(&genesis))
        .await
        .unwrap();
    assert_eq!(remote_genesis.genesis_hash().unwrap(), expected_hash);

    let genesis_resp: GenesisResponse = client
        .get(format!("{}/v1/genesis", leader.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(genesis_resp.genesis_hash, expected_hash);
    assert_eq!(genesis_resp.genesis.chain_id, TESTNET_2_CHAIN_ID);

    let follower_state = NodeState::open_follower(
        follower_dir.path().join("testnet.redb"),
        remote_genesis,
        &leader.base_url,
    )
    .unwrap();
    let follower = TestServer::start(follower_state).await;

    // Create deterministic test users.
    let alice =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0xA1; 32]).unwrap();
    let bob =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0xB2; 32]).unwrap();
    let carol =
        AgileKeypair::from_master_seed(CryptoScheme::HybridSecp256k1MlDsa65, [0xC3; 32]).unwrap();

    let alice_addr = address_of(&alice);
    let bob_addr = address_of(&bob);
    let carol_addr = address_of(&carol);

    let mut alice_nonce = 0u64;
    let mut bob_nonce = 0u64;
    let far_expiry = now_unix() + 3_600;
    let chain_id = TESTNET_2_CHAIN_ID;
    let sealer_signer = leader.state.sealer_signer().unwrap();

    // Block 1: fund Alice & Bob via faucet drips.
    let drip_a = sign_faucet_drip(
        chain_id,
        &sealer_signer,
        &alice_addr,
        1_000_000 * ZEK_PER_ZKO,
        5_000 * 1_000_000,
        1,
    );
    let drip_b = sign_faucet_drip(
        chain_id,
        &sealer_signer,
        &bob_addr,
        1_000_000 * ZEK_PER_ZKO,
        5_000 * 1_000_000,
        2,
    );
    leader
        .state
        .submit_faucet_drip(
            alice_addr,
            1_000_000 * ZEK_PER_ZKO,
            5_000 * 1_000_000,
            drip_a,
        )
        .unwrap();
    leader
        .state
        .submit_faucet_drip(bob_addr, 1_000_000 * ZEK_PER_ZKO, 5_000 * 1_000_000, drip_b)
        .unwrap();
    let b1 = leader.state.seal_block(false).unwrap().unwrap();
    assert_eq!(b1.summary.height, 1);
    assert_eq!(b1.summary.tx_count, 2);
    assert!(b1.summary.sealer_sig.is_some());
    assert_eq!(
        b1.summary.sealer_pubkey.as_deref(),
        Some(sealer_desc.to_pubkey_hex().unwrap().as_str())
    );

    // Seal blocks 2..=1005 with periodic real PQ-signed transfers, faucet drips, and AMM swaps.
    for h in 2u64..=1005 {
        match h {
            2 | 250 | 500 | 750 => {
                // Real hybrid ZKO transfer Alice -> Carol
                let env = sign_transfer_for_chain(
                    chain_id,
                    &alice,
                    &carol_addr,
                    "ZKO",
                    100 * ZEK_PER_ZKO,
                    MIN_TX_FEE_ZEK,
                    alice_nonce,
                    far_expiry,
                );
                alice_nonce += 1;
                leader.state.submit_hybrid_tx(env).unwrap();
            }
            3 | 300 | 600 | 900 => {
                // Real hybrid USDC transfer Bob -> Carol
                let env = sign_transfer_for_chain(
                    chain_id,
                    &bob,
                    &carol_addr,
                    "USDC",
                    100 * 1_000_000,
                    MIN_TX_FEE_ZEK,
                    bob_nonce,
                    far_expiry,
                );
                bob_nonce += 1;
                leader.state.submit_hybrid_tx(env).unwrap();
            }
            4 | 400 | 800 => {
                // Real hybrid AMM swap Alice: ZKO -> USDC
                let env = sign_swap_for_chain(
                    chain_id,
                    &alice,
                    "ZKO-USDC",
                    "ZKO",
                    10_000 * ZEK_PER_ZKO,
                    1,
                    MIN_TX_FEE_ZEK,
                    alice_nonce,
                    far_expiry,
                );
                alice_nonce += 1;
                zekko_testnet_node::verify_and_submit_swap(&leader.state, env).unwrap();
            }
            5 | 550 | 950 => {
                // Real hybrid AMM swap Bob: USDC -> ZKO
                let env = sign_swap_for_chain(
                    chain_id,
                    &bob,
                    "ZKO-USDC",
                    "USDC",
                    500 * 1_000_000,
                    1,
                    MIN_TX_FEE_ZEK,
                    bob_nonce,
                    far_expiry,
                );
                bob_nonce += 1;
                zekko_testnet_node::verify_and_submit_swap(&leader.state, env).unwrap();
            }
            1005 => {
                // Final block carries another faucet drip to Carol
                let drip = sign_faucet_drip(
                    chain_id,
                    &sealer_signer,
                    &carol_addr,
                    1_000_000 * ZEK_PER_ZKO,
                    5_000 * 1_000_000,
                    3,
                );
                leader
                    .state
                    .submit_faucet_drip(
                        carol_addr,
                        1_000_000 * ZEK_PER_ZKO,
                        5_000 * 1_000_000,
                        drip,
                    )
                    .unwrap();
            }
            _ => {}
        }
        leader.state.seal_block(true).unwrap().unwrap();
    }

    // Sync follower completely over HTTP /v1/sync/blocks in batches of 100.
    loop {
        let applied = sync_once(&follower.state, &client, &leader.base_url, 100)
            .await
            .unwrap();
        if applied == 0 {
            break;
        }
    }

    let leader_info: ChainInfo = client
        .get(format!("{}/v1/info", leader.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let follower_info: ChainInfo = client
        .get(format!("{}/v1/info", follower.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();

    assert_eq!(leader_info.height, 1005);
    assert_eq!(follower_info.height, 1005);
    assert_eq!(leader_info.role, "leader");
    assert_eq!(follower_info.role, "follower");
    assert_eq!(
        follower_info.follow_url.as_deref(),
        Some(leader.base_url.as_str())
    );
    assert_eq!(leader_info.genesis_hash, follower_info.genesis_hash);
    assert_eq!(leader_info.state_root, follower_info.state_root);
    assert_eq!(leader_info.total_txs, follower_info.total_txs);
    assert_eq!(leader_info.pq_verified_txs, follower_info.pq_verified_txs);
    assert_eq!(leader_info.total_issued_zek, follower_info.total_issued_zek);
    assert_eq!(
        leader_info.faucet_treasury_zek,
        follower_info.faucet_treasury_zek
    );
    assert!(leader_info.total_txs >= 17);

    // Compare tip block hashes & pools & user balances.
    let leader_tip = leader.state.block_by_height(1005).unwrap();
    let follower_tip = follower.state.block_by_height(1005).unwrap();
    assert_eq!(leader_tip.summary.hash, follower_tip.summary.hash);
    assert_eq!(
        leader_tip.summary.state_root,
        follower_tip.summary.state_root
    );
    assert_eq!(
        leader.state.list_pools().unwrap(),
        follower.state.list_pools().unwrap()
    );
    for addr in [alice_addr, bob_addr, carol_addr] {
        let s = addr.to_bech32m();
        let l = leader.state.address_summary(&s).unwrap();
        let f = follower.state.address_summary(&s).unwrap();
        assert_eq!(l.nonce, f.nonce);
        assert_eq!(l.balances, f.balances);
    }

    // Verify follower exposes signed blocks on /v1/blocks/:height and /v1/blocks.
    let fetched_block: BlockDetail = client
        .get(format!("{}/v1/blocks/4", follower.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(fetched_block.summary.height, 4);
    assert!(fetched_block.summary.sealer_sig.is_some());
    assert!(fetched_block.summary.sealer_pubkey.is_some());

    // Verify follower rejects all POST writes with HTTP 409 pointing at leader URL.
    let dummy_tx = sign_transfer_for_chain(
        chain_id,
        &alice,
        &bob_addr,
        "ZKO",
        ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        alice_nonce,
        far_expiry,
    );
    let r_tx = client
        .post(format!("{}/v1/tx/submit", follower.base_url))
        .json(&json!({ "envelope": dummy_tx }))
        .send()
        .await
        .unwrap();
    assert_eq!(r_tx.status(), StatusCode::CONFLICT);
    let body_tx: Value = r_tx.json().await.unwrap();
    assert_eq!(body_tx["leader_url"], leader.base_url);

    let r_faucet = client
        .post(format!("{}/v1/faucet", follower.base_url))
        .json(&json!({ "address": carol_addr.to_bech32m() }))
        .send()
        .await
        .unwrap();
    assert_eq!(r_faucet.status(), StatusCode::CONFLICT);
    let body_faucet: Value = r_faucet.json().await.unwrap();
    assert_eq!(body_faucet["leader_url"], leader.base_url);

    let dummy_swap = sign_swap_for_chain(
        chain_id,
        &alice,
        "ZKO-USDC",
        "ZKO",
        ZEK_PER_ZKO,
        1,
        MIN_TX_FEE_ZEK,
        alice_nonce,
        far_expiry,
    );
    let r_swap = client
        .post(format!("{}/v1/swap/submit", follower.base_url))
        .json(&json!({ "envelope": dummy_swap }))
        .send()
        .await
        .unwrap();
    assert_eq!(r_swap.status(), StatusCode::CONFLICT);
    let body_swap: Value = r_swap.json().await.unwrap();
    assert_eq!(body_swap["leader_url"], leader.base_url);

    // Even with an empty/invalid payload `{}` a follower MUST return HTTP 409 Conflict
    // (NOT 422 Unprocessable Entity) pointing at the leader URL.
    for path in ["/v1/tx/submit", "/v1/swap/submit", "/v1/faucet"] {
        let r_empty = client
            .post(format!("{}{path}", follower.base_url))
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(
            r_empty.status(),
            StatusCode::CONFLICT,
            "expected 409 before body validation for {path}"
        );
        let body_empty: Value = r_empty.json().await.unwrap();
        assert_eq!(body_empty["leader_url"], leader.base_url);
    }

    // JSON-RPC write rejected with -32005 pointing at leader.
    let rpc_resp: Value = client
        .post(format!("{}/rpc", follower.base_url))
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "zekko_requestFaucet",
            "params": [carol_addr.to_bech32m()]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(rpc_resp["error"]["code"], -32005);
    assert_eq!(rpc_resp["error"]["data"]["leader_url"], leader.base_url);

    follower.stop().await;
    leader.stop().await;
}

#[tokio::test]
async fn follower_rejects_tampered_payload_wrong_sealer_and_bad_prev_hash() {
    let leader_dir = TempDir::new().unwrap();
    let follower_dir = TempDir::new().unwrap();
    let (genesis, _desc) = make_pinned_leader_genesis(leader_dir.path());

    let leader =
        NodeState::open_with_genesis(leader_dir.path().join("testnet.redb"), genesis.clone())
            .unwrap();
    let follower = NodeState::open_follower(
        follower_dir.path().join("testnet.redb"),
        genesis,
        "http://leader.invalid",
    )
    .unwrap();

    // Apply signed genesis block 0.
    let block0 = leader.block_by_height(0).unwrap();
    follower.apply_genesis_block(&block0).unwrap();

    // Produce block 1 with a real faucet tx.
    let alice =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x51; 32]).unwrap();
    let sealer_signer = leader.sealer_signer().unwrap();
    let drip = sign_faucet_drip(
        TESTNET_2_CHAIN_ID,
        &sealer_signer,
        &address_of(&alice),
        1_000_000 * ZEK_PER_ZKO,
        5_000 * 1_000_000,
        1,
    );
    leader
        .submit_faucet_drip(
            address_of(&alice),
            1_000_000 * ZEK_PER_ZKO,
            5_000 * 1_000_000,
            drip,
        )
        .unwrap();
    let block1 = leader.seal_block(false).unwrap().unwrap();
    let pre_info = follower.chain_info().unwrap();
    assert_eq!(pre_info.height, 0);

    // (a) Flipped byte in tx payload.
    let mut bad_payload = block1.clone();
    bad_payload.txs[0].envelope.payload[0] ^= 0xFF;
    let err_a = follower.apply_verified_block(&bad_payload).unwrap_err();
    assert!(
        matches!(err_a, NodeError::VerificationFailed(_)),
        "expected VerificationFailed, got {err_a:?}"
    );
    assert_eq!(follower.chain_info().unwrap().height, 0);
    assert_eq!(
        follower.chain_info().unwrap().state_root,
        pre_info.state_root
    );

    // (b) Valid ML-DSA-65 signature from WRONG sealer key.
    let attacker_kp =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0xEE; 32]).unwrap();
    let attacker_desc = GenesisSealer::from_keypair(&attacker_kp);
    let mut bad_sealer = block1.clone();
    bad_sealer.summary.sealer_pubkey = Some(attacker_desc.to_pubkey_hex().unwrap());
    bad_sealer.summary.sealer_sig = Some(
        attacker_kp
            .sign_envelope(
                &block_domain_for_chain(TESTNET_2_CHAIN_ID),
                bad_sealer.summary.hash.as_bytes(),
            )
            .unwrap(),
    );
    let err_b = follower.apply_verified_block(&bad_sealer).unwrap_err();
    assert!(
        matches!(err_b, NodeError::VerificationFailed(_)),
        "expected VerificationFailed, got {err_b:?}"
    );
    assert_eq!(follower.chain_info().unwrap().height, 0);

    // (c) Bad prev_hash (even if signed by the REAL sealer key).
    let mut bad_prev = block1.clone();
    bad_prev.summary.prev_hash = "ab".repeat(32);
    bad_prev.summary.sealer_sig = Some(
        sealer_signer
            .sign_envelope(
                &block_domain_for_chain(TESTNET_2_CHAIN_ID),
                bad_prev.summary.hash.as_bytes(),
            )
            .unwrap(),
    );
    let err_c = follower.apply_verified_block(&bad_prev).unwrap_err();
    assert!(
        matches!(err_c, NodeError::VerificationFailed(_)),
        "expected VerificationFailed, got {err_c:?}"
    );
    assert_eq!(follower.chain_info().unwrap().height, 0);
    assert_eq!(
        follower.chain_info().unwrap().state_root,
        pre_info.state_root
    );

    // Genuine unmodified block 1 still applies cleanly afterward!
    follower.apply_verified_block(&block1).unwrap();
    assert_eq!(follower.chain_info().unwrap().height, 1);
    assert_eq!(
        follower.chain_info().unwrap().state_root,
        block1.summary.state_root
    );
}

#[tokio::test]
async fn restart_preserves_sealer_key_faucet_signer_and_continues_without_divergence() {
    let leader_dir = TempDir::new().unwrap();
    let follower_dir = TempDir::new().unwrap();
    let (genesis, _desc) = make_pinned_leader_genesis(leader_dir.path());
    let key_path = leader_dir.path().join(SEALER_KEY_FILENAME);
    let initial_key_bytes = fs::read(&key_path).unwrap();

    let client = reqwest::Client::new();
    let alice =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x71; 32]).unwrap();
    let bob =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x72; 32]).unwrap();

    // Run 1: leader seals block 1 (faucet) + follower syncs.
    let (pre_block_pk, pre_faucet_pk) = {
        let leader_state =
            NodeState::open_with_genesis(leader_dir.path().join("testnet.redb"), genesis.clone())
                .unwrap();
        let leader = TestServer::start(leader_state).await;
        let follower_state = NodeState::open_follower(
            follower_dir.path().join("testnet.redb"),
            genesis.clone(),
            &leader.base_url,
        )
        .unwrap();

        let drip: FaucetDripResponse = client
            .post(format!("{}/v1/faucet", leader.base_url))
            .json(&json!({ "address": address_of(&alice).to_bech32m() }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let b1 = leader.state.seal_block(false).unwrap().unwrap();
        let tx_rec: TxRecord = leader.state.get_tx(&drip.tx_id).unwrap();
        assert_eq!(
            sync_once(&follower_state, &client, &leader.base_url, 50)
                .await
                .unwrap(),
            2
        );
        assert_eq!(
            leader.state.chain_info().unwrap().state_root,
            follower_state.chain_info().unwrap().state_root
        );

        let block_pk = b1.summary.sealer_pubkey.unwrap();
        let faucet_pk = (tx_rec.envelope.classical_pk, tx_rec.envelope.pq_pk);
        leader.stop().await;
        (block_pk, faucet_pk)
    };

    // Confirm sealer.key bytes unchanged on disk.
    assert_eq!(fs::read(&key_path).unwrap(), initial_key_bytes);

    // Run 2: restart both leader and follower from same data dirs.
    let leader_state2 =
        NodeState::open_with_genesis(leader_dir.path().join("testnet.redb"), genesis.clone())
            .unwrap();
    let leader2 = TestServer::start(leader_state2).await;
    let follower_state2 = NodeState::open_follower(
        follower_dir.path().join("testnet.redb"),
        genesis,
        &leader2.base_url,
    )
    .unwrap();

    // Faucet drip after restart MUST use the exact same persistent signer keypair!
    let drip2: FaucetDripResponse = client
        .post(format!("{}/v1/faucet", leader2.base_url))
        .json(&json!({ "address": address_of(&bob).to_bech32m() }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let b2 = leader2.state.seal_block(false).unwrap().unwrap();
    let tx_rec2 = leader2.state.get_tx(&drip2.tx_id).unwrap();
    assert_eq!(b2.summary.height, 2);
    assert_eq!(
        b2.summary.sealer_pubkey.as_deref(),
        Some(pre_block_pk.as_str())
    );
    assert_eq!(
        (tx_rec2.envelope.classical_pk, tx_rec2.envelope.pq_pk),
        pre_faucet_pk
    );

    assert_eq!(
        sync_once(&follower_state2, &client, &leader2.base_url, 50)
            .await
            .unwrap(),
        1
    );
    let page: SyncBlocksResponse = client
        .get(format!(
            "{}/v1/sync/blocks?from=0&limit=10",
            leader2.base_url
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(page.blocks.len(), 3);
    assert_eq!(
        leader2.state.chain_info().unwrap().state_root,
        follower_state2.chain_info().unwrap().state_root
    );
    assert_eq!(
        leader2.state.chain_info().unwrap().height,
        follower_state2.chain_info().unwrap().height
    );

    leader2.stop().await;
}

#[tokio::test]
async fn snapshot_export_and_import_reproduces_identical_state_and_rejects_tamper() {
    let leader_dir = TempDir::new().unwrap();
    let snap_dir = TempDir::new().unwrap();
    let import_dir = TempDir::new().unwrap();
    let bad_import_dir = TempDir::new().unwrap();
    let (genesis, _desc) = make_pinned_leader_genesis(leader_dir.path());

    let leader =
        NodeState::open_with_genesis(leader_dir.path().join("testnet.redb"), genesis.clone())
            .unwrap();
    let alice =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x91; 32]).unwrap();
    let bob =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x92; 32]).unwrap();
    let sealer_signer = leader.sealer_signer().unwrap();

    let drip = sign_faucet_drip(
        TESTNET_2_CHAIN_ID,
        &sealer_signer,
        &address_of(&alice),
        1_000_000 * ZEK_PER_ZKO,
        5_000 * 1_000_000,
        1,
    );
    leader
        .submit_faucet_drip(
            address_of(&alice),
            1_000_000 * ZEK_PER_ZKO,
            5_000 * 1_000_000,
            drip,
        )
        .unwrap();
    leader.seal_block(false).unwrap().unwrap();

    let xfer = sign_transfer_for_chain(
        TESTNET_2_CHAIN_ID,
        &alice,
        &address_of(&bob),
        "ZKO",
        500 * ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 3_600,
    );
    leader.submit_hybrid_tx(xfer).unwrap();
    leader.seal_block(false).unwrap().unwrap();

    let swap = sign_swap_for_chain(
        TESTNET_2_CHAIN_ID,
        &alice,
        "ZKO-USDC",
        "ZKO",
        10_000 * ZEK_PER_ZKO,
        1,
        MIN_TX_FEE_ZEK,
        1,
        now_unix() + 3_600,
    );
    zekko_testnet_node::verify_and_submit_swap(&leader, swap).unwrap();
    leader.seal_block(false).unwrap().unwrap();

    let snap_path = snap_dir.path().join("chain.jsonl");
    let exported = export_snapshot(&leader, &snap_path).unwrap();
    assert_eq!(exported.height, 3);
    assert_eq!(exported.total_txs, 3);

    let imported = import_snapshot(import_dir.path(), &snap_path).unwrap();
    assert_eq!(imported.genesis_hash, exported.genesis_hash);
    assert_eq!(imported.height, exported.height);
    assert_eq!(imported.total_txs, exported.total_txs);
    assert_eq!(imported.state_root, exported.state_root);
    assert_eq!(imported.tip_hash, exported.tip_hash);

    // Reopen imported DB and confirm full query parity.
    let reopened =
        NodeState::open_follower(import_dir.path().join("testnet.redb"), genesis, "http://x")
            .unwrap();
    assert_eq!(
        reopened.chain_info().unwrap().state_root,
        leader.chain_info().unwrap().state_root
    );
    assert_eq!(
        reopened
            .address_summary(&address_of(&bob).to_bech32m())
            .unwrap()
            .balances,
        leader
            .address_summary(&address_of(&bob).to_bech32m())
            .unwrap()
            .balances
    );

    // Tamper with a snapshot line and ensure import fails cleanly without creating testnet.redb.
    let raw = fs::read_to_string(&snap_path).unwrap();
    let tampered = raw.replacen("500000000000000000000", "500000000000000000001", 1);
    assert_ne!(raw, tampered);
    let bad_snap = snap_dir.path().join("bad.jsonl");
    fs::write(&bad_snap, tampered).unwrap();
    let err = import_snapshot(bad_import_dir.path(), &bad_snap).unwrap_err();
    assert!(matches!(err, NodeError::VerificationFailed(_)));
    assert!(!bad_import_dir.path().join("testnet.redb").exists());
}

#[test]
fn committed_genesis_testnet_2_json_is_valid() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../genesis/zekko-testnet-2.json");
    let cfg = GenesisConfig::load_from_path(&path).expect("load genesis/zekko-testnet-2.json");
    assert_eq!(cfg.chain_id, TESTNET_2_CHAIN_ID);
    assert_eq!(cfg.faucet_treasury.zko, GENESIS_FAUCET_ZKO.to_string());
    assert_eq!(cfg.faucet_treasury.usdc, GENESIS_FAUCET_USDC.to_string());
    assert_eq!(cfg.pools.len(), 2);
    assert_eq!(cfg.pools[0].pool_id, "ZKO-USDC");
    assert_eq!(cfg.pools[0].reserve_a, GENESIS_POOL_USDC_ZKO.to_string());
    assert_eq!(cfg.pools[0].reserve_b, GENESIS_POOL_USDC_USDC.to_string());
    assert_eq!(cfg.pools[1].pool_id, "ZKO-WBTC");
    assert_eq!(cfg.pools[1].reserve_a, GENESIS_POOL_WBTC_ZKO.to_string());
    assert_eq!(cfg.pools[1].reserve_b, GENESIS_POOL_WBTC_WBTC.to_string());
    assert_eq!(cfg.genesis_hash().unwrap().len(), 64);
}

#[tokio::test]
async fn offline_follower_export_succeeds_without_sealer_key_and_reimports_cleanly() {
    let leader_dir = TempDir::new().unwrap();
    let follower_dir = TempDir::new().unwrap();
    let snap_dir = TempDir::new().unwrap();
    let import_dir = TempDir::new().unwrap();

    // Load canonical genesis/zekko-testnet-2.json (sealer_pubkey: null).
    let genesis_path =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../genesis/zekko-testnet-2.json");
    let genesis = GenesisConfig::load_from_path(&genesis_path).unwrap();

    let leader_state =
        NodeState::open_with_genesis(leader_dir.path().join("testnet.redb"), genesis.clone())
            .unwrap();
    let leader = TestServer::start(leader_state).await;

    let follower_db = follower_dir.path().join("testnet.redb");
    let follower_state =
        NodeState::open_follower(&follower_db, genesis.clone(), &leader.base_url).unwrap();
    assert!(
        !follower_dir.path().join(SEALER_KEY_FILENAME).exists(),
        "follower must not create sealer.key on open"
    );

    // Produce block 1 with a faucet drip and block 2 with a hybrid transfer.
    let alice =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0xD1; 32]).unwrap();
    let bob =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0xD2; 32]).unwrap();
    let sealer_signer = leader.state.sealer_signer().unwrap();

    let drip = sign_faucet_drip(
        TESTNET_2_CHAIN_ID,
        &sealer_signer,
        &address_of(&alice),
        1_000_000 * ZEK_PER_ZKO,
        5_000 * 1_000_000,
        1,
    );
    leader
        .state
        .submit_faucet_drip(
            address_of(&alice),
            1_000_000 * ZEK_PER_ZKO,
            5_000 * 1_000_000,
            drip,
        )
        .unwrap();
    leader.state.seal_block(false).unwrap().unwrap();

    let xfer = sign_transfer_for_chain(
        TESTNET_2_CHAIN_ID,
        &alice,
        &address_of(&bob),
        "ZKO",
        42 * ZEK_PER_ZKO,
        MIN_TX_FEE_ZEK,
        0,
        now_unix() + 3_600,
    );
    leader.state.submit_hybrid_tx(xfer).unwrap();
    leader.state.seal_block(false).unwrap().unwrap();

    let client = reqwest::Client::new();
    let applied = sync_once(&follower_state, &client, &leader.base_url, 50)
        .await
        .unwrap();
    assert_eq!(applied, 3);
    let expected_info = leader.state.chain_info().unwrap();

    // Stop both nodes so the follower database is completely offline.
    drop(follower_state);
    leader.stop().await;

    assert!(
        !follower_dir.path().join(SEALER_KEY_FILENAME).exists(),
        "follower must have NO sealer.key before offline export"
    );

    // Open offline follower DB strictly via open_for_export (no sealer.key created or checked).
    let export_state = NodeState::open_for_export(&follower_db, Some(genesis.clone())).unwrap();
    let snap_path = snap_dir.path().join("follower-offline.jsonl");
    let exported = export_snapshot(&export_state, &snap_path).unwrap();
    drop(export_state);

    assert!(
        !follower_dir.path().join(SEALER_KEY_FILENAME).exists(),
        "open_for_export must never create sealer.key on follower data dir"
    );
    assert_eq!(exported.chain_id, TESTNET_2_CHAIN_ID);
    assert_eq!(exported.height, expected_info.height);
    assert_eq!(exported.total_txs, expected_info.total_txs);
    assert_eq!(exported.state_root, expected_info.state_root);

    // Also works with genesis_override = None (reads stored genesis_json_v1).
    let export_state_auto = NodeState::open_for_export(&follower_db, None).unwrap();
    let snap_path_auto = snap_dir.path().join("follower-offline-auto.jsonl");
    let exported_auto = export_snapshot(&export_state_auto, &snap_path_auto).unwrap();
    drop(export_state_auto);
    assert_eq!(exported_auto, exported);

    // Fails closed if caller passes a mismatched genesis override.
    let wrong_genesis = GenesisConfig::testnet_1();
    let err = NodeState::open_for_export(&follower_db, Some(wrong_genesis)).unwrap_err();
    assert!(matches!(err, NodeError::VerificationFailed(_)));

    // Fails cleanly when database file does not exist (never creates an empty file).
    let missing_db = snap_dir.path().join("does-not-exist.redb");
    let err_missing = NodeState::open_for_export(&missing_db, None).unwrap_err();
    assert!(matches!(err_missing, NodeError::Storage(_)));
    assert!(!missing_db.exists());

    // Re-import offline follower snapshot into a fresh 3rd redb dir and verify exact parity.
    let imported = import_snapshot(import_dir.path(), &snap_path).unwrap();
    assert_eq!(imported.chain_id, exported.chain_id);
    assert_eq!(imported.genesis_hash, exported.genesis_hash);
    assert_eq!(imported.height, exported.height);
    assert_eq!(imported.total_txs, exported.total_txs);
    assert_eq!(imported.state_root, exported.state_root);
    assert_eq!(imported.tip_hash, exported.tip_hash);
}

#[tokio::test]
async fn follower_avg_block_time_matches_header_timestamp_spacing() {
    let leader_dir = TempDir::new().unwrap();
    let follower_dir = TempDir::new().unwrap();
    let (genesis, _desc) = make_pinned_leader_genesis(leader_dir.path());
    let genesis_ts = genesis.genesis_timestamp_unix;

    let leader =
        NodeState::open_with_genesis(leader_dir.path().join("testnet.redb"), genesis.clone())
            .unwrap();
    let follower = NodeState::open_follower(
        follower_dir.path().join("testnet.redb"),
        genesis,
        "http://leader.invalid",
    )
    .unwrap();

    let block0 = leader.block_by_height(0).unwrap();
    follower.apply_genesis_block(&block0).unwrap();

    let sealer_signer = leader.sealer_signer().unwrap();
    let block_domain = block_domain_for_chain(TESTNET_2_CHAIN_ID);
    let empty_txs_root = {
        let mut h = blake3::Hasher::new();
        h.update(b"ZEKKO_TXS_ROOT_v1");
        h.update(&0u64.to_le_bytes());
        hex::encode(h.finalize().as_bytes())
    };

    let mut prev_hash = block0.summary.hash.clone();
    for step in 1u64..=3 {
        let mut blk = leader.seal_block(true).unwrap().unwrap();
        let ts_unix = genesis_ts + step * 30;
        blk.summary.timestamp_unix = ts_unix;
        blk.summary.prev_hash = prev_hash.clone();
        let hash = {
            let mut h = blake3::Hasher::new();
            h.update(b"ZEKKO_BLOCK_HASH_v2");
            h.update(&blk.summary.height.to_le_bytes());
            h.update(blk.summary.prev_hash.as_bytes());
            h.update(blk.summary.state_root.as_bytes());
            h.update(empty_txs_root.as_bytes());
            h.update(&ts_unix.to_le_bytes());
            h.update(&0u64.to_le_bytes());
            hex::encode(h.finalize().as_bytes())
        };
        blk.summary.sealer_sig = Some(
            sealer_signer
                .sign_envelope(&block_domain, hash.as_bytes())
                .unwrap(),
        );
        blk.summary.hash = hash.clone();
        prev_hash = hash;

        follower.apply_verified_block(&blk).unwrap();
    }

    let info = follower.chain_info().unwrap();
    assert_eq!(info.height, 3);
    assert_eq!(info.avg_block_time_ms, 30_000);
}
