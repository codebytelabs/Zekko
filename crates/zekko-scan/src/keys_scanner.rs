// SPDX-License-Identifier: MIT OR Apache-2.0
//! Wallet address and public key export scanner (`keys` mode).

use std::fs;
use std::path::Path;

use zekko_types::CryptoScheme;

use crate::error::ScanError;
use crate::model::{AssetType, CryptoFinding, ScanMode, ScanReport, Severity};
use crate::walker::{is_binary_file, read_bounded_to_string, MAX_SCAN_FILE_BYTES};

/// Scan a newline-delimited or JSON file of wallet addresses / public keys.
pub fn scan_keys_file(path: &Path) -> Result<ScanReport, ScanError> {
    if !path.exists() {
        return Err(ScanError::InvalidTarget {
            path: path.to_path_buf(),
            reason: "keys file does not exist".to_string(),
        });
    }
    if !path.is_file() {
        return Err(ScanError::InvalidTarget {
            path: path.to_path_buf(),
            reason: "keys target must be a file".to_string(),
        });
    }

    let meta = fs::metadata(path).map_err(|source| ScanError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    if meta.len() > MAX_SCAN_FILE_BYTES {
        return Err(ScanError::InvalidTarget {
            path: path.to_path_buf(),
            reason: format!(
                "keys file exceeds maximum size of {} bytes",
                MAX_SCAN_FILE_BYTES
            ),
        });
    }
    if is_binary_file(path)? {
        return Err(ScanError::InvalidTarget {
            path: path.to_path_buf(),
            reason: "keys file appears to be binary".to_string(),
        });
    }

    let content = read_bounded_to_string(path, MAX_SCAN_FILE_BYTES)?;

    let entries = parse_key_entries(path, &content)?;
    let file_label = path.to_string_lossy().replace('\\', "/");
    let mut findings = Vec::new();

    for (line_no, entry) in entries {
        let loc = format!("{file_label}:{line_no}");
        if let Some(finding) = classify_key_entry(&entry, loc) {
            findings.push(finding);
        }
    }

    Ok(ScanReport::new(
        path.display().to_string(),
        ScanMode::Keys,
        findings,
    ))
}

fn parse_key_entries(path: &Path, content: &str) -> Result<Vec<(usize, String)>, ScanError> {
    let trimmed = content.trim();
    if trimmed.starts_with('[') || trimmed.starts_with('{') {
        let val: serde_json::Value =
            serde_json::from_str(trimmed).map_err(|e| ScanError::Parse {
                path: path.to_path_buf(),
                reason: e.to_string(),
            })?;

        let arr = if let Some(a) = val.as_array() {
            a
        } else if let Some(a) = val.get("keys").and_then(|v| v.as_array()) {
            a
        } else if let Some(a) = val.get("addresses").and_then(|v| v.as_array()) {
            a
        } else {
            return Err(ScanError::Parse {
                path: path.to_path_buf(),
                reason:
                    "JSON must be an array of strings or an object with `keys`/`addresses` array"
                        .to_string(),
            });
        };

        let mut out = Vec::with_capacity(arr.len());
        for (idx, item) in arr.iter().enumerate() {
            let s = item.as_str().ok_or_else(|| ScanError::Parse {
                path: path.to_path_buf(),
                reason: format!("JSON entry at index {idx} is not a string"),
            })?;
            let clean = s.trim();
            if !clean.is_empty() {
                out.push((idx + 1, clean.to_string()));
            }
        }
        return Ok(out);
    }

    let mut out = Vec::new();
    for (idx, line) in content.lines().enumerate() {
        let clean = line.trim();
        if clean.is_empty() || clean.starts_with('#') {
            continue;
        }
        out.push((idx + 1, clean.to_string()));
    }
    Ok(out)
}

fn classify_key_entry(entry: &str, location: String) -> Option<CryptoFinding> {
    if is_raw_secp256k1_pubkey(entry) || is_p2pk_entry(entry) {
        return Some(CryptoFinding {
            id: "ZK-ADDR-P2PK-001".to_string(),
            severity: Severity::Critical,
            category: "public-key-address".to_string(),
            title: "Exposed raw secp256k1 public key / P2PK".to_string(),
            description: "Public key exposed directly — immediate Shor target once CRQC arrives."
                .to_string(),
            location,
            detected_algorithm: "secp256k1".to_string(),
            primitive: "signature".to_string(),
            quantum_safe: false,
            nist_status: "vulnerable-shor".to_string(),
            asset_type: AssetType::RelatedCryptoMaterial,
            recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
            remediation: format!(
                "Sweep funds immediately to a PQ-hybrid address using `{}`.",
                CryptoScheme::HybridSecp256k1MlDsa65.canonical_name()
            ),
        });
    }

    let lower = entry.to_ascii_lowercase();
    if lower.starts_with("bc1p")
        && lower.len() >= 14
        && lower.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return Some(CryptoFinding {
            id: "ZK-ADDR-TAPROOT-002".to_string(),
            severity: Severity::High,
            category: "public-key-address".to_string(),
            title: "Bitcoin Taproot (bc1p) address".to_string(),
            description: "Taproot (`bc1p...`) exposes the tweaked x-only secp256k1 public key directly on-chain — vulnerable to Shor's algorithm.".to_string(),
            location,
            detected_algorithm: "secp256k1-schnorr".to_string(),
            primitive: "signature".to_string(),
            quantum_safe: false,
            nist_status: "vulnerable-shor".to_string(),
            asset_type: AssetType::RelatedCryptoMaterial,
            recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
            remediation: format!(
                "Migrate Taproot custody to `{}` before CRQC arrival.",
                CryptoScheme::HybridSecp256k1MlDsa65.canonical_name()
            ),
        });
    }

    if lower.starts_with("bc1q")
        && lower.len() >= 14
        && lower.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return Some(CryptoFinding {
            id: "ZK-ADDR-SEGWIT-003".to_string(),
            severity: Severity::High,
            category: "public-key-address".to_string(),
            title: "Bitcoin SegWit (bc1q) address".to_string(),
            description: "Bitcoin SegWit (`bc1q...`) relies on secp256k1 ECDSA; public key is exposed upon spend or address reuse.".to_string(),
            location,
            detected_algorithm: "secp256k1-ecdsa".to_string(),
            primitive: "signature".to_string(),
            quantum_safe: false,
            nist_status: "vulnerable-shor".to_string(),
            asset_type: AssetType::RelatedCryptoMaterial,
            recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
            remediation: format!(
                "Plan migration to PQ-hybrid custody (`{}`).",
                CryptoScheme::HybridSecp256k1MlDsa65.canonical_name()
            ),
        });
    }

    if is_btc_legacy_base58(entry) {
        return Some(CryptoFinding {
            id: "ZK-ADDR-BTC-004".to_string(),
            severity: Severity::High,
            category: "public-key-address".to_string(),
            title: "Bitcoin legacy P2PKH / P2SH address".to_string(),
            description: "Legacy Bitcoin address (`1...`/`3...`) relies on secp256k1 ECDSA; any spend exposes the public key on-chain.".to_string(),
            location,
            detected_algorithm: "secp256k1-ecdsa".to_string(),
            primitive: "signature".to_string(),
            quantum_safe: false,
            nist_status: "vulnerable-shor".to_string(),
            asset_type: AssetType::RelatedCryptoMaterial,
            recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
            remediation: format!(
                "Avoid address reuse and migrate to `{}`.",
                CryptoScheme::HybridSecp256k1MlDsa65.canonical_name()
            ),
        });
    }

    if is_eth_address(entry) {
        return Some(CryptoFinding {
            id: "ZK-ADDR-ETH-005".to_string(),
            severity: Severity::Medium,
            category: "public-key-address".to_string(),
            title: "Ethereum (0x) address".to_string(),
            description: "Safe until first outgoing tx exposes pubkey; upgrade to hybrid custody."
                .to_string(),
            location,
            detected_algorithm: "secp256k1-ecdsa".to_string(),
            primitive: "signature".to_string(),
            quantum_safe: false,
            nist_status: "hash-protected-until-spend".to_string(),
            asset_type: AssetType::RelatedCryptoMaterial,
            recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
            remediation: format!(
                "Plan EIP-8051/EIP-8141 smart-account migration using `{}`.",
                CryptoScheme::HybridSecp256k1MlDsa65.canonical_name()
            ),
        });
    }

    if lower.starts_with("zk1")
        && lower.len() >= 14
        && lower.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return Some(CryptoFinding {
            id: "ZK-ADDR-ZEKKO-006".to_string(),
            severity: Severity::Info,
            category: "public-key-address".to_string(),
            title: "Zekko Bech32m (zk1) address".to_string(),
            description: "Verify hybrid `ML-DSA-65` scheme enabled.".to_string(),
            location,
            detected_algorithm: "ML-DSA-65 / Hybrid".to_string(),
            primitive: "signature".to_string(),
            quantum_safe: true,
            nist_status: "fips-204-finalized".to_string(),
            asset_type: AssetType::RelatedCryptoMaterial,
            recommended_scheme: Some(CryptoScheme::HybridEd25519MlDsa65),
            remediation: format!(
                "Confirm wallet enforces `{}` or `{}`.",
                CryptoScheme::HybridEd25519MlDsa65.canonical_name(),
                CryptoScheme::MlDsa65.canonical_name()
            ),
        });
    }

    if is_cosmos_bech32(entry) {
        return Some(CryptoFinding {
            id: "ZK-ADDR-COSMOS-008".to_string(),
            severity: Severity::High,
            category: "public-key-address".to_string(),
            title: "Cosmos ecosystem Bech32 address".to_string(),
            description: "Cosmos Bech32 address relies on secp256k1 ECDSA; public key is exposed on-chain upon first transaction.".to_string(),
            location,
            detected_algorithm: "secp256k1 (Cosmos Bech32)".to_string(),
            primitive: "signature".to_string(),
            quantum_safe: false,
            nist_status: "vulnerable-shor".to_string(),
            asset_type: AssetType::RelatedCryptoMaterial,
            recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
            remediation: format!(
                "Migrate secp256k1 custody to `{}` before CRQC arrival.",
                CryptoScheme::HybridSecp256k1MlDsa65.canonical_name()
            ),
        });
    }

    if is_solana_pubkey_base58(entry) {
        return Some(CryptoFinding {
            id: "ZK-ADDR-SOLANA-007".to_string(),
            severity: Severity::High,
            category: "public-key-address".to_string(),
            title: "Solana Ed25519 public key / address".to_string(),
            description: "Solana address is a raw 32-byte Ed25519 public key exposed directly on-chain — vulnerable to Shor's algorithm.".to_string(),
            location,
            detected_algorithm: "Ed25519 (Solana pubkey)".to_string(),
            primitive: "signature".to_string(),
            quantum_safe: false,
            nist_status: "vulnerable-shor".to_string(),
            asset_type: AssetType::RelatedCryptoMaterial,
            recommended_scheme: Some(CryptoScheme::HybridEd25519MlDsa65),
            remediation: format!(
                "Migrate Ed25519 custody to `{}` via `@zekko/pq-sdk`.",
                CryptoScheme::HybridEd25519MlDsa65.canonical_name()
            ),
        });
    }

    None
}

fn is_raw_secp256k1_pubkey(s: &str) -> bool {
    let hex_part = s
        .strip_prefix("0x")
        .or_else(|| s.strip_prefix("0X"))
        .unwrap_or(s);

    if !hex_part.chars().all(|c| c.is_ascii_hexdigit()) {
        return false;
    }

    let lower_prefix = hex_part.get(..2).map(str::to_ascii_lowercase);
    (hex_part.len() == 130 && lower_prefix.as_deref() == Some("04"))
        || (hex_part.len() == 66
            && (lower_prefix.as_deref() == Some("02") || lower_prefix.as_deref() == Some("03")))
}

fn is_p2pk_entry(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    lower.starts_with("p2pk:") || lower == "p2pk"
}

fn is_btc_legacy_base58(s: &str) -> bool {
    (s.starts_with('1') || s.starts_with('3'))
        && (25..=35).contains(&s.len())
        && decode_base58(s).is_some_and(|bytes| bytes.len() == 25)
}

fn is_solana_pubkey_base58(s: &str) -> bool {
    (32..=44).contains(&s.len()) && decode_base58(s).is_some_and(|bytes| bytes.len() == 32)
}

fn decode_base58(s: &str) -> Option<Vec<u8>> {
    const ALPHABET: &[u8; 58] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    if s.is_empty() || !s.is_ascii() {
        return None;
    }

    let bytes = s.as_bytes();
    let leading_ones = bytes.iter().take_while(|&&b| b == b'1').count();
    let mut digits: Vec<u8> = Vec::with_capacity(bytes.len());

    for &b in &bytes[leading_ones..] {
        let pos = ALPHABET.iter().position(|&c| c == b)?;
        let mut carry = u32::try_from(pos).ok()?;
        for d in &mut digits {
            carry = carry.checked_add(u32::from(*d).checked_mul(58)?)?;
            *d = (carry & 0xff) as u8;
            carry >>= 8;
        }
        while carry > 0 {
            digits.push((carry & 0xff) as u8);
            carry >>= 8;
        }
    }

    let mut out = vec![0u8; leading_ones];
    out.extend(digits.into_iter().rev());
    Some(out)
}

fn is_cosmos_bech32(s: &str) -> bool {
    const PREFIXES: &[&str] = &["cosmos1", "osmo1", "celestia1", "inj1", "sei1"];
    const BECH32_CHARSET: &str = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

    let is_single_case =
        s.chars().all(|c| !c.is_ascii_uppercase()) || s.chars().all(|c| !c.is_ascii_lowercase());
    if !is_single_case || !(39..=65).contains(&s.len()) {
        return false;
    }

    let lower = s.to_ascii_lowercase();
    PREFIXES.iter().any(|prefix| {
        lower.strip_prefix(prefix).is_some_and(|data| {
            !data.is_empty() && data.chars().all(|c| BECH32_CHARSET.contains(c))
        })
    })
}

fn is_eth_address(s: &str) -> bool {
    if let Some(hex_part) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
        hex_part.len() == 40 && hex_part.chars().all(|c| c.is_ascii_hexdigit())
    } else {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_file(label: &str) -> PathBuf {
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "zekko_keys_test_{label}_{}_{id}.txt",
            std::process::id()
        ))
    }

    #[test]
    fn oversized_keys_file_rejected() -> Result<(), Box<dyn Error>> {
        let path = temp_file("oversized");
        let payload = vec![b'a'; (MAX_SCAN_FILE_BYTES as usize) + 1];
        fs::write(&path, payload)?;

        let res = scan_keys_file(&path);
        let _ = fs::remove_file(&path);

        assert!(matches!(res, Err(ScanError::InvalidTarget { .. })));
        Ok(())
    }

    #[test]
    fn binary_keys_file_rejected() -> Result<(), Box<dyn Error>> {
        let path = temp_file("binary");
        fs::write(&path, b"0x742d35Cc6634C0532925a3b844Bc454e4438f44e\0binary")?;

        let res = scan_keys_file(&path);
        let _ = fs::remove_file(&path);

        assert!(matches!(res, Err(ScanError::InvalidTarget { .. })));
        Ok(())
    }
}
