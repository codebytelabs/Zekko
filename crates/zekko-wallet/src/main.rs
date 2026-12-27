// SPDX-License-Identifier: MIT OR Apache-2.0
//! `zekko-wallet` CLI entry point: keystore creation/restoration, balance queries,
//! faucet requests, air-gapped offline signing, verification, and broadcasting.

#![deny(unsafe_code)]

use clap::{Parser, Subcommand};
use std::fs;
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::{SystemTime, UNIX_EPOCH};
use zekko_wallet::amounts::{format_base_unit_str, parse_amount, Asset};
use zekko_wallet::error::WalletError;
use zekko_wallet::keystore::{read_keystore_metadata, Keystore};
use zekko_wallet::mnemonic::{
    derive_address, derive_keypair_from_seed, generate_seed, mnemonic_to_seed, parse_scheme,
    parse_seed_hex, seed_to_mnemonic, DEFAULT_SCHEME_NAME,
};
use zekko_wallet::rpc::{WalletRpcClient, DEFAULT_RPC_URL};
use zekko_wallet::tx::{
    parse_signed_tx_envelope, sign_transfer_offline, verify_signed_tx_json, DEFAULT_CHAIN_ID,
    DEFAULT_TTL_SECS,
};
use zeroize::Zeroizing;

#[derive(Debug, Parser)]
#[command(
    name = "zekko-wallet",
    version,
    about = "Standalone post-quantum wallet CLI and air-gapped offline cold signer for Zekko"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Generate a new wallet with 24 BIP-39 recovery words and save an encrypted keystore (0600).
    New {
        /// Destination keystore JSON path.
        #[arg(long, default_value = "zekko-keystore-v1.json")]
        out: PathBuf,
        /// Signature scheme: standard (default), max, or secp256k1.
        #[arg(long, default_value = DEFAULT_SCHEME_NAME)]
        scheme: String,
        /// Environment variable containing the wallet password (prompts without echo if omitted).
        #[arg(long)]
        password_env: Option<String>,
    },
    /// Restore a wallet from 24 BIP-39 recovery words (or legacy 64-hex seed) into an encrypted keystore.
    Restore {
        /// Destination keystore JSON path.
        #[arg(long, default_value = "zekko-keystore-v1.json")]
        out: PathBuf,
        /// Signature scheme: standard (default), max, or secp256k1.
        #[arg(long, default_value = DEFAULT_SCHEME_NAME)]
        scheme: String,
        /// Environment variable containing the 24-word recovery phrase.
        #[arg(long, conflicts_with = "seed_hex_env")]
        mnemonic_env: Option<String>,
        /// Environment variable containing a legacy 64-char hex seed (32 bytes).
        #[arg(long, conflicts_with = "mnemonic_env")]
        seed_hex_env: Option<String>,
        /// Environment variable containing the wallet password (prompts without echo if omitted).
        #[arg(long)]
        password_env: Option<String>,
    },
    /// Print the wallet zk1... address and scheme WITHOUT requiring the password.
    Address {
        /// Path to the encrypted keystore JSON file.
        #[arg(long)]
        keystore: PathBuf,
    },
    /// Query ZKO / USDC / WBTC balances and nonce from an RPC node.
    Balance {
        /// Path to the encrypted keystore JSON file.
        #[arg(long)]
        keystore: Option<PathBuf>,
        /// Explicit zk1... address to query (overrides --keystore).
        #[arg(long)]
        address: Option<String>,
        /// Node RPC base URL.
        #[arg(long, env = "ZEKKO_RPC_URL", default_value = DEFAULT_RPC_URL)]
        rpc: String,
    },
    /// Request a testnet faucet drip via POST /v1/faucet.
    Faucet {
        /// Path to the encrypted keystore JSON file.
        #[arg(long)]
        keystore: PathBuf,
        /// Node RPC base URL.
        #[arg(long, env = "ZEKKO_RPC_URL", default_value = DEFAULT_RPC_URL)]
        rpc: String,
    },
    /// Sign a transfer 100% offline (air-gapped, zero network calls).
    Sign {
        /// Required confirmation flag ensuring strictly offline signing.
        #[arg(long, required = true)]
        offline: bool,
        /// Path to the encrypted keystore JSON file.
        #[arg(long)]
        keystore: PathBuf,
        /// Recipient zk1... Bech32m address.
        #[arg(long)]
        to: String,
        /// Human-readable transfer amount (e.g. 10.5).
        #[arg(long)]
        amount: String,
        /// Sender account nonce.
        #[arg(long)]
        nonce: u64,
        /// Asset symbol: ZKO, USDC, or WBTC.
        #[arg(long, default_value = "ZKO")]
        asset: String,
        /// Transaction fee in ZKO (minimum 0.001 ZKO).
        #[arg(long, default_value = "0.001")]
        fee: String,
        /// Target chain identifier.
        #[arg(long, default_value = DEFAULT_CHAIN_ID)]
        chain_id: String,
        /// Expiration TTL in seconds from now.
        #[arg(long, default_value_t = DEFAULT_TTL_SECS)]
        ttl_secs: u64,
        /// Output path for the signed transaction JSON file.
        #[arg(long, default_value = "signed-tx.json")]
        out: PathBuf,
        /// Environment variable containing the wallet password (prompts without echo if omitted).
        #[arg(long)]
        password_env: Option<String>,
    },
    /// Broadcast a previously signed transaction JSON file to POST /v1/tx/submit.
    Broadcast {
        /// Input signed transaction JSON file.
        #[arg(long = "in")]
        input: PathBuf,
        /// Node RPC base URL.
        #[arg(long, env = "ZEKKO_RPC_URL", default_value = DEFAULT_RPC_URL)]
        rpc: String,
    },
    /// Fetch live nonce + chain_id, sign locally, and broadcast to an RPC node.
    Send {
        /// Path to the encrypted keystore JSON file.
        #[arg(long)]
        keystore: PathBuf,
        /// Recipient zk1... Bech32m address.
        #[arg(long)]
        to: String,
        /// Human-readable transfer amount (e.g. 10.5).
        #[arg(long)]
        amount: String,
        /// Asset symbol: ZKO, USDC, or WBTC.
        #[arg(long, default_value = "ZKO")]
        asset: String,
        /// Transaction fee in ZKO (minimum 0.001 ZKO).
        #[arg(long, default_value = "0.001")]
        fee: String,
        /// Expiration TTL in seconds from now.
        #[arg(long, default_value_t = DEFAULT_TTL_SECS)]
        ttl_secs: u64,
        /// Node RPC base URL.
        #[arg(long, env = "ZEKKO_RPC_URL", default_value = DEFAULT_RPC_URL)]
        rpc: String,
        /// Environment variable containing the wallet password (prompts without echo if omitted).
        #[arg(long)]
        password_env: Option<String>,
    },
    /// Verify a signed transaction JSON envelope offline (classical + ML-DSA).
    Verify {
        /// Input signed transaction JSON file.
        #[arg(long = "in")]
        input: PathBuf,
    },
}

fn read_secret_env(var_name: &str) -> Result<Zeroizing<String>, WalletError> {
    std::env::var(var_name).map(Zeroizing::new).map_err(|_| {
        WalletError::MissingInput(format!("environment variable `{var_name}` is not set"))
    })
}

fn prompt_password(prompt: &str) -> Result<Zeroizing<String>, WalletError> {
    rpassword::prompt_password(prompt)
        .map(Zeroizing::new)
        .map_err(WalletError::Io)
}

fn read_new_password(password_env: Option<&str>) -> Result<Zeroizing<String>, WalletError> {
    if let Some(var) = password_env {
        return read_secret_env(var);
    }
    let first = prompt_password("Enter new wallet password (min 12 chars): ")?;
    let second = prompt_password("Confirm wallet password: ")?;
    if first.as_str() != second.as_str() {
        return Err(WalletError::InvalidPassword(
            "passwords do not match".to_owned(),
        ));
    }
    Ok(first)
}

fn read_existing_password(password_env: Option<&str>) -> Result<Zeroizing<String>, WalletError> {
    if let Some(var) = password_env {
        return read_secret_env(var);
    }
    prompt_password("Enter wallet password: ")
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn resolve_address(
    keystore: Option<&PathBuf>,
    address: Option<&str>,
) -> Result<String, WalletError> {
    if let Some(addr) = address {
        let parsed =
            zekko_types::Address::parse_bech32m(addr).map_err(|e| WalletError::InvalidAddress {
                address: addr.to_owned(),
                reason: e.to_string(),
            })?;
        return Ok(parsed.to_bech32m());
    }
    if let Some(path) = keystore {
        return Ok(read_keystore_metadata(path)?.address);
    }
    Err(WalletError::MissingInput(
        "provide either --keystore <path> or --address <zk1...>".to_owned(),
    ))
}

fn run(cli: Cli) -> Result<(), WalletError> {
    match cli.command {
        Command::New {
            out,
            scheme,
            password_env,
        } => {
            let crypto_scheme = parse_scheme(&scheme)?;
            let password = read_new_password(password_env.as_deref())?;
            let seed = generate_seed();
            let mnemonic = seed_to_mnemonic(&seed)?;
            let ks = Keystore::encrypt(&seed, crypto_scheme, password.as_str())?;
            ks.save_atomic(&out)?;

            println!("Address:  {}", ks.address);
            println!("Scheme:   {}", ks.scheme);
            println!("Keystore: {} (mode 0600)", out.display());
            println!();
            println!("24-word recovery phrase (write this down offline; never share it):");
            println!("{}", mnemonic.as_str());
        }
        Command::Restore {
            out,
            scheme,
            mnemonic_env,
            seed_hex_env,
            password_env,
        } => {
            let crypto_scheme = parse_scheme(&scheme)?;
            let seed = if let Some(var) = seed_hex_env.as_deref() {
                let raw = read_secret_env(var)?;
                parse_seed_hex(raw.as_str())?
            } else if let Some(var) = mnemonic_env.as_deref() {
                let raw = read_secret_env(var)?;
                mnemonic_to_seed(raw.as_str())?
            } else {
                let raw = prompt_password("Enter 24-word recovery phrase: ")?;
                mnemonic_to_seed(raw.as_str())?
            };
            let password = read_new_password(password_env.as_deref())?;
            let ks = Keystore::encrypt(&seed, crypto_scheme, password.as_str())?;
            ks.save_atomic(&out)?;

            println!("Address:  {}", ks.address);
            println!("Scheme:   {}", ks.scheme);
            println!("Keystore: {} (mode 0600)", out.display());
        }
        Command::Address { keystore } => {
            let meta = read_keystore_metadata(&keystore)?;
            println!("Address: {}", meta.address);
            println!("Scheme:  {}", meta.scheme);
        }
        Command::Balance {
            keystore,
            address,
            rpc,
        } => {
            let addr = resolve_address(keystore.as_ref(), address.as_deref())?;
            let client = WalletRpcClient::new(&rpc)?;
            let info = client.address_balance(&addr)?;
            println!("Address: {}", info.address);
            println!("Nonce:   {}", info.nonce);
            println!(
                "ZKO:     {}",
                format_base_unit_str(&info.balances.zko, Asset::Zko)
            );
            println!(
                "USDC:    {}",
                format_base_unit_str(&info.balances.usdc, Asset::Usdc)
            );
            println!(
                "WBTC:    {}",
                format_base_unit_str(&info.balances.wbtc, Asset::Wbtc)
            );
            if info.pending_count > 0 {
                println!("Pending: {}", info.pending_count);
            }
        }
        Command::Faucet { keystore, rpc } => {
            let meta = read_keystore_metadata(&keystore)?;
            let client = WalletRpcClient::new(&rpc)?;
            let drip = client.request_faucet(&meta.address)?;
            println!("Address:     {}", meta.address);
            println!("tx_id:       {}", drip.tx_id);
            println!(
                "Dispensed:   {} ZKO, {} USDC",
                format_base_unit_str(&drip.amounts.zko, Asset::Zko),
                format_base_unit_str(&drip.amounts.usdc, Asset::Usdc)
            );
            println!("Height hint: {}", drip.height_hint);
        }
        Command::Sign {
            offline,
            keystore,
            to,
            amount,
            nonce,
            asset,
            fee,
            chain_id,
            ttl_secs,
            out,
            password_env,
        } => {
            if !offline {
                return Err(WalletError::MissingInput(
                    "`sign` requires `--offline` (use `send` for online signing + broadcast)"
                        .to_owned(),
                ));
            }
            let asset_id = Asset::parse(&asset)?;
            let amount_units = parse_amount(&amount, asset_id)?;
            let fee_zek = parse_amount(&fee, Asset::Zko)?;
            let password = read_existing_password(password_env.as_deref())?;
            let ks = Keystore::load(&keystore)?;
            let seed = ks.decrypt_seed(password.as_str())?;
            let scheme = ks.crypto_scheme()?;
            let keypair = derive_keypair_from_seed(scheme, &seed)?;
            let expires_at_unix = now_unix().saturating_add(ttl_secs);

            let signed = sign_transfer_offline(
                &keypair,
                &to,
                asset_id,
                amount_units,
                fee_zek,
                nonce,
                &chain_id,
                expires_at_unix,
            )?;

            let json = serde_json::to_string_pretty(&signed)?;
            fs::write(&out, format!("{json}\n"))?;
            println!("tx_id:    {}", signed.tx_id);
            println!("from:     {}", signed.from);
            println!("to:       {}", signed.to);
            println!("amount:   {} {}", amount.trim(), asset_id.symbol());
            println!("nonce:    {}", signed.nonce);
            println!("chain_id: {}", signed.chain_id);
            println!("scheme:   {}", signed.scheme);
            println!("out:      {}", out.display());
        }
        Command::Broadcast { input, rpc } => {
            let raw = fs::read_to_string(&input)?;
            let verified = verify_signed_tx_json(&raw)?;
            let env = parse_signed_tx_envelope(&raw)?;
            let client = WalletRpcClient::new(&rpc)?;
            let res = client.submit_tx(&env)?;
            println!("tx_id:  {}", res.tx_id);
            println!("status: {}", res.status);
            println!("signer: {}", verified.signer);
        }
        Command::Send {
            keystore,
            to,
            amount,
            asset,
            fee,
            ttl_secs,
            rpc,
            password_env,
        } => {
            let asset_id = Asset::parse(&asset)?;
            let amount_units = parse_amount(&amount, asset_id)?;
            let fee_zek = parse_amount(&fee, Asset::Zko)?;
            let password = read_existing_password(password_env.as_deref())?;
            let ks = Keystore::load(&keystore)?;
            let seed = ks.decrypt_seed(password.as_str())?;
            let scheme = ks.crypto_scheme()?;
            let keypair = derive_keypair_from_seed(scheme, &seed)?;
            let from_addr = derive_address(&keypair);

            let client = WalletRpcClient::new(&rpc)?;
            let chain_info = client.chain_info()?;
            let acct = client.address_balance(&from_addr)?;
            let nonce = acct.nonce.saturating_add(acct.pending_count as u64);
            let expires_at_unix = now_unix().saturating_add(ttl_secs);

            let signed = sign_transfer_offline(
                &keypair,
                &to,
                asset_id,
                amount_units,
                fee_zek,
                nonce,
                &chain_info.chain_id,
                expires_at_unix,
            )?;

            let res = client.submit_tx(&signed.envelope)?;
            println!("tx_id:    {}", res.tx_id);
            println!("status:   {}", res.status);
            println!("from:     {}", signed.from);
            println!("to:       {}", signed.to);
            println!("amount:   {} {}", amount.trim(), asset_id.symbol());
            println!("nonce:    {}", signed.nonce);
            println!("chain_id: {}", signed.chain_id);
        }
        Command::Verify { input } => {
            let raw = fs::read_to_string(&input)?;
            let summary = verify_signed_tx_json(&raw)?;
            println!("valid:  true");
            println!("tx_id:  {}", summary.tx_id);
            println!("scheme: {}", summary.scheme);
            println!("domain: {}", summary.domain);
            println!("signer: {}", summary.signer);
            if let Some(intent) = summary.intent {
                println!("to:     {}", intent.to);
                println!("asset:  {}", intent.asset);
                println!("amount: {}", intent.amount);
                println!("nonce:  {}", intent.nonce);
                println!("chain:  {}", intent.chain_id);
            }
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    match run(cli) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}
