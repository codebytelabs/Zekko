// SPDX-License-Identifier: MIT OR Apache-2.0
//! ML-DSA-65 negative vectors from `test-vectors/mldsa65_negative_v1.json`.
//! Every listed case must be rejected.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::path::Path;
use zekko_crypto::mldsa::{MlDsaKeypair, MlDsaLevel, MlDsaPublicKey, MlDsaSignature};
use zekko_crypto::CryptoError;

fn field_str<'a>(src: &'a str, key: &str) -> &'a str {
    let needle = format!("\"{key}\": \"");
    let start = src.find(&needle).expect("field present") + needle.len();
    let end = src[start..].find('"').expect("field terminated") + start;
    &src[start..end]
}

fn field_usize(src: &str, key: &str) -> usize {
    let needle = format!("\"{key}\": ");
    let start = src.find(&needle).expect("field present") + needle.len();
    let digits: String = src[start..]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().expect("numeric field")
}

#[test]
fn mldsa65_negative_vectors_are_rejected() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../test-vectors/mldsa65_negative_v1.json");
    let src = std::fs::read_to_string(&path).expect("negative vectors file");
    assert_eq!(field_str(&src, "level"), "ML-DSA-65");

    let seed_hex = field_str(&src, "seed_hex");
    let mut seed = [0u8; 32];
    for (i, byte) in seed.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&seed_hex[i * 2..i * 2 + 2], 16).expect("seed hex");
    }
    let msg = field_str(&src, "message_utf8").as_bytes();
    let ctx = field_str(&src, "context_utf8").as_bytes();

    let level = MlDsaLevel::MlDsa65;
    let kp = MlDsaKeypair::from_seed(level, seed).unwrap();
    let pk_bytes = kp.public_key().to_bytes();
    let sk_bytes = kp.to_secret_bytes();
    let sig = kp.sign_deterministic(msg, ctx).unwrap();
    assert!(kp.public_key().verify(msg, ctx, &sig).is_ok());

    let cases = src.split("\"name\": \"").skip(1);
    let mut seen = 0usize;
    for case in cases {
        seen += 1;
        let name = &case[..case.find('"').expect("case name")];
        match field_str(case, "kind") {
            "tampered-signature" => {
                let mut bad = sig.to_bytes();
                bad[field_usize(case, "flip_byte")] ^= 0x01;
                let bad_sig = MlDsaSignature::from_bytes(level, &bad).unwrap();
                assert!(
                    matches!(
                        kp.public_key().verify(msg, ctx, &bad_sig),
                        Err(CryptoError::VerifyFailed)
                    ),
                    "{name} must be rejected"
                );
            }
            "wrong-context" => {
                let bad_ctx = field_str(case, "context_utf8").as_bytes();
                assert!(
                    matches!(
                        kp.public_key().verify(msg, bad_ctx, &sig),
                        Err(CryptoError::VerifyFailed)
                    ),
                    "{name} must be rejected"
                );
            }
            "truncated-public-key" => {
                let keep = field_usize(case, "keep_bytes");
                assert!(
                    MlDsaPublicKey::from_bytes(level, &pk_bytes[..keep]).is_err(),
                    "{name} must be rejected"
                );
            }
            "truncated-secret-key" => {
                let keep = field_usize(case, "keep_bytes");
                assert!(
                    MlDsaKeypair::from_bytes(level, &pk_bytes, &sk_bytes[..keep]).is_err(),
                    "{name} must be rejected"
                );
            }
            "truncated-signature" => {
                let keep = field_usize(case, "keep_bytes");
                assert!(
                    MlDsaSignature::from_bytes(level, &sig.as_bytes()[..keep]).is_err(),
                    "{name} must be rejected"
                );
            }
            other => panic!("unknown negative vector kind {other} in {name}"),
        }
    }
    assert_eq!(seen, 8, "all negative cases in the file are exercised");
}
