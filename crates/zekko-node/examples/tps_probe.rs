//! `tps_probe` — Confirmed-TPS benchmark and CI gate.
//!
//! # What it does
//!
//! 1. Serially funds N sender wallets from the devnet faucet (one per block,
//!    avoids UTXO collision). Each sender gets exactly 1 ZKO.
//! 2. Fires N transfer RPC calls in parallel to a single sink address.
//! 3. Waits up to `HARD_TIMEOUT_SEC` seconds for all N txs to appear in any
//!    block (polls the sink balance every 200 ms).
//! 4. Computes:
//!    - `confirmed_tps = N / elapsed_sec`
//!    - `theoretical_ceiling = max_block_txs / block_time_sec`
//!    - Asserts `confirmed_tps >= GATE_FRACTION * theoretical_ceiling`.
//!
//! # Environment variables
//!
//! | Variable              | Default              | Description                                      |
//! |-----------------------|----------------------|--------------------------------------------------|
//! | `ZEKKO_RPC`           | `http://127.0.0.1:26657` | Node JSON-RPC endpoint                      |
//! | `TPS_SENDERS`         | `50`                 | Number of concurrent transfer senders            |
//! | `TPS_TIMEOUT_SEC`     | `120`                | Hard abort if not confirmed within this time     |
//! | `TPS_GATE_FRACTION`   | `0.70`               | Min fraction of ceiling required to pass         |
//! | `TPS_MAX_BLOCK_TXS`   | `1000`               | Must match `--max-block-txs` on the live node    |
//! | `TPS_BLOCK_TIME_MS`   | `500`                | Must match `--block-time-ms` on the live node    |
//!
//! # CI usage
//!
//! ```sh
//! # Start the devnet first, then:
//! cargo run --example tps_probe
//! # Non-zero exit code → CI build fails (regression detected).
//! ```

use anyhow::{bail, Context, Result};
use reqwest::Client;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tokio::time::sleep;

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

struct Cfg {
    rpc: String,
    senders: usize,
    timeout_sec: u64,
    gate_fraction: f64,
    max_block_txs: u64,
    block_time_ms: u64,
}

impl Cfg {
    fn from_env() -> Self {
        let rpc = std::env::var("ZEKKO_RPC").unwrap_or_else(|_| "http://127.0.0.1:26657".into());
        let senders = std::env::var("TPS_SENDERS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(50usize);
        let timeout_sec = std::env::var("TPS_TIMEOUT_SEC")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(120u64);
        let gate_fraction = std::env::var("TPS_GATE_FRACTION")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(0.70f64);
        let max_block_txs = std::env::var("TPS_MAX_BLOCK_TXS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(1000u64);
        let block_time_ms = std::env::var("TPS_BLOCK_TIME_MS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(500u64);
        Self {
            rpc,
            senders,
            timeout_sec,
            gate_fraction,
            max_block_txs,
            block_time_ms,
        }
    }

    fn theoretical_ceiling(&self) -> f64 {
        self.max_block_txs as f64 / (self.block_time_ms as f64 / 1000.0)
    }
}

// ---------------------------------------------------------------------------
// JSON-RPC helpers
// ---------------------------------------------------------------------------

async fn rpc(client: &Client, url: &str, method: &str, params: Value) -> Result<Value> {
    let body = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params,
    });
    let resp = client
        .post(url)
        .json(&body)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .with_context(|| format!("POST {url} method={method}"))?;
    let v: Value = resp
        .json()
        .await
        .with_context(|| format!("deserialize {method} response"))?;
    if let Some(err) = v.get("error") {
        bail!("RPC error from {method}: {err}");
    }
    Ok(v["result"].clone())
}

/// Returns balance in ZEK (u128).
async fn balance(client: &Client, url: &str, address: &str) -> Result<u128> {
    let r = rpc(client, url, "balance", json!({ "address": address })).await?;
    let raw = r["balance_zek"]
        .as_str()
        .context("balance_zek missing or not string")?;
    raw.parse::<u128>().context("balance_zek parse u128")
}

/// Derives a real `zk1` bech32m address + spending seed via `devnet_derive_address`.
/// Returns `(address, seed_hex)` so the caller can sign subsequent transfers.
async fn derive_address(client: &Client, url: &str, seed_hex: &str) -> Result<(String, String)> {
    let r = rpc(
        client,
        url,
        "devnet_derive_address",
        json!({ "seed_hex": seed_hex }),
    )
    .await?;
    let addr = r["address"]
        .as_str()
        .context("address missing")?
        .to_string();
    Ok((addr, seed_hex.to_string()))
}

/// Requests faucet drip. The RPC contract is `{ to, amount_zek }` where
/// `amount_zek` is a string (u128 doesn't fit in JSON number).
async fn faucet(client: &Client, url: &str, address: &str, amount_zek: u128) -> Result<()> {
    rpc(
        client,
        url,
        "devnet_faucet",
        json!({ "to": address, "amount_zek": amount_zek.to_string() }),
    )
    .await?;
    Ok(())
}

/// Submits a signed transfer. `seed_hex` is the spending key for `from`.
/// Returns tx id string.
async fn transfer(
    client: &Client,
    url: &str,
    from: &str,
    seed_hex: &str,
    to: &str,
    amount_zek: u128,
    fee_zek: u128,
) -> Result<String> {
    let r = rpc(
        client,
        url,
        "devnet_transfer",
        json!({
            "from": from,
            "to": to,
            "amount_zek": amount_zek.to_string(),
            "fee_zek": fee_zek.to_string(),
            "seed_hex": seed_hex,
        }),
    )
    .await?;
    let txid = r["tx_id"].as_str().context("tx_id missing")?.to_string();
    Ok(txid)
}

/// Polls `address` balance until it reaches `min_value` or the per-call
/// budget runs out. Returns `true` on success.
async fn wait_balance_at_least(
    client: &Client,
    url: &str,
    address: &str,
    min_value: u128,
    budget: Duration,
) -> bool {
    let deadline = Instant::now() + budget;
    while Instant::now() < deadline {
        if let Ok(bal) = balance(client, url, address).await {
            if bal >= min_value {
                return true;
            }
        }
        sleep(Duration::from_millis(200)).await;
    }
    false
}

// ---------------------------------------------------------------------------
// Probe entry point
// ---------------------------------------------------------------------------

#[tokio::main]
async fn main() -> Result<()> {
    let cfg = Cfg::from_env();
    let ceiling = cfg.theoretical_ceiling();
    let client = Client::new();

    println!("=== Zekko TPS Probe ===");
    println!("  RPC:               {}", cfg.rpc);
    println!("  Senders (N):       {}", cfg.senders);
    println!("  Hard timeout:      {}s", cfg.timeout_sec);
    println!(
        "  CI gate:           {:.0}% of ceiling",
        cfg.gate_fraction * 100.0
    );
    println!("  Theoretical ceil:  {:.2} confirmed TPS", ceiling);
    println!();

    // --- 0. Health check ---
    rpc(&client, &cfg.rpc, "health", json!({}))
        .await
        .context("node health check failed — is the devnet running?")?;
    println!("[0/4] Node is healthy.");

    // --- 1. Derive real bech32m senders + sink via `devnet_derive_address` ---
    // We use a per-run seed prefix so successive probe runs don't fight over
    // the same UTXOs (each sender gets a fresh address).
    let prefix = format!(
        "{:08x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    );
    let mut senders: Vec<(String, String)> = Vec::with_capacity(cfg.senders);
    for i in 0..cfg.senders {
        let seed = format!("{prefix}{:056x}", i);
        senders.push(derive_address(&client, &cfg.rpc, &seed).await?);
    }
    let (sink_addr, _sink_seed) = derive_address(
        &client,
        &cfg.rpc,
        &format!("{prefix}{:056x}", cfg.senders + 1),
    )
    .await?;
    let sink_balance_before = balance(&client, &cfg.rpc, &sink_addr).await.unwrap_or(0);

    // --- 2. Serially fund each sender from the faucet (one block per call) ---
    //
    // We fund each sender with `per_sender_zek = transfer_zek + fee_zek` so a
    // single transfer in phase 3 will fully drain the UTXO without leaving
    // change (keeps the math simple). One block per faucet call avoids UTXO
    // collisions on the faucet pool.
    let fee_zek: u128 = 1_000_000_000_000_000; // 0.001 ZKO (matches RPC min fee)
    let transfer_zek: u128 = 1_000_000_000_000_000; // 0.001 ZKO
    let per_sender_zek: u128 = transfer_zek + fee_zek;
    println!(
        "[1/4] Funding {} sender wallets (serial, 1 per block, {} ZEK each)…",
        cfg.senders, per_sender_zek
    );
    for (i, (addr, _seed)) in senders.iter().enumerate() {
        faucet(&client, &cfg.rpc, addr, per_sender_zek)
            .await
            .with_context(|| format!("faucet for sender {i}"))?;
        // Wait until the UTXO actually lands before issuing the next faucet
        // call (otherwise multiple parallel-block faucet calls collide on the
        // faucet's own UTXO and only one wins per block).
        if !wait_balance_at_least(
            &client,
            &cfg.rpc,
            addr,
            per_sender_zek,
            Duration::from_secs(15),
        )
        .await
        {
            bail!("sender {i} ({addr}) never funded within 15s");
        }
        if (i + 1) % 10 == 0 {
            println!("  … funded {}/{}", i + 1, cfg.senders);
        }
    }
    println!("[1/4] All senders funded.");

    // --- 3. Fire N transfers in parallel ---
    println!("[2/4] Firing {} parallel transfers…", cfg.senders);
    let t_start = Instant::now();

    let mut handles = Vec::with_capacity(cfg.senders);
    for (addr, seed) in &senders {
        let client_c = client.clone();
        let rpc_url = cfg.rpc.clone();
        let from = addr.clone();
        let from_seed = seed.clone();
        let to = sink_addr.clone();
        let handle = tokio::spawn(async move {
            transfer(
                &client_c,
                &rpc_url,
                &from,
                &from_seed,
                &to,
                transfer_zek,
                fee_zek,
            )
            .await
        });
        handles.push(handle);
    }

    let results: Vec<Result<String>> = futures::future::join_all(handles)
        .await
        .into_iter()
        .map(|r| r.context("task join").and_then(|inner| inner))
        .collect();

    let submit_elapsed = t_start.elapsed();
    let submitted = results.iter().filter(|r| r.is_ok()).count();
    let submit_rps = submitted as f64 / submit_elapsed.as_secs_f64();
    println!(
        "[2/4] Submitted {}/{} in {:.2}s ({:.2} submit RPS)",
        submitted,
        cfg.senders,
        submit_elapsed.as_secs_f64(),
        submit_rps,
    );
    if submitted == 0 {
        bail!("All transfer submissions failed — cannot measure TPS.");
    }

    // --- 4. Poll until sink balance reflects all submitted transfers ---
    println!("[3/4] Waiting for {} txs to confirm…", submitted);
    let deadline = Instant::now() + Duration::from_secs(cfg.timeout_sec);
    let expected_delta = (submitted as u128) * transfer_zek;
    let t_fire = Instant::now();

    loop {
        if Instant::now() > deadline {
            bail!(
                "Timeout: not all txs confirmed within {}s.",
                cfg.timeout_sec
            );
        }
        let current = balance(&client, &cfg.rpc, &sink_addr).await.unwrap_or(0);
        let confirmed = current.saturating_sub(sink_balance_before) / transfer_zek;
        if current >= sink_balance_before + expected_delta {
            let elapsed = t_fire.elapsed();
            let confirmed_tps = submitted as f64 / elapsed.as_secs_f64();
            println!(
                "[3/4] All {} txs confirmed in {:.3}s.",
                submitted,
                elapsed.as_secs_f64()
            );
            println!();
            println!("=== Results ===");
            println!("  Submit RPS:         {:.2}", submit_rps);
            println!("  Confirmed TPS:      {:.2}", confirmed_tps);
            println!("  Theoretical ceil:   {:.2}", ceiling);
            println!(
                "  Utilisation:        {:.1}%",
                (confirmed_tps / ceiling) * 100.0
            );
            println!(
                "  CI gate ({:.0}%):     {}",
                cfg.gate_fraction * 100.0,
                if confirmed_tps >= cfg.gate_fraction * ceiling {
                    "PASS ✓"
                } else {
                    "FAIL ✗"
                }
            );
            println!();
            // --- 5. CI gate ---
            let min_required = cfg.gate_fraction * ceiling;
            if confirmed_tps < min_required {
                bail!(
                    "TPS REGRESSION: confirmed={:.2} < required={:.2} ({:.0}% of {:.2} ceiling). \
                     Investigate mempool drain, block propagation, or UTXO lookup.",
                    confirmed_tps,
                    min_required,
                    cfg.gate_fraction * 100.0,
                    ceiling,
                );
            }
            println!("Probe complete. ✓");
            return Ok(());
        }
        println!(
            "  … {}/{} confirmed (sink +{})",
            confirmed,
            submitted,
            current.saturating_sub(sink_balance_before)
        );
        sleep(Duration::from_millis(200)).await;
    }
}
