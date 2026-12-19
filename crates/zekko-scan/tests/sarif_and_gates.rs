// SPDX-License-Identifier: MIT OR Apache-2.0
//! Integration tests for SARIF 2.1.0 output, CI policy gates, and multi-chain key detection.

use std::collections::HashSet;
use std::error::Error;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

use zekko_scan::{
    render_sarif, scan_keys_file, AssetType, CryptoFinding, ScanMode, ScanReport, Severity,
};
use zekko_types::CryptoScheme;

static COUNTER: AtomicU64 = AtomicU64::new(0);

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(prefix: &str) -> Result<Self, Box<dyn Error>> {
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "zekko_scan_sarif_{prefix}_{}_{id}",
            std::process::id()
        ));
        if path.exists() {
            fs::remove_dir_all(&path)?;
        }
        fs::create_dir_all(&path)?;
        Ok(Self { path })
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn make_finding(id: &str, severity: Severity, location: &str, algo: &str) -> CryptoFinding {
    CryptoFinding {
        id: id.to_string(),
        severity,
        category: "test-category".to_string(),
        title: format!("Title for {id}"),
        description: format!("Description for {id}"),
        location: location.to_string(),
        detected_algorithm: algo.to_string(),
        primitive: "signature".to_string(),
        quantum_safe: severity == Severity::Info,
        nist_status: "vulnerable-shor".to_string(),
        asset_type: AssetType::Algorithm,
        recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
        remediation: "Migrate to hybrid PQ.".to_string(),
    }
}

#[test]
fn sarif_schema_rule_dedup_levels_and_locations() -> Result<(), Box<dyn Error>> {
    let findings = vec![
        make_finding("ZK-CRIT-001", Severity::Critical, "keys/id_rsa:1", "RSA"),
        make_finding(
            "ZK-DEP-CLS-002",
            Severity::High,
            "crates/a/Cargo.toml:12",
            "k256",
        ),
        make_finding(
            "ZK-DEP-CLS-002",
            Severity::High,
            "crates/b/Cargo.toml:34",
            "ed25519-dalek",
        ),
        make_finding(
            "ZK-EVM-001",
            Severity::Medium,
            "contracts/Verifier.sol",
            "ECDSA",
        ),
        make_finding("ZK-PQ-000", Severity::Info, "src/zero.rs:0", "ML-DSA-65"),
    ];
    let report = ScanReport::new("mock-repo", ScanMode::Repo, findings);
    let sarif_str = render_sarif(&report)?;
    let sarif: serde_json::Value = serde_json::from_str(&sarif_str)?;

    assert_eq!(
        sarif["$schema"],
        "https://json.schemastore.org/sarif-2.1.0.json"
    );
    assert_eq!(sarif["version"], "2.1.0");

    let runs = sarif["runs"].as_array().ok_or("runs missing")?;
    assert_eq!(runs.len(), 1);
    let run = &runs[0];

    let driver = &run["tool"]["driver"];
    assert_eq!(driver["name"], "zekko-scan");
    assert_eq!(driver["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(
        driver["informationUri"],
        "https://github.com/codebytelabs/Zekko"
    );

    let rules = driver["rules"].as_array().ok_or("rules missing")?;
    assert_eq!(rules.len(), 4);
    let mut rule_ids = HashSet::new();
    for rule in rules {
        let id = rule["id"].as_str().ok_or("rule id missing")?;
        assert!(rule_ids.insert(id), "duplicate rule id {id}");
        assert!(rule["name"].as_str().is_some());
        assert!(rule["shortDescription"]["text"].as_str().is_some());
        assert!(rule["help"]["text"].as_str().is_some());
    }

    let results = run["results"].as_array().ok_or("results missing")?;
    assert_eq!(results.len(), 5);

    // Report sorts findings by severity desc, then location asc, then id asc.
    assert_eq!(results[0]["ruleId"], "ZK-CRIT-001");
    assert_eq!(results[0]["level"], "error");
    assert_eq!(
        results[0]["locations"][0]["physicalLocation"]["artifactLocation"]["uri"],
        "keys/id_rsa"
    );
    assert_eq!(
        results[0]["locations"][0]["physicalLocation"]["region"]["startLine"],
        1
    );
    assert_eq!(results[0]["properties"]["severity"], "CRITICAL");
    assert_eq!(results[0]["properties"]["algorithm"], "RSA");
    assert_eq!(
        results[0]["properties"]["remediation"],
        "Migrate to hybrid PQ."
    );

    assert_eq!(results[1]["ruleId"], "ZK-DEP-CLS-002");
    assert_eq!(results[1]["level"], "error");
    assert_eq!(
        results[1]["locations"][0]["physicalLocation"]["artifactLocation"]["uri"],
        "crates/a/Cargo.toml"
    );
    assert_eq!(
        results[1]["locations"][0]["physicalLocation"]["region"]["startLine"],
        12
    );

    assert_eq!(results[2]["ruleId"], "ZK-DEP-CLS-002");
    assert_eq!(results[2]["level"], "error");
    assert_eq!(
        results[2]["locations"][0]["physicalLocation"]["region"]["startLine"],
        34
    );

    // Location without `:line` omits `region`.
    assert_eq!(results[3]["ruleId"], "ZK-EVM-001");
    assert_eq!(results[3]["level"], "warning");
    assert_eq!(
        results[3]["locations"][0]["physicalLocation"]["artifactLocation"]["uri"],
        "contracts/Verifier.sol"
    );
    assert!(results[3]["locations"][0]["physicalLocation"]["region"].is_null());

    // Location with `:0` omits `region` (SARIF requires startLine >= 1).
    assert_eq!(results[4]["ruleId"], "ZK-PQ-000");
    assert_eq!(results[4]["level"], "note");
    assert_eq!(
        results[4]["locations"][0]["physicalLocation"]["artifactLocation"]["uri"],
        "src/zero.rs"
    );
    assert!(results[4]["locations"][0]["physicalLocation"]["region"].is_null());

    Ok(())
}

#[test]
fn cli_sarif_and_policy_gates_repo_and_keys() -> Result<(), Box<dyn Error>> {
    let tmp = TempDir::new("gates")?;
    fs::write(
        tmp.path.join("Cargo.toml"),
        "[package]\nname = \"demo\"\nversion = \"0.1.0\"\n\n[dependencies]\nk256 = \"0.14.0\"\n",
    )?;
    // 1 High finding -> quantum readiness score = 85.
    let bin = env!("CARGO_BIN_EXE_zekko-scan");
    let sarif_out = tmp.path.join("report.sarif");

    // --fail-under 90 fails with exit code 2, writes SARIF first, logs gate failure to stderr.
    let out_fail_under = Command::new(bin)
        .args(["repo"])
        .arg(&tmp.path)
        .args(["--format", "sarif", "--out"])
        .arg(&sarif_out)
        .args(["--fail-under", "90"])
        .output()?;
    assert_eq!(out_fail_under.status.code(), Some(2));
    let stderr_msg = String::from_utf8_lossy(&out_fail_under.stderr);
    assert!(stderr_msg.contains("--fail-under 90"));

    let sarif_written: serde_json::Value = serde_json::from_str(&fs::read_to_string(&sarif_out)?)?;
    assert_eq!(sarif_written["version"], "2.1.0");
    assert_eq!(
        sarif_written["runs"][0]["results"]
            .as_array()
            .ok_or("results missing")?
            .len(),
        1
    );

    // --fail-under 85 passes with exit code 0 and prints SARIF to stdout.
    let out_pass_under = Command::new(bin)
        .args(["repo"])
        .arg(&tmp.path)
        .args(["--format", "sarif", "--fail-under", "85"])
        .output()?;
    assert_eq!(out_pass_under.status.code(), Some(0));
    let stdout_sarif: serde_json::Value = serde_json::from_slice(&out_pass_under.stdout)?;
    assert_eq!(stdout_sarif["version"], "2.1.0");

    // --fail-on case-insensitive LOW triggers on High finding -> exit code 2.
    let out_fail_on_low = Command::new(bin)
        .args(["repo"])
        .arg(&tmp.path)
        .args(["--format", "sarif", "--fail-on", "LOW"])
        .output()?;
    assert_eq!(out_fail_on_low.status.code(), Some(2));

    // --fail-on critical passes when highest severity is High -> exit code 0.
    let out_pass_critical = Command::new(bin)
        .args(["repo"])
        .arg(&tmp.path)
        .args(["--format", "sarif", "--fail-on", "Critical"])
        .output()?;
    assert_eq!(out_pass_critical.status.code(), Some(0));

    // Also test `keys` subcommand gates & SARIF output.
    let keys_file = tmp.path.join("wallets.txt");
    fs::write(&keys_file, "11111111111111111111111111111111\n")?;

    let keys_gate_fail = Command::new(bin)
        .args(["keys"])
        .arg(&keys_file)
        .args([
            "--format",
            "sarif",
            "--fail-under",
            "90",
            "--fail-on",
            "high",
        ])
        .output()?;
    assert_eq!(keys_gate_fail.status.code(), Some(2));
    let keys_sarif: serde_json::Value = serde_json::from_slice(&keys_gate_fail.stdout)?;
    assert_eq!(keys_sarif["version"], "2.1.0");
    assert_eq!(
        keys_sarif["runs"][0]["results"][0]["ruleId"],
        "ZK-ADDR-SOLANA-007"
    );

    let keys_gate_pass = Command::new(bin)
        .args(["keys"])
        .arg(&keys_file)
        .args([
            "--format",
            "sarif",
            "--fail-under",
            "85",
            "--fail-on",
            "critical",
        ])
        .output()?;
    assert_eq!(keys_gate_pass.status.code(), Some(0));

    Ok(())
}

#[test]
fn multichain_solana_and_cosmos_detection_preserves_btc() -> Result<(), Box<dyn Error>> {
    let tmp = TempDir::new("multichain")?;
    let keys_file = tmp.path.join("addresses.txt");

    let sol_system = "11111111111111111111111111111111"; // 32-byte all-zero Ed25519 pubkey
    let sol_wsol = "So11111111111111111111111111111111111111112"; // 43-char 32-byte Base58
    let sol_usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // 44-char 32-byte Base58
    let btc_p2pkh = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"; // 25-byte Base58
    let btc_p2sh = "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"; // 25-byte Base58
    let cosmos = "cosmos1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu"; // 45 chars
    let osmo = "osmo1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc58l5x9u"; // 43 chars
    let celestia = "celestia1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc53x9w2p"; // 47 chars
    let inj = "inj1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5x0r4p2"; // 42 chars
    let sei = "sei1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5m3q8k2"; // 42 chars
    let hex_32 = "abcdef1234567891abcdef1234567891"; // 32-char arbitrary hex (no '0')
    let hex_40 = "abcdef1234567891abcdef1234567891abcdef12"; // 40-char arbitrary hex (no '0')
    let hex_64 = "deadbeef".repeat(8); // 64-char arbitrary hex

    fs::write(
        &keys_file,
        [
            sol_system, sol_wsol, sol_usdc, btc_p2pkh, btc_p2sh, cosmos, osmo, celestia, inj, sei,
            hex_32, hex_40, &hex_64,
        ]
        .join("\n"),
    )?;

    let report = scan_keys_file(&keys_file)?;
    assert_eq!(report.findings.len(), 10);
    assert_eq!(report.summary.high, 10);

    let sol_findings: Vec<&CryptoFinding> = report
        .findings
        .iter()
        .filter(|f| f.detected_algorithm == "Ed25519 (Solana pubkey)")
        .collect();
    assert_eq!(sol_findings.len(), 3);
    for f in &sol_findings {
        assert_eq!(f.severity, Severity::High);
        assert_eq!(
            f.recommended_scheme,
            Some(CryptoScheme::HybridEd25519MlDsa65)
        );
        assert!(f.remediation.contains("@zekko/pq-sdk"));
    }

    let btc_findings: Vec<&CryptoFinding> = report
        .findings
        .iter()
        .filter(|f| f.id == "ZK-ADDR-BTC-004")
        .collect();
    assert_eq!(btc_findings.len(), 2);

    let cosmos_findings: Vec<&CryptoFinding> = report
        .findings
        .iter()
        .filter(|f| f.detected_algorithm == "secp256k1 (Cosmos Bech32)")
        .collect();
    assert_eq!(cosmos_findings.len(), 5);
    for f in &cosmos_findings {
        assert_eq!(f.severity, Severity::High);
        assert_eq!(
            f.recommended_scheme,
            Some(CryptoScheme::HybridSecp256k1MlDsa65)
        );
    }

    Ok(())
}
