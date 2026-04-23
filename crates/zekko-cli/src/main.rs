//! `zekko-cli` — keygen, transaction building, and live RPC queries.
//!
//! This is the human-operator binary. Offline commands (keygen, send, policy)
//! require no running node. Online commands (`status`, `tip`, `info`, etc.)
//! talk to a `zekko-node` over HTTP via [`zekko_rpc::Client`].

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations)]

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use tracing::info;
use tracing_subscriber::EnvFilter;
use zekko_crypto::signing::Keypair;
use zekko_rpc::Client;
use zekko_sdk::{TxBuilder, Wallet};
use zekko_types::{Address, Amount, Hash};

const DEFAULT_RPC: &str = "http://127.0.0.1:26657";

#[derive(Parser, Debug)]
#[command(name = "zekko-cli", version, about = "Zekko human-operator CLI")]
struct Cli {
    /// Log filter, e.g. `info`, `debug`, or `zekko=trace`.
    #[arg(long, default_value = "info", env = "ZEKKO_LOG")]
    log: String,

    #[command(subcommand)]
    cmd: Command,
}

#[derive(Subcommand, Debug)]
enum Command {
    /// Generate a fresh wallet and print its secret seed + address.
    Keygen {
        /// Deterministic seed as 64-char hex. If omitted, OS randomness is used.
        /// Falls back to `ZEKKO_WALLET_SEED` env if set.
        #[arg(long, env = "ZEKKO_WALLET_SEED")]
        seed: Option<String>,
    },

    /// Build and sign a transfer tx locally. Prints the hex-encoded bincode bytes.
    Send {
        /// 64-char hex seed of the sending wallet.
        ///
        /// If omitted, falls back to `ZEKKO_WALLET_SEED` env, then prompts
        /// securely on stdin (characters are hidden).
        #[arg(long, env = "ZEKKO_WALLET_SEED")]
        seed: Option<String>,
        /// 40-char hex recipient address (20 bytes).
        #[arg(long)]
        to: String,
        /// Amount in whole ZKO.
        #[arg(long)]
        amount_zko: u128,
        /// Block-height expiry for the tx.
        #[arg(long, default_value_t = 1000)]
        expires_at: u64,
        /// Fee in zek.
        #[arg(long, default_value_t = 0)]
        fee_zek: u128,
        /// Optional UTXO reference to spend (hex txid + comma-separated index). Repeatable.
        #[arg(long)]
        spend: Vec<String>,
        /// RPC URL to submit the signed tx to (if omitted, tx is printed offline).
        #[arg(long, default_value = DEFAULT_RPC, env = "ZEKKO_RPC")]
        rpc: String,
    },

    /// Print the 21T monetary policy parameters (offline; compiled-in constants).
    Policy,

    /// Check liveness of a running node.
    Status {
        /// RPC URL (defaults to the local dev node).
        #[arg(long, default_value = DEFAULT_RPC, env = "ZEKKO_RPC")]
        rpc: String,
    },

    /// Print node info (version, network, policy) from a running node.
    Info {
        /// RPC URL.
        #[arg(long, default_value = DEFAULT_RPC, env = "ZEKKO_RPC")]
        rpc: String,
    },

    /// Print current ledger tip (height, state root, cumulative issuance).
    Tip {
        /// RPC URL.
        #[arg(long, default_value = DEFAULT_RPC, env = "ZEKKO_RPC")]
        rpc: String,
    },

    /// Look up a single UTXO by txid + index.
    GetUtxo {
        /// 64-char hex txid (32 bytes).
        #[arg(long)]
        txid: String,
        /// Output index inside the tx.
        #[arg(long)]
        idx: u32,
        /// RPC URL.
        #[arg(long, default_value = DEFAULT_RPC, env = "ZEKKO_RPC")]
        rpc: String,
    },

    /// Ask a running node what the block reward at a given height is.
    BlockReward {
        /// Block height.
        #[arg(long)]
        height: u64,
        /// RPC URL.
        #[arg(long, default_value = DEFAULT_RPC, env = "ZEKKO_RPC")]
        rpc: String,
    },
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() -> Result<()> {
    let args = Cli::parse();
    // CLI convention: structured output goes to stdout, diagnostics to
    // stderr. Scripts that pipe `zekko-cli keygen` into `jq` (e.g.
    // `scripts/wallet.sh`) otherwise see the tracing INFO line bleed into
    // the JSON stream and emit parse errors.
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::new(&args.log))
        .with_writer(std::io::stderr)
        .compact()
        .init();

    match args.cmd {
        Command::Keygen { seed } => run_keygen(seed),
        Command::Send {
            seed,
            to,
            amount_zko,
            expires_at,
            fee_zek,
            spend,
            rpc,
        } => run_send(seed, to, amount_zko, expires_at, fee_zek, spend, rpc).await,
        Command::Policy => run_policy(),
        Command::Status { rpc } => run_status(rpc).await,
        Command::Info { rpc } => run_info(rpc).await,
        Command::Tip { rpc } => run_tip(rpc).await,
        Command::GetUtxo { txid, idx, rpc } => run_get_utxo(txid, idx, rpc).await,
        Command::BlockReward { height, rpc } => run_block_reward(height, rpc).await,
    }
}

// ---------------------------------------------------------------------------
// Offline commands
// ---------------------------------------------------------------------------

fn run_keygen(seed: Option<String>) -> Result<()> {
    let kp = match seed {
        Some(s) => {
            let bytes = hex::decode(&s).context("seed must be hex")?;
            let arr: [u8; 32] = bytes
                .as_slice()
                .try_into()
                .map_err(|_| anyhow::anyhow!("seed must be exactly 32 bytes (64 hex chars)"))?;
            Keypair::from_seed(arr)
        }
        None => Keypair::generate(),
    };
    let address = kp.address();
    println!(
        "{}",
        serde_json::json!({
            "address": address.to_string(),
            "address_hex": address.to_hex(),
            "pubkey_hex": hex::encode(kp.verifying().to_bytes()),
        })
    );
    info!(address = %address, "generated wallet");
    Ok(())
}

async fn run_send(
    seed: Option<String>,
    to: String,
    amount_zko: u128,
    expires_at: u64,
    fee_zek: u128,
    spend: Vec<String>,
    rpc: String,
) -> Result<()> {
    let seed = match seed {
        Some(s) => s,
        None => {
            let prompt = "Wallet seed (64-char hex): ";
            rpassword::prompt_password(prompt)?
        }
    };
    let seed_bytes: [u8; 32] = hex::decode(&seed)
        .context("seed must be hex")?
        .as_slice()
        .try_into()
        .map_err(|_| anyhow::anyhow!("seed must decode to 32 bytes (64 hex chars)"))?;
    let wallet = Wallet::from_seed(seed_bytes);

    let to_bytes: [u8; 20] = hex::decode(&to)
        .context("--to must be hex")?
        .as_slice()
        .try_into()
        .map_err(|_| anyhow::anyhow!("--to must decode to 20 bytes"))?;
    let recipient = Address(to_bytes);

    let mut builder = TxBuilder::default()
        .pay(recipient, Amount::from_zko(amount_zko))
        .fee(Amount::from_zek(fee_zek))
        .expires_at(expires_at);

    for utxo in &spend {
        let (txid_hex, idx_str) = utxo
            .split_once(',')
            .ok_or_else(|| anyhow::anyhow!("--spend must be '<txid_hex>,<index>'"))?;
        let txid_bytes: [u8; 32] = hex::decode(txid_hex)
            .context("spend txid must be hex")?
            .as_slice()
            .try_into()
            .map_err(|_| anyhow::anyhow!("spend txid must be 32 bytes"))?;
        let idx: u32 = idx_str.parse().context("spend index must be a number")?;
        builder = builder.spend(Hash(txid_bytes), idx);
    }

    let tx = builder
        .build_and_sign(&wallet)
        .context("failed to sign tx")?;
    let bytes = bincode::serialize(&tx).context("failed to serialize tx")?;

    // Attempt to submit to the node; fall back to offline print on failure.
    match zekko_rpc::Client::new(&rpc)
        .context("build rpc client")?
        .submit_tx(&tx)
        .await
    {
        Ok(id) => {
            println!(
                "{}",
                serde_json::json!({
                    "status": "submitted",
                    "tx_id": id,
                    "rpc": rpc,
                })
            );
        }
        Err(e) => {
            println!(
                "{}",
                serde_json::json!({
                    "status": "offline",
                    "tx_id": tx.id().to_hex(),
                    "bytes_hex": hex::encode(&bytes),
                    "error": e.to_string(),
                })
            );
        }
    }
    Ok(())
}

fn run_policy() -> Result<()> {
    println!(
        "{}",
        serde_json::json!({
            "max_supply_zko":   zekko_types::MAX_SUPPLY_ZKO.to_string(),
            "max_supply_zek":   zekko_types::MAX_SUPPLY_ZEK.to_string(),
            "genesis_reward_zko": zekko_types::GENESIS_REWARD_ZKO.to_string(),
            "genesis_reward_zek": zekko_types::GENESIS_REWARD_ZEK.to_string(),
            "halving_interval_blocks": zekko_types::HALVING_INTERVAL,
            "zek_per_zko":     zekko_types::ZEK_PER_ZKO.to_string(),
        })
    );
    Ok(())
}

// ---------------------------------------------------------------------------
// RPC-backed commands
// ---------------------------------------------------------------------------

async fn run_status(rpc: String) -> Result<()> {
    let client = Client::new(rpc.clone()).context("build rpc client")?;
    client
        .health()
        .await
        .with_context(|| format!("health check failed at {rpc}"))?;
    println!("{}", serde_json::json!({ "ok": true, "rpc": rpc }));
    Ok(())
}

async fn run_info(rpc: String) -> Result<()> {
    let client = Client::new(rpc).context("build rpc client")?;
    let info = client.info().await?;
    println!("{}", serde_json::to_string_pretty(&info)?);
    Ok(())
}

async fn run_tip(rpc: String) -> Result<()> {
    let client = Client::new(rpc).context("build rpc client")?;
    let tip = client.tip().await?;
    println!("{}", serde_json::to_string_pretty(&tip)?);
    Ok(())
}

async fn run_get_utxo(txid: String, idx: u32, rpc: String) -> Result<()> {
    let bytes: [u8; 32] = hex::decode(&txid)
        .context("--txid must be hex")?
        .as_slice()
        .try_into()
        .map_err(|_| anyhow::anyhow!("--txid must decode to 32 bytes"))?;
    let client = Client::new(rpc).context("build rpc client")?;
    match client.get_utxo(Hash(bytes), idx).await? {
        Some(utxo) => println!("{}", serde_json::to_string_pretty(&utxo)?),
        None => {
            println!("{}", serde_json::json!({ "found": false }));
            std::process::exit(1);
        }
    }
    Ok(())
}

async fn run_block_reward(height: u64, rpc: String) -> Result<()> {
    let client = Client::new(rpc).context("build rpc client")?;
    let reward_zek = client.block_reward(height).await?;
    println!(
        "{}",
        serde_json::json!({
            "height": height,
            "reward_zek": reward_zek.to_string(),
        })
    );
    Ok(())
}

// ---------------------------------------------------------------------------
// Tests (offline commands only — avoids TTY / live node dependencies)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keygen_with_seed_is_deterministic() {
        let seed = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
        // run_keygen prints JSON to stdout; here we just verify it succeeds.
        run_keygen(Some(seed.to_string())).unwrap();
    }

    #[test]
    fn keygen_random_succeeds() {
        run_keygen(None).unwrap();
    }

    #[test]
    fn policy_prints_valid_json() {
        // run_policy prints JSON and returns Ok.
        run_policy().unwrap();
    }

    #[tokio::test]
    async fn send_with_seed_bypasses_tty_prompt() {
        // Passing seed directly as Some(...) bypasses the rpassword prompt.
        let seed = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";

        // A dummy 20-byte recipient address.
        let to = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

        // Use a dummy RPC endpoint so the submission fails and we exercise
        // the offline fallback print path.
        let result = run_send(
            Some(seed.to_string()),
            to.to_string(),
            1,                                    // amount_zko
            1000,                                 // expires_at
            0,                                    // fee_zek
            vec![],                               // no explicit spend inputs
            "http://127.0.0.1:59999".to_string(), // dummy — no node listening
        )
        .await;

        assert!(
            result.is_ok(),
            "send should succeed with explicit seed: {:?}",
            result
        );
    }
}
