// SPDX-License-Identifier: MIT OR Apache-2.0
//! Integration tests for `zekko-scan` repo mode, keys mode, CBOM JSON, and CLI exit codes.

use std::error::Error;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

use zekko_scan::{render_cbom, render_markdown, scan_keys_file, scan_repo, Severity};

static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(prefix: &str) -> Result<Self, Box<dyn Error>> {
        let id = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let path = std::env::temp_dir().join(format!("zekko_scan_test_{prefix}_{pid}_{id}"));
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

fn create_repo_fixture(root: &std::path::Path) -> Result<(), Box<dyn Error>> {
    fs::write(root.join(".gitignore"), "ignored.pem\n")?;
    fs::write(
        root.join("ignored.pem"),
        "-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----\n",
    )?;

    fs::create_dir_all(root.join("node_modules"))?;
    fs::write(
        root.join("node_modules/ignored.js"),
        format!("const k = \"02{}\";\n", "ab".repeat(32)),
    )?;

    fs::write(
        root.join("Cargo.toml"),
        r#"[package]
name = "mock-wallet"
version = "0.1.0"
edition = "2021"

[dependencies]
k256 = "0.14.0"
pqcrypto-dilithium = "0.5"
"#,
    )?;

    fs::write(
        root.join("id_rsa.pub"),
        "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQC7mockkey user@host\n",
    )?;

    fs::write(
        root.join("Verifier.sol"),
        r#"// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract Verifier {
    function recover(bytes32 h, uint8 v, bytes32 r, bytes32 s) external pure returns (address) {
        return ecrecover(h, v, r, s);
    }
}
"#,
    )?;

    let uncompressed_pk = format!("04{}", "11".repeat(64));
    fs::write(
        root.join("genesis.json"),
        format!("{{\"validatorPubkey\": \"{uncompressed_pk}\"}}\n"),
    )?;

    Ok(())
}

#[test]
fn repo_fixture_exact_counts_and_cbom() -> Result<(), Box<dyn Error>> {
    let tmp = TempDir::new("repo")?;
    create_repo_fixture(&tmp.path)?;

    let report = scan_repo(&tmp.path)?;

    assert_eq!(report.summary.critical, 1); // id_rsa.pub
    assert_eq!(report.summary.high, 2); // k256 + genesis.json uncompressed pubkey
    assert_eq!(report.summary.medium, 2); // pqcrypto-dilithium + Verifier.sol ecrecover
    assert_eq!(report.summary.info, 0);
    assert_eq!(report.findings.len(), 5);
    assert_eq!(report.summary.quantum_readiness_score, 35); // 100 - 25 - 30 - 10 = 35
    assert!(report.exceeds_threshold(Severity::High));

    let cbom_str = render_cbom(&report)?;
    let cbom: serde_json::Value = serde_json::from_str(&cbom_str)?;
    assert_eq!(
        cbom["$schema"],
        "http://cyclonedx.org/schema/bom-1.6.schema.json"
    );
    assert_eq!(cbom["bomFormat"], "CycloneDX");
    assert_eq!(cbom["specVersion"], "1.6");
    assert!(cbom.get("summary").is_none());

    let prop_map = |val: &serde_json::Value| -> std::collections::BTreeMap<String, String> {
        val.as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| {
                Some((
                    p["name"].as_str()?.to_string(),
                    p["value"].as_str()?.to_string(),
                ))
            })
            .collect()
    };

    let root_props = prop_map(&cbom["properties"]);
    assert_eq!(
        root_props.get("zekko:criticalCount").map(String::as_str),
        Some("1")
    );
    assert_eq!(
        root_props.get("zekko:highCount").map(String::as_str),
        Some("2")
    );
    assert_eq!(
        root_props.get("zekko:mediumCount").map(String::as_str),
        Some("2")
    );
    assert_eq!(
        root_props
            .get("zekko:heuristicReadinessScore")
            .map(String::as_str),
        Some("35")
    );

    let components = cbom["components"]
        .as_array()
        .ok_or("cbom components missing")?;
    assert_eq!(components.len(), 5);
    for comp in components {
        assert_eq!(comp["type"], "cryptographic-asset");
        assert!(comp["cryptoProperties"]["assetType"].is_string());
        let alg = &comp["cryptoProperties"]["algorithmProperties"];
        assert!(alg["primitive"].is_string());
        assert!(alg.get("quantumSafe").is_none());
        assert!(alg.get("nistStatus").is_none());
        let cprops = prop_map(&comp["properties"]);
        assert!(matches!(
            cprops.get("zekko:quantumSafe").map(String::as_str),
            Some("true" | "false")
        ));
        assert!(cprops.contains_key("zekko:nistStatus"));
    }

    let md = render_markdown(&report);
    assert!(md.contains("Quantum Readiness Score"));
    assert!(md.contains("hybrid-secp256k1-mldsa65"));
    assert!(md.contains("mldsa65"));

    Ok(())
}

#[test]
fn keys_fixture_classification_and_json_support() -> Result<(), Box<dyn Error>> {
    let tmp = TempDir::new("keys")?;
    let keys_txt = tmp.path.join("keys.txt");
    let raw_65b = format!("04{}", "cd".repeat(64));
    let taproot = "bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297";
    let eth = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e";
    let zekko = "zk1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqk6rh84";

    fs::write(
        &keys_txt,
        format!("# mock export\n{taproot}\n{eth}\n{raw_65b}\n{zekko}\n"),
    )?;

    let report = scan_keys_file(&keys_txt)?;
    assert_eq!(report.summary.critical, 1);
    assert_eq!(report.summary.high, 1);
    assert_eq!(report.summary.medium, 1);
    assert_eq!(report.summary.info, 1);
    assert_eq!(report.findings.len(), 4);

    let keys_json = tmp.path.join("keys.json");
    fs::write(
        &keys_json,
        serde_json::to_string(&vec![taproot, eth, &raw_65b])?,
    )?;
    let json_report = scan_keys_file(&keys_json)?;
    assert_eq!(json_report.summary.critical, 1);
    assert_eq!(json_report.summary.high, 1);
    assert_eq!(json_report.summary.medium, 1);
    assert_eq!(json_report.summary.info, 0);

    Ok(())
}

#[test]
fn cli_fail_on_high_exits_with_code_2_and_valid_cbom() -> Result<(), Box<dyn Error>> {
    let tmp = TempDir::new("cli")?;
    create_repo_fixture(&tmp.path)?;

    let bin = env!("CARGO_BIN_EXE_zekko-scan");
    let cbom_out = tmp.path.join("cbom.json");

    let output = Command::new(bin)
        .args(["repo"])
        .arg(&tmp.path)
        .args(["--format", "cbom", "--out"])
        .arg(&cbom_out)
        .args(["--fail-on", "high"])
        .output()?;

    assert_eq!(output.status.code(), Some(2));

    let written = fs::read_to_string(&cbom_out)?;
    let parsed: serde_json::Value = serde_json::from_str(&written)?;
    assert_eq!(parsed["bomFormat"], "CycloneDX");
    assert_eq!(parsed["specVersion"], "1.6");

    // Clean directory should exit 0 even with --fail-on high.
    let clean_dir = TempDir::new("clean")?;
    fs::write(clean_dir.path.join("README.md"), "# clean repo\n")?;
    let clean_output = Command::new(bin)
        .args(["repo"])
        .arg(&clean_dir.path)
        .args(["--format", "json", "--fail-on", "high"])
        .output()?;
    assert_eq!(clean_output.status.code(), Some(0));

    Ok(())
}
