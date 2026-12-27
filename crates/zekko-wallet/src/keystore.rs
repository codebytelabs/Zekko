// SPDX-License-Identifier: MIT OR Apache-2.0
//! Encrypted `zekko-keystore-v1` wallet storage using Argon2id + AES-256-GCM.
//!
//! - Memory-hard Argon2id KDF (`64 MiB`, `t=3`, `p=1` by default)
//! - AES-256-GCM authenticated encryption with AAD binding `(version, scheme, address)`
//! - Stores the encrypted 32-byte seed hex (lowercase 64 chars)
//! - Written atomically with Unix file mode `0600`
//! - All secret buffers wrapped in [`Zeroizing`]

use crate::error::WalletError;
use crate::mnemonic::{derive_address, derive_keypair_from_seed, parse_scheme, parse_seed_hex};
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use rand::rngs::OsRng;
use rand::RngCore as _;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use zekko_types::CryptoScheme;
use zeroize::Zeroizing;

/// Canonical keystore format identifier.
pub const KEYSTORE_FORMAT: &str = "zekko-keystore-v1";

/// Current keystore schema version.
pub const KEYSTORE_VERSION: u32 = 1;

/// Minimum wallet password length in Unicode code points for new/restored keystores.
pub const MIN_PASSWORD_LEN: usize = 12;

/// Default Argon2id memory cost in KiB (`64 MiB`).
pub const DEFAULT_ARGON2_M_COST_KIB: u32 = 65_536;

/// Default Argon2id iteration count.
pub const DEFAULT_ARGON2_T_COST: u32 = 3;

/// Default Argon2id parallelism degree.
pub const DEFAULT_ARGON2_P_COST: u32 = 1;

const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const KEY_LEN: usize = 32;

const MIN_M_COST_KIB: u32 = 4_096;
const MAX_M_COST_KIB: u32 = 1_048_576;
const MAX_T_COST: u32 = 20;
const MAX_P_COST: u32 = 16;

/// Argon2id KDF parameters stored in the keystore header.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KdfParams {
    /// Algorithm identifier (always `"argon2id"`).
    pub algorithm: String,
    /// Argon2 specification version (`19` = `0x13`).
    pub version: u32,
    /// Memory cost in KiB.
    pub m_cost_kib: u32,
    /// Time cost (iterations).
    pub t_cost: u32,
    /// Degree of parallelism (lanes).
    pub p_cost: u32,
    /// Hex-encoded random 16-byte salt.
    pub salt_hex: String,
}

impl KdfParams {
    /// Construct strong production Argon2id parameters with a fresh random salt.
    #[must_use]
    pub fn default_with_random_salt() -> Self {
        let mut salt = [0u8; SALT_LEN];
        OsRng.fill_bytes(&mut salt);
        Self {
            algorithm: "argon2id".to_owned(),
            version: Version::V0x13 as u32,
            m_cost_kib: DEFAULT_ARGON2_M_COST_KIB,
            t_cost: DEFAULT_ARGON2_T_COST,
            p_cost: DEFAULT_ARGON2_P_COST,
            salt_hex: hex::encode(salt),
        }
    }

    /// Construct custom Argon2id parameters with a fresh random salt (for tests).
    #[cfg(test)]
    #[must_use]
    pub(crate) fn custom_with_random_salt(m_cost_kib: u32, t_cost: u32, p_cost: u32) -> Self {
        let mut salt = [0u8; SALT_LEN];
        OsRng.fill_bytes(&mut salt);
        Self {
            algorithm: "argon2id".to_owned(),
            version: Version::V0x13 as u32,
            m_cost_kib,
            t_cost,
            p_cost,
            salt_hex: hex::encode(salt),
        }
    }

    fn validate(&self) -> Result<Vec<u8>, WalletError> {
        if self.algorithm != "argon2id" {
            return Err(WalletError::InvalidKeystore(format!(
                "unsupported KDF algorithm `{}` (expected argon2id)",
                self.algorithm
            )));
        }
        if self.version != Version::V0x13 as u32 {
            return Err(WalletError::InvalidKeystore(format!(
                "unsupported Argon2 version {} (expected 19)",
                self.version
            )));
        }
        if !(MIN_M_COST_KIB..=MAX_M_COST_KIB).contains(&self.m_cost_kib) {
            return Err(WalletError::InvalidKeystore(format!(
                "Argon2id m_cost_kib {} out of safe bounds ({MIN_M_COST_KIB}..={MAX_M_COST_KIB})",
                self.m_cost_kib
            )));
        }
        if self.t_cost == 0 || self.t_cost > MAX_T_COST {
            return Err(WalletError::InvalidKeystore(format!(
                "Argon2id t_cost {} out of safe bounds (1..={MAX_T_COST})",
                self.t_cost
            )));
        }
        if self.p_cost == 0 || self.p_cost > MAX_P_COST {
            return Err(WalletError::InvalidKeystore(format!(
                "Argon2id p_cost {} out of safe bounds (1..={MAX_P_COST})",
                self.p_cost
            )));
        }
        let salt = hex::decode(&self.salt_hex)
            .map_err(|e| WalletError::InvalidKeystore(format!("invalid KDF salt_hex: {e}")))?;
        if salt.len() < 8 {
            return Err(WalletError::InvalidKeystore(
                "KDF salt must be at least 8 bytes".to_owned(),
            ));
        }
        Ok(salt)
    }
}

/// Cipher parameters and authenticated ciphertext payload.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CipherParams {
    /// AEAD algorithm identifier (always `"aes-256-gcm"`).
    pub algorithm: String,
    /// Hex-encoded random 12-byte GCM nonce.
    pub nonce_hex: String,
    /// Hex-encoded AES-256-GCM ciphertext + 16-byte authentication tag.
    pub ciphertext_hex: String,
}

/// Unencrypted public metadata readable without a wallet password.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeystoreMetadata {
    /// Keystore format version (`1`).
    pub version: u32,
    /// Canonical format identifier (`"zekko-keystore-v1"`).
    pub format: String,
    /// Canonical lowercase scheme name (e.g. `"hybrid-ed25519-mldsa65"`).
    pub scheme: String,
    /// Canonical Bech32m `zk1...` address.
    pub address: String,
    /// Hex-encoded 32-byte hybrid key identifier.
    pub key_id_hex: String,
    /// Creation UNIX timestamp (seconds).
    pub created_at_unix: u64,
}

/// Full serialized `zekko-keystore-v1.json` structure.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Keystore {
    /// Keystore format version (`1`).
    pub version: u32,
    /// Canonical format identifier (`"zekko-keystore-v1"`).
    pub format: String,
    /// Canonical lowercase scheme name (e.g. `"hybrid-ed25519-mldsa65"`).
    pub scheme: String,
    /// Canonical Bech32m `zk1...` address.
    pub address: String,
    /// Hex-encoded 32-byte hybrid key identifier.
    pub key_id_hex: String,
    /// Memory-hard Argon2id KDF parameters.
    pub kdf: KdfParams,
    /// AES-256-GCM encrypted 32-byte seed hex payload.
    pub cipher: CipherParams,
    /// Creation UNIX timestamp (seconds).
    pub created_at_unix: u64,
}

/// Build the canonical AAD binding `(version, scheme, address)`.
fn build_aad(version: u32, scheme: &str, address: &str) -> Vec<u8> {
    format!("{KEYSTORE_FORMAT}:{version}:{scheme}:{address}").into_bytes()
}

fn derive_encryption_key(
    password: &str,
    kdf: &KdfParams,
) -> Result<Zeroizing<[u8; KEY_LEN]>, WalletError> {
    let salt = kdf.validate()?;
    let params = Params::new(kdf.m_cost_kib, kdf.t_cost, kdf.p_cost, Some(KEY_LEN))
        .map_err(|e| WalletError::Crypto(format!("invalid Argon2id params: {e}")))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    argon2
        .hash_password_into(password.as_bytes(), &salt, key.as_mut())
        .map_err(|e| WalletError::Crypto(format!("Argon2id derivation failed: {e}")))?;
    Ok(key)
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Validate password length for new or restored keystores.
pub fn validate_new_password(password: &str) -> Result<(), WalletError> {
    if password.is_empty() {
        return Err(WalletError::InvalidPassword(
            "password cannot be empty".to_owned(),
        ));
    }
    let count = password.chars().count();
    if count < MIN_PASSWORD_LEN {
        return Err(WalletError::InvalidPassword(format!(
            "must be at least {MIN_PASSWORD_LEN} characters (got {count})"
        )));
    }
    Ok(())
}

impl Keystore {
    /// Encrypt a 32-byte master seed for `scheme` using strong default Argon2id + AES-256-GCM.
    pub fn encrypt(
        seed: &[u8; 32],
        scheme: CryptoScheme,
        password: &str,
    ) -> Result<Self, WalletError> {
        validate_new_password(password)?;
        Self::encrypt_with_kdf(
            seed,
            scheme,
            password,
            KdfParams::default_with_random_salt(),
        )
    }

    /// Encrypt a 32-byte master seed with explicit [`KdfParams`].
    pub fn encrypt_with_kdf(
        seed: &[u8; 32],
        scheme: CryptoScheme,
        password: &str,
        kdf: KdfParams,
    ) -> Result<Self, WalletError> {
        let kp = derive_keypair_from_seed(scheme, seed)?;
        let address = derive_address(&kp);
        let key_id_hex = hex::encode(kp.hybrid_key_id());
        let scheme_name = scheme.canonical_name().to_owned();

        let enc_key = derive_encryption_key(password, &kdf)?;
        let cipher = Aes256Gcm::new_from_slice(enc_key.as_ref())
            .map_err(|e| WalletError::Crypto(format!("AES-256-GCM init failed: {e}")))?;

        let mut nonce_bytes = [0u8; NONCE_LEN];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let aad = build_aad(KEYSTORE_VERSION, &scheme_name, &address);
        let seed_hex = Zeroizing::new(hex::encode(seed));

        let ciphertext = cipher
            .encrypt(
                nonce,
                Payload {
                    msg: seed_hex.as_bytes(),
                    aad: &aad,
                },
            )
            .map_err(|e| WalletError::Crypto(format!("AES-256-GCM encrypt failed: {e}")))?;

        Ok(Self {
            version: KEYSTORE_VERSION,
            format: KEYSTORE_FORMAT.to_owned(),
            scheme: scheme_name,
            address,
            key_id_hex,
            kdf,
            cipher: CipherParams {
                algorithm: "aes-256-gcm".to_owned(),
                nonce_hex: hex::encode(nonce_bytes),
                ciphertext_hex: hex::encode(ciphertext),
            },
            created_at_unix: now_unix(),
        })
    }

    /// Return the unencrypted public metadata header.
    #[must_use]
    pub fn metadata(&self) -> KeystoreMetadata {
        KeystoreMetadata {
            version: self.version,
            format: self.format.clone(),
            scheme: self.scheme.clone(),
            address: self.address.clone(),
            key_id_hex: self.key_id_hex.clone(),
            created_at_unix: self.created_at_unix,
        }
    }

    /// Parse and validate the keystore's [`CryptoScheme`].
    pub fn crypto_scheme(&self) -> Result<CryptoScheme, WalletError> {
        parse_scheme(&self.scheme)
    }

    /// Validate structural invariants of the keystore header.
    pub fn validate_header(&self) -> Result<(), WalletError> {
        if self.version != KEYSTORE_VERSION {
            return Err(WalletError::InvalidKeystore(format!(
                "unsupported version {} (expected {KEYSTORE_VERSION})",
                self.version
            )));
        }
        if self.format != KEYSTORE_FORMAT {
            return Err(WalletError::InvalidKeystore(format!(
                "unsupported format `{}` (expected `{KEYSTORE_FORMAT}`)",
                self.format
            )));
        }
        let _ = self.crypto_scheme()?;
        let _ = zekko_types::Address::parse_bech32m(&self.address)
            .map_err(|e| WalletError::InvalidKeystore(format!("invalid keystore address: {e}")))?;
        if self.cipher.algorithm != "aes-256-gcm" {
            return Err(WalletError::InvalidKeystore(format!(
                "unsupported cipher `{}` (expected aes-256-gcm)",
                self.cipher.algorithm
            )));
        }
        let _ = self.kdf.validate()?;
        Ok(())
    }

    /// Decrypt and return the 32-byte master seed wrapped in [`Zeroizing`].
    ///
    /// Verifies AES-256-GCM tag over AAD `(version, scheme, address)` AND checks
    /// that re-deriving the keypair reproduces `self.address`.
    pub fn decrypt_seed(&self, password: &str) -> Result<Zeroizing<[u8; 32]>, WalletError> {
        if password.is_empty() {
            return Err(WalletError::InvalidPassword(
                "password cannot be empty".to_owned(),
            ));
        }
        self.validate_header()?;
        let scheme = self.crypto_scheme()?;

        let nonce_bytes = hex::decode(&self.cipher.nonce_hex)
            .map_err(|e| WalletError::InvalidKeystore(format!("invalid nonce_hex: {e}")))?;
        if nonce_bytes.len() != NONCE_LEN {
            return Err(WalletError::InvalidKeystore(format!(
                "invalid GCM nonce length: expected {NONCE_LEN}, got {}",
                nonce_bytes.len()
            )));
        }
        let ciphertext = hex::decode(&self.cipher.ciphertext_hex)
            .map_err(|e| WalletError::InvalidKeystore(format!("invalid ciphertext_hex: {e}")))?;

        let enc_key = derive_encryption_key(password, &self.kdf)?;
        let cipher = Aes256Gcm::new_from_slice(enc_key.as_ref())
            .map_err(|e| WalletError::Crypto(format!("AES-256-GCM init failed: {e}")))?;
        let nonce = Nonce::from_slice(&nonce_bytes);
        let aad = build_aad(self.version, &self.scheme, &self.address);

        let plaintext = Zeroizing::new(
            cipher
                .decrypt(
                    nonce,
                    Payload {
                        msg: &ciphertext,
                        aad: &aad,
                    },
                )
                .map_err(|_| WalletError::DecryptFailed)?,
        );

        let seed_hex_str = Zeroizing::new(
            std::str::from_utf8(&plaintext)
                .map_err(|_| WalletError::DecryptFailed)?
                .to_owned(),
        );
        let seed = parse_seed_hex(&seed_hex_str)?;

        let kp = derive_keypair_from_seed(scheme, &seed)?;
        let derived_addr = derive_address(&kp);
        if derived_addr != self.address {
            return Err(WalletError::DecryptFailed);
        }

        Ok(seed)
    }

    /// Save this keystore atomically to `path` with Unix permissions `0600`.
    pub fn save_atomic(&self, path: &Path) -> Result<(), WalletError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        let json = serde_json::to_vec_pretty(self)?;
        let tmp_path = build_temp_path(path);

        let write_res = (|| -> Result<(), WalletError> {
            let mut opts = OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt as _;
                opts.mode(0o600);
            }
            let mut file = opts.open(&tmp_path)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt as _;
                fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600))?;
            }
            file.write_all(&json)?;
            file.write_all(b"\n")?;
            file.sync_all()?;
            drop(file);
            fs::rename(&tmp_path, path)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt as _;
                fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
            }
            Ok(())
        })();

        if write_res.is_err() {
            let _ = fs::remove_file(&tmp_path);
        }
        write_res
    }

    /// Load and parse a keystore JSON file from `path`.
    pub fn load(path: &Path) -> Result<Self, WalletError> {
        let raw = fs::read_to_string(path)?;
        let ks: Self = serde_json::from_str(&raw)?;
        ks.validate_header()?;
        Ok(ks)
    }
}

/// Read only the unencrypted public metadata from a keystore file without requiring a password.
pub fn read_keystore_metadata(path: &Path) -> Result<KeystoreMetadata, WalletError> {
    let ks = Keystore::load(path)?;
    Ok(ks.metadata())
}

fn build_temp_path(target: &Path) -> PathBuf {
    let mut nonce = [0u8; 8];
    OsRng.fill_bytes(&mut nonce);
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("keystore.json");
    let tmp_name = format!(".{file_name}.{}.tmp", hex::encode(nonce));
    match target.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(tmp_name),
        _ => PathBuf::from(tmp_name),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn encrypt_decrypt_roundtrip_and_aad_tamper_rejected() {
        let seed = [0x42u8; 32];
        let kdf = KdfParams::custom_with_random_salt(4096, 1, 1);
        let ks = Keystore::encrypt_with_kdf(
            &seed,
            CryptoScheme::HybridEd25519MlDsa65,
            "correct-horse-battery",
            kdf,
        )
        .unwrap();

        let decrypted = ks.decrypt_seed("correct-horse-battery").unwrap();
        assert_eq!(*decrypted, seed);

        // Wrong password fails.
        assert!(matches!(
            ks.decrypt_seed("wrong-password-1234"),
            Err(WalletError::DecryptFailed)
        ));

        // Tampering unencrypted scheme header fails AAD verification.
        let mut tampered_scheme = ks.clone();
        tampered_scheme.scheme = CryptoScheme::HybridEd25519MlDsa87
            .canonical_name()
            .to_owned();
        assert!(matches!(
            tampered_scheme.decrypt_seed("correct-horse-battery"),
            Err(WalletError::DecryptFailed)
        ));

        // Tampering address header fails AAD verification.
        let other_kp =
            derive_keypair_from_seed(CryptoScheme::HybridEd25519MlDsa65, &[0x99u8; 32]).unwrap();
        let mut tampered_addr = ks.clone();
        tampered_addr.address = derive_address(&other_kp);
        assert!(matches!(
            tampered_addr.decrypt_seed("correct-horse-battery"),
            Err(WalletError::DecryptFailed)
        ));

        // Tampering ciphertext fails tag verification.
        let mut tampered_ct = ks;
        let mut ct_bytes = hex::decode(&tampered_ct.cipher.ciphertext_hex).unwrap();
        ct_bytes[0] ^= 0x01;
        tampered_ct.cipher.ciphertext_hex = hex::encode(ct_bytes);
        assert!(matches!(
            tampered_ct.decrypt_seed("correct-horse-battery"),
            Err(WalletError::DecryptFailed)
        ));
    }

    #[test]
    fn save_atomic_sets_0600_and_metadata_needs_no_password() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("wallet.json");
        let seed = [0x11u8; 32];
        let kdf = KdfParams::custom_with_random_salt(4096, 1, 1);
        let ks = Keystore::encrypt_with_kdf(
            &seed,
            CryptoScheme::HybridEd25519MlDsa65,
            "super-secret-passphrase",
            kdf,
        )
        .unwrap();
        ks.save_atomic(&path).unwrap();

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "keystore must be mode 0600, got {mode:o}");
        }

        let meta = read_keystore_metadata(&path).unwrap();
        assert_eq!(meta.address, ks.address);
        assert_eq!(meta.scheme, "hybrid-ed25519-mldsa65");
        assert_eq!(meta.format, KEYSTORE_FORMAT);
    }

    #[test]
    fn short_password_rejected_on_encrypt() {
        let seed = [0x01u8; 32];
        assert!(matches!(
            Keystore::encrypt(&seed, CryptoScheme::HybridEd25519MlDsa65, "too-short"),
            Err(WalletError::InvalidPassword(_))
        ));
    }
}
