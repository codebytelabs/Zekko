// SPDX-License-Identifier: MIT OR Apache-2.0
//! End-to-end CLI integration tests for `zekko-wallet`.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use serde_json::Value;
use std::fs;
use std::process::Command;
use tempfile::tempdir;
use zekko_crypto::agility::AgileKeypair;
use zekko_types::{Address, CryptoScheme};

const ALL_ZERO_MNEMONIC: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";
const ALL_ZERO_SEED_HEX: &str = "0000000000000000000000000000000000000000000000000000000000000000";
const TEST_PASSWORD: &str = "correct-horse-battery-staple";

fn wallet_bin() -> Command {
    Command::new(env!("CARGO_BIN_EXE_zekko-wallet"))
}

fn extract_field<'a>(stdout: &'a str, label: &str) -> &'a str {
    stdout
        .lines()
        .find_map(|line| line.strip_prefix(label).map(str::trim))
        .unwrap_or_else(|| panic!("missing field `{label}` in stdout:\n{stdout}"))
}

#[test]
fn new_address_restore_sign_verify_and_tamper_flow() {
    let dir = tempdir().unwrap();
    let ks_new = dir.path().join("new-wallet.json");
    let ks_restored = dir.path().join("restored-wallet.json");
    let signed_tx = dir.path().join("signed-tx.json");
    let tampered_tx = dir.path().join("tampered-tx.json");

    // 1. Create a new wallet
    let new_out = wallet_bin()
        .args([
            "new",
            "--out",
            ks_new.to_str().unwrap(),
            "--scheme",
            "standard",
            "--password-env",
            "ZEKKO_TEST_PW",
        ])
        .env("ZEKKO_TEST_PW", TEST_PASSWORD)
        .output()
        .unwrap();
    assert!(
        new_out.status.success(),
        "new failed: {}",
        String::from_utf8_lossy(&new_out.stderr)
    );
    let new_stdout = String::from_utf8(new_out.stdout).unwrap();
    let created_addr = extract_field(&new_stdout, "Address:");
    assert!(created_addr.starts_with("zk1"));

    // Last non-empty line is the 24-word recovery phrase
    let mnemonic = new_stdout
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap()
        .trim();
    assert_eq!(mnemonic.split_whitespace().count(), 24);

    // Keystore file must have mode 0600 on Unix
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let mode = fs::metadata(&ks_new).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "expected 0600 keystore perms, got {mode:o}");
    }

    // 2. `address` works without any password
    let addr_out = wallet_bin()
        .args(["address", "--keystore", ks_new.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(addr_out.status.success());
    let addr_stdout = String::from_utf8(addr_out.stdout).unwrap();
    assert_eq!(extract_field(&addr_stdout, "Address:"), created_addr);
    assert_eq!(
        extract_field(&addr_stdout, "Scheme:"),
        "hybrid-ed25519-mldsa65"
    );

    // 3. Restore from the 24 words -> MUST match address identically
    let restore_out = wallet_bin()
        .args([
            "restore",
            "--out",
            ks_restored.to_str().unwrap(),
            "--scheme",
            "standard",
            "--mnemonic-env",
            "ZEKKO_TEST_MNEMONIC",
            "--password-env",
            "ZEKKO_TEST_PW",
        ])
        .env("ZEKKO_TEST_MNEMONIC", mnemonic)
        .env("ZEKKO_TEST_PW", TEST_PASSWORD)
        .output()
        .unwrap();
    assert!(
        restore_out.status.success(),
        "restore failed: {}",
        String::from_utf8_lossy(&restore_out.stderr)
    );
    let restore_stdout = String::from_utf8(restore_out.stdout).unwrap();
    assert_eq!(extract_field(&restore_stdout, "Address:"), created_addr);
    assert!(!restore_stdout.contains(mnemonic));

    // 4. Sign offline with deliberately unreachable RPC URL (must make zero network calls)
    let recipient_kp =
        AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x77u8; 32]).unwrap();
    let recipient_addr = Address(recipient_kp.hybrid_key_id()).to_bech32m();

    let sign_out = wallet_bin()
        .args([
            "sign",
            "--offline",
            "--keystore",
            ks_restored.to_str().unwrap(),
            "--to",
            &recipient_addr,
            "--amount",
            "12.5",
            "--asset",
            "ZKO",
            "--fee",
            "0.001",
            "--nonce",
            "0",
            "--chain-id",
            "zekko-testnet-2",
            "--out",
            signed_tx.to_str().unwrap(),
            "--password-env",
            "ZEKKO_TEST_PW",
        ])
        .env("ZEKKO_TEST_PW", TEST_PASSWORD)
        .env("ZEKKO_RPC_URL", "http://127.0.0.1:1")
        .output()
        .unwrap();
    assert!(
        sign_out.status.success(),
        "sign --offline failed: {}",
        String::from_utf8_lossy(&sign_out.stderr)
    );

    // 5. Verify offline succeeds
    let verify_out = wallet_bin()
        .args(["verify", "--in", signed_tx.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(
        verify_out.status.success(),
        "verify failed: {}",
        String::from_utf8_lossy(&verify_out.stderr)
    );
    let verify_stdout = String::from_utf8(verify_out.stdout).unwrap();
    assert_eq!(extract_field(&verify_stdout, "valid:"), "true");
    assert_eq!(extract_field(&verify_stdout, "signer:"), created_addr);
    assert_eq!(
        extract_field(&verify_stdout, "domain:"),
        "zekko-testnet-2:tx:v1"
    );

    // 6. Tamper 1 byte in pq_sig -> verify MUST reject AND broadcast MUST reject
    let raw = fs::read_to_string(&signed_tx).unwrap();
    let mut doc: Value = serde_json::from_str(&raw).unwrap();
    let first_byte = doc["envelope"]["pq_sig"][0].as_u64().unwrap();
    doc["envelope"]["pq_sig"][0] = Value::from((first_byte ^ 0x01) & 0xFF);
    fs::write(&tampered_tx, serde_json::to_string_pretty(&doc).unwrap()).unwrap();

    let bad_verify = wallet_bin()
        .args(["verify", "--in", tampered_tx.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(!bad_verify.status.success(), "tampered tx must be rejected");

    let bad_broadcast = wallet_bin()
        .args([
            "broadcast",
            "--in",
            tampered_tx.to_str().unwrap(),
            "--rpc",
            "http://127.0.0.1:1",
        ])
        .output()
        .unwrap();
    assert!(
        !bad_broadcast.status.success(),
        "broadcast must reject tampered tx before hitting RPC"
    );

    // 7. Wrong password rejected on sign
    let bad_pw = wallet_bin()
        .args([
            "sign",
            "--offline",
            "--keystore",
            ks_restored.to_str().unwrap(),
            "--to",
            &recipient_addr,
            "--amount",
            "1",
            "--nonce",
            "0",
            "--out",
            signed_tx.to_str().unwrap(),
            "--password-env",
            "ZEKKO_TEST_PW",
        ])
        .env("ZEKKO_TEST_PW", "wrong-password-12345")
        .output()
        .unwrap();
    assert!(!bad_pw.status.success());
}

#[test]
fn bip39_all_zero_24_word_vector_and_seed_hex_parity() {
    let dir = tempdir().unwrap();

    for (alias, expected_scheme) in [
        ("standard", CryptoScheme::HybridEd25519MlDsa65),
        ("max", CryptoScheme::HybridEd25519MlDsa87),
        ("secp256k1", CryptoScheme::HybridSecp256k1MlDsa65),
    ] {
        let kp = AgileKeypair::from_master_seed(expected_scheme, [0u8; 32]).unwrap();
        let expected_addr = Address(kp.hybrid_key_id()).to_bech32m();

        let ks_words = dir.path().join(format!("zero-words-{alias}.json"));
        let ks_hex = dir.path().join(format!("zero-hex-{alias}.json"));

        let out_words = wallet_bin()
            .args([
                "restore",
                "--out",
                ks_words.to_str().unwrap(),
                "--scheme",
                alias,
                "--mnemonic-env",
                "ZEKKO_ZERO_MNEMONIC",
                "--password-env",
                "ZEKKO_ZERO_PW",
            ])
            .env("ZEKKO_ZERO_MNEMONIC", ALL_ZERO_MNEMONIC)
            .env("ZEKKO_ZERO_PW", TEST_PASSWORD)
            .output()
            .unwrap();
        assert!(
            out_words.status.success(),
            "restore words ({alias}) failed: {}",
            String::from_utf8_lossy(&out_words.stderr)
        );
        let words_addr =
            extract_field(&String::from_utf8(out_words.stdout).unwrap(), "Address:").to_owned();
        assert_eq!(words_addr, expected_addr);

        let out_hex = wallet_bin()
            .args([
                "restore",
                "--out",
                ks_hex.to_str().unwrap(),
                "--scheme",
                alias,
                "--seed-hex-env",
                "ZEKKO_ZERO_HEX",
                "--password-env",
                "ZEKKO_ZERO_PW",
            ])
            .env("ZEKKO_ZERO_HEX", ALL_ZERO_SEED_HEX)
            .env("ZEKKO_ZERO_PW", TEST_PASSWORD)
            .output()
            .unwrap();
        assert!(out_hex.status.success());
        let hex_addr =
            extract_field(&String::from_utf8(out_hex.stdout).unwrap(), "Address:").to_owned();
        assert_eq!(hex_addr, expected_addr);
    }
}

#[test]
fn short_password_and_missing_offline_flag_rejected() {
    let dir = tempdir().unwrap();
    let ks = dir.path().join("short.json");

    let short_out = wallet_bin()
        .args([
            "new",
            "--out",
            ks.to_str().unwrap(),
            "--password-env",
            "ZEKKO_SHORT_PW",
        ])
        .env("ZEKKO_SHORT_PW", "short")
        .output()
        .unwrap();
    assert!(!short_out.status.success());
    assert!(!ks.exists());

    let no_offline = wallet_bin()
        .args([
            "sign",
            "--keystore",
            ks.to_str().unwrap(),
            "--to",
            "zk1h089es0qeakq9qymxpyrlw0yx20t6vyhgzj68jt8e9j6ztjm5mgqgwtgkm",
            "--amount",
            "1",
            "--nonce",
            "0",
        ])
        .output()
        .unwrap();
    assert!(!no_offline.status.success());
}
