// SPDX-License-Identifier: MIT OR Apache-2.0
//! Repository scanner for PEM/SSH keys, dependency manifests, exposed pubkeys, and EVM `ecrecover`.

use std::collections::BTreeSet;
use std::path::Path;

use zekko_types::CryptoScheme;

use crate::error::ScanError;
use crate::model::{AssetType, CryptoFinding, ScanMode, ScanReport, Severity};
use crate::walker::{read_bounded_to_string, walk_repo_files, MAX_SCAN_FILE_BYTES};

const CLASSICAL_DEPS: &[&str] = &[
    "ed25519-dalek",
    "k256",
    "secp256k1",
    "ethers",
    "viem",
    "tweetnacl",
    "rsa",
    "openssl",
    "ring",
    "@noble/secp256k1",
];

const FIPS204_PQ_DEPS: &[&str] = &["fips204", "ml-dsa", "@zekko/pq-sdk", "liboqs"];

const LEGACY_ROUND3_DEPS: &[&str] = &["pqcrypto-dilithium"];

const SOURCE_EXTENSIONS: &[&str] = &["rs", "ts", "js", "sol", "json", "env"];

/// Scan a directory (or single file) in `repo` mode and return a [`ScanReport`].
pub fn scan_repo(root: &Path) -> Result<ScanReport, ScanError> {
    let files = walk_repo_files(root)?;
    let mut findings = Vec::new();

    for path in &files {
        let content = match read_bounded_to_string(path, MAX_SCAN_FILE_BYTES) {
            Ok(c) => c,
            Err(_) => continue, // Skip non-UTF-8 or concurrently grown files cleanly.
        };

        let rel_path = display_path(root, path);

        if is_key_file(path) {
            scan_key_file(&rel_path, &content, &mut findings);
        }

        if let Some(file_name) = path.file_name().and_then(|n| n.to_str()) {
            match file_name {
                "Cargo.toml" => scan_cargo_toml(&rel_path, &content, &mut findings),
                "package.json" => scan_package_json(&rel_path, &content, &mut findings),
                "go.mod" => scan_line_manifest(&rel_path, &content, &mut findings),
                "requirements.txt" => scan_requirements_txt(&rel_path, &content, &mut findings),
                _ => {}
            }
        }

        if is_source_or_config_file(path) {
            scan_source_patterns(&rel_path, path, &content, &mut findings);
        }
    }

    Ok(ScanReport::new(
        root.display().to_string(),
        ScanMode::Repo,
        findings,
    ))
}

fn display_path(root: &Path, path: &Path) -> String {
    if root.is_dir() {
        if let Ok(rel) = path.strip_prefix(root) {
            return rel.to_string_lossy().replace('\\', "/");
        }
    }
    if root == path {
        if let Some(name) = path.file_name() {
            return name.to_string_lossy().into_owned();
        }
    }
    path.to_string_lossy().replace('\\', "/")
}

fn is_key_file(path: &Path) -> bool {
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if matches!(
        file_name,
        "id_rsa" | "id_ecdsa" | "id_ed25519" | "id_rsa.pub" | "id_ecdsa.pub" | "id_ed25519.pub"
    ) {
        return true;
    }
    matches!(
        path.extension().and_then(|e| e.to_str()),
        Some("pem" | "key" | "pub")
    )
}

fn is_source_or_config_file(path: &Path) -> bool {
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if file_name == ".env" || file_name.starts_with(".env.") {
        return true;
    }
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| SOURCE_EXTENSIONS.contains(&ext))
}

fn scan_key_file(rel_path: &str, content: &str, findings: &mut Vec<CryptoFinding>) {
    for (idx, line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let loc = format!("{rel_path}:{line_no}");

        if line.contains("BEGIN RSA PRIVATE KEY") || line.contains("ssh-rsa") {
            findings.push(CryptoFinding {
                id: "ZK-KEY-RSA-001".to_string(),
                severity: Severity::Critical,
                category: "pem-ssh-key".to_string(),
                title: "Shor-vulnerable RSA key material".to_string(),
                description: "RSA keys are completely broken by Shor's algorithm on a cryptographically relevant quantum computer (CRQC).".to_string(),
                location: loc,
                detected_algorithm: "RSA".to_string(),
                primitive: "signature".to_string(),
                quantum_safe: false,
                nist_status: "vulnerable-shor".to_string(),
                asset_type: AssetType::RelatedCryptoMaterial,
                recommended_scheme: Some(CryptoScheme::MlDsa65),
                remediation: format!(
                    "Rotate to NIST FIPS 204 {} or {}.",
                    CryptoScheme::MlDsa65.canonical_name(),
                    CryptoScheme::HybridEd25519MlDsa65.canonical_name()
                ),
            });
        } else if line.contains("BEGIN EC PRIVATE KEY")
            || line.contains("ecdsa-sha2-nistp256")
            || line.contains("ecdsa-sha2-nistp384")
            || line.contains("ecdsa-sha2-nistp521")
        {
            findings.push(CryptoFinding {
                id: "ZK-KEY-ECDSA-002".to_string(),
                severity: Severity::High,
                category: "pem-ssh-key".to_string(),
                title: "Shor-vulnerable ECDSA key material".to_string(),
                description: "Elliptic-curve keys (NIST P-256/384/521 or secp256k1) are vulnerable to Shor's algorithm.".to_string(),
                location: loc,
                detected_algorithm: "ECDSA".to_string(),
                primitive: "signature".to_string(),
                quantum_safe: false,
                nist_status: "vulnerable-shor".to_string(),
                asset_type: AssetType::RelatedCryptoMaterial,
                recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
                remediation: format!(
                    "Migrate to hybrid signing ({}) or pure FIPS 204 ({}).",
                    CryptoScheme::HybridSecp256k1MlDsa65.canonical_name(),
                    CryptoScheme::MlDsa65.canonical_name()
                ),
            });
        } else if line.contains("ssh-ed25519") {
            findings.push(CryptoFinding {
                id: "ZK-KEY-ED25519-003".to_string(),
                severity: Severity::High,
                category: "pem-ssh-key".to_string(),
                title: "Shor-vulnerable Ed25519 key material".to_string(),
                description: "Ed25519 keys are vulnerable to Shor's algorithm on a CRQC."
                    .to_string(),
                location: loc,
                detected_algorithm: "Ed25519".to_string(),
                primitive: "signature".to_string(),
                quantum_safe: false,
                nist_status: "vulnerable-shor".to_string(),
                asset_type: AssetType::RelatedCryptoMaterial,
                recommended_scheme: Some(CryptoScheme::HybridEd25519MlDsa65),
                remediation: format!(
                    "Upgrade to hybrid Ed25519 + ML-DSA-65 ({}).",
                    CryptoScheme::HybridEd25519MlDsa65.canonical_name()
                ),
            });
        }
    }
}

fn recommend_scheme_for_dep(dep: &str) -> CryptoScheme {
    match dep {
        "ed25519-dalek" | "tweetnacl" => CryptoScheme::HybridEd25519MlDsa65,
        "k256" | "secp256k1" | "ethers" | "viem" | "@noble/secp256k1" => {
            CryptoScheme::HybridSecp256k1MlDsa65
        }
        _ => CryptoScheme::MlDsa65,
    }
}

fn emit_manifest_findings(
    rel_path: &str,
    deps_with_lines: &[(String, usize)],
    findings: &mut Vec<CryptoFinding>,
) {
    let has_fips204_pq = deps_with_lines
        .iter()
        .any(|(name, _)| FIPS204_PQ_DEPS.contains(&name.as_str()));

    for (dep, line_no) in deps_with_lines {
        let loc = format!("{rel_path}:{line_no}");
        if LEGACY_ROUND3_DEPS.contains(&dep.as_str()) {
            findings.push(CryptoFinding {
                id: "ZK-DEP-R3-001".to_string(),
                severity: Severity::Medium,
                category: "dependency-manifest".to_string(),
                title: format!("Legacy Round-3 Dilithium dependency `{dep}`"),
                description:
                    "Non-final Round-3 Dilithium C-FFI; migrate to pure-Rust NIST FIPS 204 ML-DSA."
                        .to_string(),
                location: loc,
                detected_algorithm: dep.clone(),
                primitive: "signature".to_string(),
                quantum_safe: false,
                nist_status: "round3-non-final".to_string(),
                asset_type: AssetType::Algorithm,
                recommended_scheme: Some(CryptoScheme::MlDsa65),
                remediation: format!(
                    "Replace `{dep}` with `fips204 = \"0.5.1\"` using `{}`.",
                    CryptoScheme::MlDsa65.canonical_name()
                ),
            });
        } else if FIPS204_PQ_DEPS.contains(&dep.as_str()) {
            findings.push(CryptoFinding {
                id: "ZK-DEP-PQ-000".to_string(),
                severity: Severity::Info,
                category: "dependency-manifest".to_string(),
                title: format!("FIPS 204 post-quantum dependency `{dep}` detected"),
                description: "Post-quantum ML-DSA / hybrid dependency present in manifest."
                    .to_string(),
                location: loc,
                detected_algorithm: dep.clone(),
                primitive: "signature".to_string(),
                quantum_safe: true,
                nist_status: "fips-204-finalized".to_string(),
                asset_type: AssetType::Algorithm,
                recommended_scheme: None,
                remediation:
                    "No action required; ensure hybrid or ML-DSA-65/87 is enforced at runtime."
                        .to_string(),
            });
        } else if CLASSICAL_DEPS.contains(&dep.as_str()) && !has_fips204_pq {
            let scheme = recommend_scheme_for_dep(dep);
            findings.push(CryptoFinding {
                id: "ZK-DEP-CLS-002".to_string(),
                severity: Severity::High,
                category: "dependency-manifest".to_string(),
                title: format!("Classical-only crypto dependency `{dep}`"),
                description: "Classical-only signing dependency; no PQ hybrid layer detected."
                    .to_string(),
                location: loc,
                detected_algorithm: dep.clone(),
                primitive: "signature".to_string(),
                quantum_safe: false,
                nist_status: "vulnerable-shor".to_string(),
                asset_type: AssetType::Algorithm,
                recommended_scheme: Some(scheme),
                remediation: format!(
                    "Add `fips204` or `@zekko/pq-sdk` and migrate to `{}`.",
                    scheme.canonical_name()
                ),
            });
        }
    }
}

fn scan_cargo_toml(rel_path: &str, content: &str, findings: &mut Vec<CryptoFinding>) {
    let mut deps = BTreeSet::new();
    if let Ok(doc) = toml::from_str::<toml::Value>(content) {
        for section in ["dependencies", "dev-dependencies", "build-dependencies"] {
            if let Some(table) = doc.get(section).and_then(|v| v.as_table()) {
                for key in table.keys() {
                    deps.insert(key.clone());
                }
            }
        }
        if let Some(ws_deps) = doc
            .get("workspace")
            .and_then(|w| w.get("dependencies"))
            .and_then(|v| v.as_table())
        {
            for key in ws_deps.keys() {
                deps.insert(key.clone());
            }
        }
    }

    let mut deps_with_lines = Vec::new();
    for dep in deps {
        let line_no = find_first_line(content, &dep).unwrap_or(1);
        deps_with_lines.push((dep, line_no));
    }

    emit_manifest_findings(rel_path, &deps_with_lines, findings);
}

fn scan_package_json(rel_path: &str, content: &str, findings: &mut Vec<CryptoFinding>) {
    let mut deps = BTreeSet::new();
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(content) {
        for section in [
            "dependencies",
            "devDependencies",
            "peerDependencies",
            "optionalDependencies",
        ] {
            if let Some(obj) = json.get(section).and_then(|v| v.as_object()) {
                for key in obj.keys() {
                    deps.insert(key.clone());
                }
            }
        }
    }

    let mut deps_with_lines = Vec::new();
    for dep in deps {
        let line_no = find_first_line(content, &dep).unwrap_or(1);
        deps_with_lines.push((dep, line_no));
    }

    emit_manifest_findings(rel_path, &deps_with_lines, findings);
}

fn scan_line_manifest(rel_path: &str, content: &str, findings: &mut Vec<CryptoFinding>) {
    let mut deps_with_lines = Vec::new();
    for (idx, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("//") || trimmed.starts_with('#') {
            continue;
        }
        for &candidate in CLASSICAL_DEPS
            .iter()
            .chain(FIPS204_PQ_DEPS.iter())
            .chain(LEGACY_ROUND3_DEPS.iter())
        {
            if trimmed.contains(candidate) {
                deps_with_lines.push((candidate.to_string(), idx + 1));
            }
        }
    }
    emit_manifest_findings(rel_path, &deps_with_lines, findings);
}

fn scan_requirements_txt(rel_path: &str, content: &str, findings: &mut Vec<CryptoFinding>) {
    let mut deps_with_lines = Vec::new();
    for (idx, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let pkg = trimmed
            .split(&['=', '<', '>', '!', '~', ';', '['][..])
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if !pkg.is_empty() {
            deps_with_lines.push((pkg, idx + 1));
        }
    }
    emit_manifest_findings(rel_path, &deps_with_lines, findings);
}

fn find_first_line(content: &str, needle: &str) -> Option<usize> {
    content
        .lines()
        .enumerate()
        .find(|(_, line)| line.contains(needle))
        .map(|(idx, _)| idx + 1)
}

fn scan_source_patterns(
    rel_path: &str,
    path: &Path,
    content: &str,
    findings: &mut Vec<CryptoFinding>,
) {
    let is_sol = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e == "sol");

    for (idx, line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let loc = format!("{rel_path}:{line_no}");

        if has_exposed_secp256k1_pubkey(line) {
            findings.push(CryptoFinding {
                id: "ZK-EXP-SECP256K1-001".to_string(),
                severity: Severity::High,
                category: "exposed-key-material".to_string(),
                title: "Hardcoded or exposed secp256k1 public key".to_string(),
                description: "Raw compressed (33B) or uncompressed (65B) secp256k1 public key detected in source/config; exposes key directly to Shor's algorithm.".to_string(),
                location: loc.clone(),
                detected_algorithm: "secp256k1".to_string(),
                primitive: "signature".to_string(),
                quantum_safe: false,
                nist_status: "vulnerable-shor".to_string(),
                asset_type: AssetType::RelatedCryptoMaterial,
                recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
                remediation: format!(
                    "Migrate exposed key material to `{}` and hash/hide public keys behind Bech32m `zk1...` addresses.",
                    CryptoScheme::HybridSecp256k1MlDsa65.canonical_name()
                ),
            });
        }

        if is_sol && contains_ecrecover_call(line) {
            findings.push(CryptoFinding {
                id: "ZK-EVM-ECRECOVER-001".to_string(),
                severity: Severity::Medium,
                category: "evm-ecrecover".to_string(),
                title: "Solidity `ecrecover` ECDSA verification".to_string(),
                description: "EVM ECDSA ecrecover; plan EIP-8051/EIP-8141 PQ AA migration."
                    .to_string(),
                location: loc,
                detected_algorithm: "ECDSA-secp256k1".to_string(),
                primitive: "signature".to_string(),
                quantum_safe: false,
                nist_status: "vulnerable-shor".to_string(),
                asset_type: AssetType::Algorithm,
                recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
                remediation: format!(
                    "Plan EIP-8051/EIP-8141 account-abstraction migration using `{}`.",
                    CryptoScheme::HybridSecp256k1MlDsa65.canonical_name()
                ),
            });
        }
    }
}

/// Detect bounded hex strings matching uncompressed (130 hex, `04...`) or compressed (66 hex, `02...`/`03...`) secp256k1 pubkeys.
pub fn has_exposed_secp256k1_pubkey(line: &str) -> bool {
    let bytes = line.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;

    while i < len {
        if bytes[i].is_ascii_hexdigit() {
            let prev_is_alnum =
                i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_');
            if prev_is_alnum {
                while i < len && bytes[i].is_ascii_hexdigit() {
                    i += 1;
                }
                continue;
            }

            // Optional `0x` / `0X` prefix
            let hex_start = if i + 2 <= len
                && bytes[i] == b'0'
                && (bytes[i + 1] == b'x' || bytes[i + 1] == b'X')
            {
                i + 2
            } else {
                i
            };

            let mut j = hex_start;
            while j < len && bytes[j].is_ascii_hexdigit() {
                j += 1;
            }

            let next_is_alnum = j < len && (bytes[j].is_ascii_alphanumeric() || bytes[j] == b'_');
            if !next_is_alnum {
                let hex_slice = &line[hex_start..j];
                let hex_len = hex_slice.len();
                let lower = hex_slice.get(..2).map(str::to_ascii_lowercase);
                if (hex_len == 130 && lower.as_deref() == Some("04"))
                    || (hex_len == 66
                        && (lower.as_deref() == Some("02") || lower.as_deref() == Some("03")))
                {
                    return true;
                }
            }

            i = j;
        } else {
            i += 1;
        }
    }

    false
}

fn contains_ecrecover_call(line: &str) -> bool {
    let bytes = line.as_bytes();
    let needle = b"ecrecover";
    let mut idx = 0usize;

    while let Some(pos) = line[idx..].find("ecrecover") {
        let abs = idx + pos;
        let before_ok =
            abs == 0 || (!bytes[abs - 1].is_ascii_alphanumeric() && bytes[abs - 1] != b'_');
        let after_idx = abs + needle.len();
        if before_ok {
            let rest = line[after_idx..].trim_start();
            if rest.starts_with('(') {
                return true;
            }
        }
        idx = after_idx;
    }

    false
}
