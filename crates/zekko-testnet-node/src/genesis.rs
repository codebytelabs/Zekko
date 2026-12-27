// SPDX-License-Identifier: MIT OR Apache-2.0
//! Genesis configuration, canonical chain identity hashing, domain tag derivation,
//! and persistent hybrid sealer key management (`<data_dir>/sealer.key`, mode `0600`).

use crate::state::{
    faucet_treasury_address, protocol_treasury_address, NodeError, AMM_FEE_BPS,
    GENESIS_FAUCET_USDC, GENESIS_FAUCET_WBTC, GENESIS_FAUCET_ZKO, GENESIS_POOL_USDC_USDC,
    GENESIS_POOL_USDC_ZKO, GENESIS_POOL_WBTC_WBTC, GENESIS_POOL_WBTC_ZKO,
};
use crate::tx::{compute_key_id_from_envelope, AssetId};
use rand::rngs::OsRng;
use rand::RngCore as _;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};
use zekko_crypto::agility::AgileKeypair;
use zekko_types::{
    Address, CryptoScheme, Hash, HybridEnvelope, HybridPublicKeyBytes, GENESIS_REWARD_ZEK,
};
use zeroize::Zeroizing;

/// Filename for the persistent 32-byte sealer master seed inside `<data_dir>`.
pub const SEALER_KEY_FILENAME: &str = "sealer.key";

/// Legacy chain identifier for `zekko-testnet-1` (retained for migration tests).
pub const TESTNET_1_CHAIN_ID: &str = "zekko-testnet-1";

/// Legacy human-readable chain name for `zekko-testnet-1`.
pub const TESTNET_1_CHAIN_NAME: &str = "Zekko PQ Public Testnet";

/// Default genesis timestamp for `zekko-testnet-1` (`2025-01-01T00:00:00Z`).
pub const TESTNET_1_GENESIS_TIMESTAMP_UNIX: u64 = 1_735_689_600;

/// Canonical genesis timestamp for `zekko-testnet-2` (`2026-12-27T00:00:00Z`).
pub const TESTNET_2_GENESIS_TIMESTAMP_UNIX: u64 = 1_798_329_600;

/// Canonical chain identifier for the sovereign reset testnet (`zekko-testnet-2`).
pub const TESTNET_2_CHAIN_ID: &str = "zekko-testnet-2";

/// Human-readable chain name for `zekko-testnet-2`.
pub const TESTNET_2_CHAIN_NAME: &str = "Zekko PQ Public Testnet 2";

/// Environment variable specifying the path to a JSON [`GenesisConfig`] file.
pub const ENV_GENESIS_PATH: &str = "ZEKKO_GENESIS_PATH";

/// Environment variable enabling follower mode against a leader RPC base URL.
pub const ENV_FOLLOW_URL: &str = "ZEKKO_FOLLOW_URL";

/// Derive the transfer domain separation tag for `chain_id`: `"{chain_id}:tx:v1"`.
#[must_use]
pub fn tx_domain_for_chain(chain_id: &str) -> String {
    format!("{chain_id}:tx:v1")
}

/// Derive the AMM swap domain separation tag for `chain_id`: `"{chain_id}:swap:v1"`.
#[must_use]
pub fn swap_domain_for_chain(chain_id: &str) -> String {
    format!("{chain_id}:swap:v1")
}

/// Derive the faucet attestation domain separation tag for `chain_id`: `"{chain_id}:faucet:v1"`.
#[must_use]
pub fn faucet_domain_for_chain(chain_id: &str) -> String {
    format!("{chain_id}:faucet:v1")
}

/// Derive the block sealing domain separation tag for `chain_id`: `"{chain_id}:block:v1"`.
#[must_use]
pub fn block_domain_for_chain(chain_id: &str) -> String {
    format!("{chain_id}:block:v1")
}

/// Public identity of a block sealer using a post-quantum hybrid signature scheme.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GenesisSealer {
    /// Canonical lowercase scheme name (e.g. `"hybrid-ed25519-mldsa65"`).
    pub scheme: String,
    /// Hex-encoded classical public key bytes.
    pub classical_pk_hex: String,
    /// Hex-encoded post-quantum public key bytes.
    pub pq_pk_hex: String,
    /// Hex-encoded 32-byte `ZEKKO_HYBRID_ID_v1` key identifier.
    pub key_id_hex: String,
}

impl GenesisSealer {
    /// Construct a [`GenesisSealer`] descriptor from an [`AgileKeypair`].
    #[must_use]
    pub fn from_keypair(keypair: &AgileKeypair) -> Self {
        let pk: HybridPublicKeyBytes = keypair.public_key_bytes();
        Self {
            scheme: pk.scheme.canonical_name().to_owned(),
            classical_pk_hex: hex::encode(&pk.classical),
            pq_pk_hex: hex::encode(&pk.pq),
            key_id_hex: hex::encode(keypair.hybrid_key_id()),
        }
    }

    /// Extract a [`GenesisSealer`] descriptor from a signed [`HybridEnvelope`].
    #[must_use]
    pub fn from_envelope(env: &HybridEnvelope) -> Self {
        Self {
            scheme: env.scheme.canonical_name().to_owned(),
            classical_pk_hex: hex::encode(&env.classical_pk),
            pq_pk_hex: hex::encode(&env.pq_pk),
            key_id_hex: hex::encode(compute_key_id_from_envelope(env)),
        }
    }

    /// Parse the [`CryptoScheme`] corresponding to `self.scheme`.
    pub fn parse_scheme(&self) -> Result<CryptoScheme, NodeError> {
        CryptoScheme::ALL
            .into_iter()
            .find(|s| s.canonical_name() == self.scheme)
            .ok_or_else(|| {
                NodeError::BadRequest(format!("unknown sealer scheme `{}`", self.scheme))
            })
    }

    /// Canonical tagged public key hex string (`hex(scheme_id || classical_pk || pq_pk)`).
    pub fn to_pubkey_hex(&self) -> Result<String, NodeError> {
        let scheme = self.parse_scheme()?;
        let classical = hex::decode(&self.classical_pk_hex)
            .map_err(|e| NodeError::BadRequest(format!("invalid sealer classical_pk_hex: {e}")))?;
        let pq = hex::decode(&self.pq_pk_hex)
            .map_err(|e| NodeError::BadRequest(format!("invalid sealer pq_pk_hex: {e}")))?;
        let mut bytes = Vec::with_capacity(1 + classical.len() + pq.len());
        bytes.push(scheme.id());
        bytes.extend_from_slice(&classical);
        bytes.extend_from_slice(&pq);
        Ok(hex::encode(bytes))
    }

    /// Check whether `self` matches the scheme, public keys, and key ID of `env`.
    #[must_use]
    pub fn matches_envelope(&self, env: &HybridEnvelope) -> bool {
        let derived = Self::from_envelope(env);
        self.scheme == derived.scheme
            && self
                .classical_pk_hex
                .eq_ignore_ascii_case(&derived.classical_pk_hex)
            && self.pq_pk_hex.eq_ignore_ascii_case(&derived.pq_pk_hex)
            && self.key_id_hex.eq_ignore_ascii_case(&derived.key_id_hex)
    }

    /// Validate that scheme is post-quantum and all hex key components have exact lengths.
    pub fn validate(&self) -> Result<(), NodeError> {
        let scheme = self.parse_scheme()?;
        if !scheme.is_post_quantum() {
            return Err(NodeError::BadRequest(format!(
                "sealer scheme `{}` must be post-quantum",
                self.scheme
            )));
        }
        let classical = hex::decode(&self.classical_pk_hex)
            .map_err(|e| NodeError::BadRequest(format!("invalid sealer classical_pk_hex: {e}")))?;
        if classical.len() != scheme.expected_classical_pk_len() {
            return Err(NodeError::BadRequest(format!(
                "sealer classical_pk length mismatch: expected {}, got {}",
                scheme.expected_classical_pk_len(),
                classical.len()
            )));
        }
        let pq = hex::decode(&self.pq_pk_hex)
            .map_err(|e| NodeError::BadRequest(format!("invalid sealer pq_pk_hex: {e}")))?;
        if pq.len() != scheme.expected_pq_pk_len() {
            return Err(NodeError::BadRequest(format!(
                "sealer pq_pk length mismatch: expected {}, got {}",
                scheme.expected_pq_pk_len(),
                pq.len()
            )));
        }
        let key_id = hex::decode(&self.key_id_hex)
            .map_err(|e| NodeError::BadRequest(format!("invalid sealer key_id_hex: {e}")))?;
        if key_id.len() != 32 {
            return Err(NodeError::BadRequest(format!(
                "sealer key_id length mismatch: expected 32, got {}",
                key_id.len()
            )));
        }
        let mut hasher = blake3::Hasher::new();
        hasher.update(b"ZEKKO_HYBRID_ID_v1");
        hasher.update(&[scheme.id()]);
        hasher.update(&classical);
        hasher.update(&pq);
        let expected_key_id = *hasher.finalize().as_bytes();
        if key_id.as_slice() != expected_key_id.as_slice() {
            return Err(NodeError::BadRequest(
                "sealer key_id_hex does not match scheme and public keys".to_owned(),
            ));
        }
        Ok(())
    }
}

/// Genesis account balance allocation in base units (decimal strings).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GenesisAllocation {
    /// Bech32m `zk1...` account address.
    pub address: String,
    /// Initial `ZKO` balance in `zek` (`10^-18 ZKO`).
    pub zko: String,
    /// Initial `USDC` balance in base units (`10^-6 USDC`).
    pub usdc: String,
    /// Initial `WBTC` balance in base units (`10^-8 WBTC`).
    pub wbtc: String,
}

impl GenesisAllocation {
    /// Parse `zko`, `usdc`, and `wbtc` strings as `u128` base units.
    pub fn parse_balances(&self) -> Result<(u128, u128, u128), NodeError> {
        let zko = parse_u128_decimal(&self.zko, "genesis.allocation.zko")?;
        let usdc = parse_u128_decimal(&self.usdc, "genesis.allocation.usdc")?;
        let wbtc = parse_u128_decimal(&self.wbtc, "genesis.allocation.wbtc")?;
        Ok((zko, usdc, wbtc))
    }

    fn validate(&self) -> Result<(), NodeError> {
        Address::parse_bech32m(self.address.trim()).map_err(|e| {
            NodeError::BadRequest(format!("invalid genesis address `{}`: {e}", self.address))
        })?;
        let _ = self.parse_balances()?;
        Ok(())
    }
}

/// Genesis constant-product AMM pool specification.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GenesisPool {
    /// Canonical pool identifier (e.g. `"ZKO-USDC"`).
    pub pool_id: String,
    /// Base token symbol (`"ZKO"`).
    pub token_a: String,
    /// Quote token symbol (`"USDC"` or `"WBTC"`).
    pub token_b: String,
    /// Initial reserve of `token_a` in base units.
    pub reserve_a: String,
    /// Initial reserve of `token_b` in base units.
    pub reserve_b: String,
    /// Pool swap fee in basis points (`0..10_000`).
    pub fee_bps: u16,
}

impl GenesisPool {
    /// Validate pool identifier, asset symbols, reserves, and fee bounds.
    fn validate(&self) -> Result<(), NodeError> {
        if self.pool_id.trim().is_empty() {
            return Err(NodeError::BadRequest(
                "genesis pool_id must not be empty".to_owned(),
            ));
        }
        let asset_a = AssetId::parse(&self.token_a)?;
        let asset_b = AssetId::parse(&self.token_b)?;
        if asset_a == asset_b {
            return Err(NodeError::BadRequest(format!(
                "genesis pool `{}` has duplicate token `{}`",
                self.pool_id, self.token_a
            )));
        }
        let _ = parse_u128_decimal(&self.reserve_a, "genesis.pool.reserve_a")?;
        let _ = parse_u128_decimal(&self.reserve_b, "genesis.pool.reserve_b")?;
        if self.fee_bps >= 10_000 {
            return Err(NodeError::BadRequest(format!(
                "genesis pool `{}` fee_bps {} must be < 10000",
                self.pool_id, self.fee_bps
            )));
        }
        Ok(())
    }
}

/// Canonical genesis configuration defining chain identity, allocations, pools,
/// genesis timestamp, and optional pinned block sealer public key.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GenesisConfig {
    /// Unique chain identifier (e.g. `"zekko-testnet-2"`).
    pub chain_id: String,
    /// Human-readable chain name.
    pub chain_name: String,
    /// Fixed UNIX timestamp (seconds) stamped on block `0`.
    pub genesis_timestamp_unix: u64,
    /// Faucet Treasury initial allocation.
    pub faucet_treasury: GenesisAllocation,
    /// Protocol / Block-Reward Treasury initial allocation.
    pub protocol_treasury: GenesisAllocation,
    /// Additional pre-funded genesis accounts (sorted canonically by address).
    #[serde(default)]
    pub extra_allocations: Vec<GenesisAllocation>,
    /// Initial constant-product AMM liquidity pools (sorted canonically by `pool_id`).
    pub pools: Vec<GenesisPool>,
    /// Optional pinned block sealer public key.
    ///
    /// When `Some`, both leader and follower strictly reject any block not signed by this key.
    /// When `None`, the leader pins its persisted `<data_dir>/sealer.key` identity into block `0`,
    /// and followers pin that block `0` identity for all subsequent heights.
    #[serde(default)]
    pub sealer_pubkey: Option<GenesisSealer>,
}

/// Payload returned by `GET /v1/genesis`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GenesisResponse {
    /// Exact canonical [`GenesisConfig`].
    pub genesis: GenesisConfig,
    /// Lowercase hex BLAKE3 digest of the canonical genesis JSON bytes.
    pub genesis_hash: String,
}

impl GenesisConfig {
    /// Default deterministic genesis config for legacy `zekko-testnet-1` (migration tests).
    #[must_use]
    pub fn testnet_1() -> Self {
        Self::with_chain_params(
            TESTNET_1_CHAIN_ID.to_owned(),
            TESTNET_1_CHAIN_NAME.to_owned(),
            TESTNET_1_GENESIS_TIMESTAMP_UNIX,
            None,
        )
    }

    /// Canonical genesis config for `zekko-testnet-2`.
    #[must_use]
    pub fn testnet_2(sealer_pubkey: Option<GenesisSealer>) -> Self {
        Self::with_chain_params(
            TESTNET_2_CHAIN_ID.to_owned(),
            TESTNET_2_CHAIN_NAME.to_owned(),
            TESTNET_2_GENESIS_TIMESTAMP_UNIX,
            sealer_pubkey,
        )
    }

    /// Build a standard genesis configuration with the canonical Zekko treasury and pool sizes.
    #[must_use]
    pub fn with_chain_params(
        chain_id: String,
        chain_name: String,
        genesis_timestamp_unix: u64,
        sealer_pubkey: Option<GenesisSealer>,
    ) -> Self {
        let faucet_addr = faucet_treasury_address().to_bech32m();
        let protocol_addr = protocol_treasury_address().to_bech32m();
        Self {
            chain_id,
            chain_name,
            genesis_timestamp_unix,
            faucet_treasury: GenesisAllocation {
                address: faucet_addr,
                zko: GENESIS_FAUCET_ZKO.to_string(),
                usdc: GENESIS_FAUCET_USDC.to_string(),
                wbtc: GENESIS_FAUCET_WBTC.to_string(),
            },
            protocol_treasury: GenesisAllocation {
                address: protocol_addr,
                zko: GENESIS_REWARD_ZEK.to_string(),
                usdc: "0".to_owned(),
                wbtc: "0".to_owned(),
            },
            extra_allocations: Vec::new(),
            pools: vec![
                GenesisPool {
                    pool_id: "ZKO-USDC".to_owned(),
                    token_a: "ZKO".to_owned(),
                    token_b: "USDC".to_owned(),
                    reserve_a: GENESIS_POOL_USDC_ZKO.to_string(),
                    reserve_b: GENESIS_POOL_USDC_USDC.to_string(),
                    fee_bps: AMM_FEE_BPS,
                },
                GenesisPool {
                    pool_id: "ZKO-WBTC".to_owned(),
                    token_a: "ZKO".to_owned(),
                    token_b: "WBTC".to_owned(),
                    reserve_a: GENESIS_POOL_WBTC_ZKO.to_string(),
                    reserve_b: GENESIS_POOL_WBTC_WBTC.to_string(),
                    fee_bps: AMM_FEE_BPS,
                },
            ],
            sealer_pubkey,
        }
        .canonicalize()
    }

    /// Return a canonically sorted copy of this config (`extra_allocations` by address,
    /// `pools` by `pool_id`).
    #[must_use]
    pub fn canonicalize(&self) -> Self {
        let mut out = self.clone();
        out.extra_allocations
            .sort_by(|a, b| a.address.as_bytes().cmp(b.address.as_bytes()));
        out.pools
            .sort_by(|a, b| a.pool_id.as_bytes().cmp(b.pool_id.as_bytes()));
        out
    }

    /// Validate all chain identity, address, balance, pool, and sealer fields.
    pub fn validate(&self) -> Result<(), NodeError> {
        if self.chain_id.trim().is_empty() {
            return Err(NodeError::BadRequest(
                "genesis chain_id must not be empty".to_owned(),
            ));
        }
        if self.chain_name.trim().is_empty() {
            return Err(NodeError::BadRequest(
                "genesis chain_name must not be empty".to_owned(),
            ));
        }
        self.faucet_treasury.validate()?;
        self.protocol_treasury.validate()?;
        for alloc in &self.extra_allocations {
            alloc.validate()?;
        }
        for pool in &self.pools {
            pool.validate()?;
        }
        if let Some(ref sealer) = self.sealer_pubkey {
            sealer.validate()?;
        }
        Ok(())
    }

    /// Serialize the canonicalized config as compact UTF-8 JSON bytes (no trailing whitespace).
    pub fn canonical_json_bytes(&self) -> Result<Vec<u8>, NodeError> {
        self.validate()?;
        serde_json::to_vec(&self.canonicalize())
            .map_err(|e| NodeError::Storage(format!("serialize canonical genesis: {e}")))
    }

    /// Compute the deterministic chain identity hash:
    /// `hex(BLAKE3(canonical_json_bytes))`.
    pub fn genesis_hash(&self) -> Result<String, NodeError> {
        let bytes = self.canonical_json_bytes()?;
        Ok(Hash(*blake3::hash(&bytes).as_bytes()).to_hex())
    }

    /// Parse and validate a [`GenesisConfig`] from JSON text.
    pub fn from_json_str(raw: &str) -> Result<Self, NodeError> {
        let cfg: Self = serde_json::from_str(raw)
            .map_err(|e| NodeError::BadRequest(format!("invalid genesis JSON: {e}")))?;
        let canonical = cfg.canonicalize();
        canonical.validate()?;
        Ok(canonical)
    }

    /// Load, parse, and validate a [`GenesisConfig`] from a JSON file path.
    pub fn load_from_path(path: impl AsRef<Path>) -> Result<Self, NodeError> {
        let p = path.as_ref();
        let raw = fs::read_to_string(p)
            .map_err(|e| NodeError::Storage(format!("read genesis file {}: {e}", p.display())))?;
        Self::from_json_str(&raw)
    }

    /// Compute total initial `ZKO` issued across treasuries, extra allocations, and pools.
    pub fn total_initial_issued_zek(&self) -> Result<u128, NodeError> {
        let (f_zko, _, _) = self.faucet_treasury.parse_balances()?;
        let (p_zko, _, _) = self.protocol_treasury.parse_balances()?;
        let mut total = f_zko.saturating_add(p_zko);
        for alloc in &self.extra_allocations {
            let (zko, _, _) = alloc.parse_balances()?;
            total = total.saturating_add(zko);
        }
        for pool in &self.pools {
            if AssetId::parse(&pool.token_a)? == AssetId::Zko {
                total =
                    total.saturating_add(parse_u128_decimal(&pool.reserve_a, "pool.reserve_a")?);
            }
            if AssetId::parse(&pool.token_b)? == AssetId::Zko {
                total =
                    total.saturating_add(parse_u128_decimal(&pool.reserve_b, "pool.reserve_b")?);
            }
        }
        Ok(total)
    }
}

/// Resolve the sealer key file path for a database path (`<parent_dir>/sealer.key`).
#[must_use]
pub fn sealer_key_path_for_db(db_path: &Path) -> PathBuf {
    match db_path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(SEALER_KEY_FILENAME),
        _ => PathBuf::from(SEALER_KEY_FILENAME),
    }
}

/// Load the persistent hybrid ML-DSA-65 sealer keypair from `<data_dir>/sealer.key`,
/// or generate and atomically persist a new 32-byte master seed with mode `0600` on Unix.
pub fn load_or_create_sealer_key(
    data_dir: &Path,
) -> Result<(AgileKeypair, GenesisSealer), NodeError> {
    if !data_dir.as_os_str().is_empty() {
        fs::create_dir_all(data_dir)
            .map_err(|e| NodeError::Storage(format!("create data dir for sealer key: {e}")))?;
    }
    let key_path = data_dir.join(SEALER_KEY_FILENAME);

    let seed = if key_path.exists() {
        let meta = fs::symlink_metadata(&key_path).map_err(|e| {
            NodeError::Storage(format!("stat sealer key {}: {e}", key_path.display()))
        })?;
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err(NodeError::Storage(format!(
                "refusing to load non-regular sealer key file {}",
                key_path.display()
            )));
        }
        enforce_owner_only_mode(&key_path)?;
        let mut buf = Zeroizing::new(Vec::new());
        let mut file = fs::File::open(&key_path).map_err(|e| {
            NodeError::Storage(format!("open sealer key {}: {e}", key_path.display()))
        })?;
        file.read_to_end(&mut buf).map_err(|e| {
            NodeError::Storage(format!("read sealer key {}: {e}", key_path.display()))
        })?;
        if buf.len() != 32 {
            return Err(NodeError::Storage(format!(
                "invalid sealer key length in {}: expected 32 bytes, got {}",
                key_path.display(),
                buf.len()
            )));
        }
        let mut seed_arr = Zeroizing::new([0u8; 32]);
        seed_arr.copy_from_slice(&buf);
        seed_arr
    } else {
        let mut seed_arr = Zeroizing::new([0u8; 32]);
        OsRng.fill_bytes(seed_arr.as_mut());
        write_secret_file_atomic(&key_path, seed_arr.as_ref())?;
        seed_arr
    };

    let keypair = AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, *seed)
        .map_err(|e| NodeError::Storage(format!("derive sealer keypair: {e}")))?;
    let descriptor = GenesisSealer::from_keypair(&keypair);
    Ok((keypair, descriptor))
}

fn write_secret_file_atomic(path: &Path, bytes: &[u8]) -> Result<(), NodeError> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let tmp_name = format!(".{}.tmp.{}", SEALER_KEY_FILENAME, std::process::id());
    let tmp_path = parent.join(tmp_name);

    let mut opts = OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        opts.mode(0o600);
    }

    let mut file = opts
        .open(&tmp_path)
        .map_err(|e| NodeError::Storage(format!("create temp sealer key: {e}")))?;
    file.write_all(bytes)
        .map_err(|e| NodeError::Storage(format!("write temp sealer key: {e}")))?;
    file.sync_all()
        .map_err(|e| NodeError::Storage(format!("sync temp sealer key: {e}")))?;
    drop(file);

    enforce_owner_only_mode(&tmp_path)?;

    fs::rename(&tmp_path, path)
        .map_err(|e| NodeError::Storage(format!("commit sealer key {}: {e}", path.display())))?;
    enforce_owner_only_mode(path)?;
    Ok(())
}

#[cfg(unix)]
fn enforce_owner_only_mode(path: &Path) -> Result<(), NodeError> {
    use std::os::unix::fs::PermissionsExt as _;
    let perms = fs::Permissions::from_mode(0o600);
    fs::set_permissions(path, perms)
        .map_err(|e| NodeError::Storage(format!("chmod 0600 {}: {e}", path.display())))?;
    Ok(())
}

#[cfg(not(unix))]
fn enforce_owner_only_mode(_path: &Path) -> Result<(), NodeError> {
    Ok(())
}

fn parse_u128_decimal(raw: &str, field: &str) -> Result<u128, NodeError> {
    raw.trim()
        .parse::<u128>()
        .map_err(|_| NodeError::BadRequest(format!("invalid u128 decimal `{raw}` for {field}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn genesis_canonical_hash_is_order_independent_and_deterministic() {
        let mut g1 = GenesisConfig::testnet_2(None);
        let mut g2 = GenesisConfig::testnet_2(None);
        g2.pools.reverse();
        assert_eq!(g1.genesis_hash().unwrap(), g2.genesis_hash().unwrap());

        g1.extra_allocations = vec![
            GenesisAllocation {
                address: Address([0x02; 32]).to_bech32m(),
                zko: "100".to_owned(),
                usdc: "0".to_owned(),
                wbtc: "0".to_owned(),
            },
            GenesisAllocation {
                address: Address([0x01; 32]).to_bech32m(),
                zko: "200".to_owned(),
                usdc: "0".to_owned(),
                wbtc: "0".to_owned(),
            },
        ];
        g2.extra_allocations = g1.extra_allocations.clone();
        g2.extra_allocations.reverse();
        assert_eq!(g1.genesis_hash().unwrap(), g2.genesis_hash().unwrap());
    }

    #[test]
    fn sealer_key_persists_with_0600_mode() {
        let dir = tempdir().unwrap();
        let (kp1, desc1) = load_or_create_sealer_key(dir.path()).unwrap();
        let key_path = dir.path().join(SEALER_KEY_FILENAME);
        let bytes1 = fs::read(&key_path).unwrap();
        assert_eq!(bytes1.len(), 32);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = fs::metadata(&key_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        let (kp2, desc2) = load_or_create_sealer_key(dir.path()).unwrap();
        assert_eq!(kp1.hybrid_key_id(), kp2.hybrid_key_id());
        assert_eq!(desc1, desc2);
        assert_eq!(bytes1, fs::read(&key_path).unwrap());
    }

    #[test]
    fn domain_tags_derive_from_chain_id() {
        assert_eq!(
            tx_domain_for_chain("zekko-testnet-2"),
            "zekko-testnet-2:tx:v1"
        );
        assert_eq!(
            swap_domain_for_chain("zekko-testnet-2"),
            "zekko-testnet-2:swap:v1"
        );
        assert_eq!(
            faucet_domain_for_chain("zekko-testnet-2"),
            "zekko-testnet-2:faucet:v1"
        );
        assert_eq!(
            block_domain_for_chain("zekko-testnet-2"),
            "zekko-testnet-2:block:v1"
        );
    }
}
