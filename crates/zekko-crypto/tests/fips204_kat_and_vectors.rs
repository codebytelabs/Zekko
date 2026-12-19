// SPDX-License-Identifier: MIT OR Apache-2.0
//! NIST FIPS 204 ML-DSA KAT invariants and cross-language hybrid envelope vector verification.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::HashSet;
use std::path::Path;
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_crypto::mldsa::{MlDsaKeypair, MlDsaLevel, MlDsaPublicKey, MlDsaSignature};
use zekko_crypto::CryptoError;
use zekko_types::{CryptoScheme, HybridEnvelope};

// ---------------------------------------------------------------------------
// Minimal dependency-free JSON reader for test-vectors/hybrid_envelope_v1.json
// (delegates `envelope` parsing directly to `HybridEnvelope::from_json`).
// ---------------------------------------------------------------------------

struct VectorRecord {
    scheme: String,
    scheme_id: u8,
    seed_hex: String,
    expected_key_id_hex: String,
    expected_classical_pk_len: usize,
    expected_pq_pk_len: usize,
    expected_classical_sig_len: usize,
    expected_pq_sig_len: usize,
    domain: String,
    payload_utf8: String,
    envelope: HybridEnvelope,
}

struct JsonScanner<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonScanner<'a> {
    fn new(src: &'a str) -> Self {
        Self {
            src,
            bytes: src.as_bytes(),
            pos: 0,
        }
    }

    fn skip_ws(&mut self) {
        while let Some(&b) = self.bytes.get(self.pos) {
            if matches!(b, b' ' | b'\n' | b'\r' | b'\t') {
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    fn expect_byte(&mut self, expected: u8) {
        self.skip_ws();
        assert_eq!(
            self.bytes.get(self.pos).copied(),
            Some(expected),
            "expected '{}' at byte {}",
            expected as char,
            self.pos
        );
        self.pos += 1;
    }

    fn peek_byte(&mut self) -> Option<u8> {
        self.skip_ws();
        self.bytes.get(self.pos).copied()
    }

    fn parse_string(&mut self) -> String {
        self.expect_byte(b'"');
        let mut out = String::new();
        while let Some(&b) = self.bytes.get(self.pos) {
            self.pos += 1;
            if b == b'"' {
                return out;
            }
            if b == b'\\' {
                let esc = *self
                    .bytes
                    .get(self.pos)
                    .expect("unterminated escape in json string");
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    other => panic!("unexpected escape \\{}", other as char),
                }
            } else {
                // Advance UTF-8 char cleanly when non-ASCII appears, though vectors are ASCII.
                let start = self.pos - 1;
                let ch = self.src[start..]
                    .chars()
                    .next()
                    .expect("valid utf-8 in json string");
                self.pos = start + ch.len_utf8();
                out.push(ch);
            }
        }
        panic!("unterminated json string");
    }

    fn parse_u64(&mut self) -> u64 {
        self.skip_ws();
        let start = self.pos;
        while let Some(&b) = self.bytes.get(self.pos) {
            if b.is_ascii_digit() {
                self.pos += 1;
            } else {
                break;
            }
        }
        assert!(self.pos > start, "expected integer at byte {start}");
        self.src[start..self.pos].parse::<u64>().expect("valid u64")
    }

    fn capture_raw_balanced(&mut self, open: u8, close: u8) -> &'a str {
        self.skip_ws();
        let start = self.pos;
        assert_eq!(
            self.bytes.get(self.pos).copied(),
            Some(open),
            "expected '{}' at byte {start}",
            open as char
        );
        let mut depth = 0usize;
        let mut in_str = false;
        while let Some(&b) = self.bytes.get(self.pos) {
            self.pos += 1;
            if in_str {
                if b == b'\\' {
                    self.pos += 1;
                } else if b == b'"' {
                    in_str = false;
                }
            } else if b == b'"' {
                in_str = true;
            } else if b == open {
                depth += 1;
            } else if b == close {
                depth -= 1;
                if depth == 0 {
                    return &self.src[start..self.pos];
                }
            }
        }
        panic!("unterminated composite json value starting at byte {start}");
    }

    fn skip_value(&mut self) {
        match self.peek_byte() {
            Some(b'"') => {
                let _ = self.parse_string();
            }
            Some(b'{') => {
                let _ = self.capture_raw_balanced(b'{', b'}');
            }
            Some(b'[') => {
                let _ = self.capture_raw_balanced(b'[', b']');
            }
            Some(b'0'..=b'9') => {
                let _ = self.parse_u64();
            }
            Some(b't') => {
                assert!(self.src[self.pos..].starts_with("true"));
                self.pos += 4;
            }
            Some(b'f') => {
                assert!(self.src[self.pos..].starts_with("false"));
                self.pos += 5;
            }
            Some(b'n') => {
                assert!(self.src[self.pos..].starts_with("null"));
                self.pos += 4;
            }
            other => panic!("unexpected json token {other:?} at byte {}", self.pos),
        }
    }
}

fn parse_vector_object(scanner: &mut JsonScanner<'_>) -> VectorRecord {
    scanner.expect_byte(b'{');
    let mut scheme = None;
    let mut scheme_id = None;
    let mut seed_hex = None;
    let mut expected_key_id_hex = None;
    let mut expected_classical_pk_len = None;
    let mut expected_pq_pk_len = None;
    let mut expected_classical_sig_len = None;
    let mut expected_pq_sig_len = None;
    let mut domain = None;
    let mut payload_utf8 = None;
    let mut envelope = None;

    loop {
        if scanner.peek_byte() == Some(b'}') {
            scanner.expect_byte(b'}');
            break;
        }
        let key = scanner.parse_string();
        scanner.expect_byte(b':');
        match key.as_str() {
            "scheme" => scheme = Some(scanner.parse_string()),
            "scheme_id" => scheme_id = Some(u8::try_from(scanner.parse_u64()).unwrap()),
            "seed_hex" => seed_hex = Some(scanner.parse_string()),
            "expected_key_id_hex" => expected_key_id_hex = Some(scanner.parse_string()),
            "expected_classical_pk_len" => {
                expected_classical_pk_len = Some(usize::try_from(scanner.parse_u64()).unwrap())
            }
            "expected_pq_pk_len" => {
                expected_pq_pk_len = Some(usize::try_from(scanner.parse_u64()).unwrap())
            }
            "expected_classical_sig_len" => {
                expected_classical_sig_len = Some(usize::try_from(scanner.parse_u64()).unwrap())
            }
            "expected_pq_sig_len" => {
                expected_pq_sig_len = Some(usize::try_from(scanner.parse_u64()).unwrap())
            }
            "domain" => domain = Some(scanner.parse_string()),
            "payload_utf8" => payload_utf8 = Some(scanner.parse_string()),
            "envelope" => {
                let raw_env = scanner.capture_raw_balanced(b'{', b'}');
                envelope = Some(HybridEnvelope::from_json(raw_env).unwrap());
            }
            _ => scanner.skip_value(),
        }
        if scanner.peek_byte() == Some(b',') {
            scanner.expect_byte(b',');
        }
    }

    VectorRecord {
        scheme: scheme.expect("missing scheme"),
        scheme_id: scheme_id.expect("missing scheme_id"),
        seed_hex: seed_hex.expect("missing seed_hex"),
        expected_key_id_hex: expected_key_id_hex.expect("missing expected_key_id_hex"),
        expected_classical_pk_len: expected_classical_pk_len
            .expect("missing expected_classical_pk_len"),
        expected_pq_pk_len: expected_pq_pk_len.expect("missing expected_pq_pk_len"),
        expected_classical_sig_len: expected_classical_sig_len
            .expect("missing expected_classical_sig_len"),
        expected_pq_sig_len: expected_pq_sig_len.expect("missing expected_pq_sig_len"),
        domain: domain.expect("missing domain"),
        payload_utf8: payload_utf8.expect("missing payload_utf8"),
        envelope: envelope.expect("missing envelope"),
    }
}

fn load_vectors(path: &Path) -> Vec<VectorRecord> {
    let raw = std::fs::read_to_string(path)
        .unwrap_or_else(|e| panic!("failed to read {}: {e}", path.display()));
    let mut scanner = JsonScanner::new(&raw);
    scanner.expect_byte(b'{');
    let mut vectors = None;

    loop {
        if scanner.peek_byte() == Some(b'}') {
            scanner.expect_byte(b'}');
            break;
        }
        let key = scanner.parse_string();
        scanner.expect_byte(b':');
        if key == "vectors" {
            scanner.expect_byte(b'[');
            let mut items = Vec::new();
            while scanner.peek_byte() != Some(b']') {
                items.push(parse_vector_object(&mut scanner));
                if scanner.peek_byte() == Some(b',') {
                    scanner.expect_byte(b',');
                }
            }
            scanner.expect_byte(b']');
            vectors = Some(items);
        } else {
            scanner.skip_value();
        }
        if scanner.peek_byte() == Some(b',') {
            scanner.expect_byte(b',');
        }
    }

    vectors.expect("missing vectors array")
}

fn parse_ts_scheme(name: &str) -> CryptoScheme {
    match name {
        "ed25519" => CryptoScheme::Ed25519,
        "secp256k1-ecdsa" => CryptoScheme::Secp256k1Ecdsa,
        "mldsa-44" => CryptoScheme::MlDsa44,
        "mldsa-65" => CryptoScheme::MlDsa65,
        "mldsa-87" => CryptoScheme::MlDsa87,
        "hybrid-ed25519-mldsa65" => CryptoScheme::HybridEd25519MlDsa65,
        "hybrid-secp256k1-mldsa65" => CryptoScheme::HybridSecp256k1MlDsa65,
        "hybrid-ed25519-mldsa87" => CryptoScheme::HybridEd25519MlDsa87,
        "hybrid-secp256k1-mldsa87" => CryptoScheme::HybridSecp256k1MlDsa87,
        other => panic!("unknown scheme name in vector file: {other}"),
    }
}

// ---------------------------------------------------------------------------
// (a) NIST FIPS 204 ML-DSA-44 / 65 / 87 Deterministic KAT Invariants
// ---------------------------------------------------------------------------

#[test]
fn fips204_mldsa_table2_lengths_determinism_context_and_tamper_kat() {
    let cases = [
        (MlDsaLevel::MlDsa44, 1312usize, 2560usize, 2420usize, 0x11u8),
        (MlDsaLevel::MlDsa65, 1952usize, 4032usize, 3309usize, 0x22u8),
        (MlDsaLevel::MlDsa87, 2592usize, 4896usize, 4627usize, 0x33u8),
    ];

    let msg = b"zekko-fips204-kat-message-v1";
    let ctx = b"zekko-kat-ctx-v1";

    for (level, pk_len, sk_len, sig_len, seed_byte) in cases {
        let seed = [seed_byte; 32];
        let kp1 = MlDsaKeypair::from_seed(level, seed).unwrap();
        let kp2 = MlDsaKeypair::from_seed(level, seed).unwrap();

        // Exact NIST FIPS 204 Table 2 byte lengths.
        let pk1 = kp1.public_key().to_bytes();
        let pk2 = kp2.public_key().to_bytes();
        let sk1 = kp1.to_secret_bytes();
        let sk2 = kp2.to_secret_bytes();
        assert_eq!(pk1.len(), pk_len);
        assert_eq!(sk1.len(), sk_len);
        assert_eq!(pk1, pk2);
        assert_eq!(sk1, sk2);

        // Deterministic signing produces identical bytes across calls & identical keypairs.
        let sig1 = kp1.sign_deterministic(msg, ctx).unwrap();
        let sig2 = kp2.sign_deterministic(msg, ctx).unwrap();
        assert_eq!(sig1.len(), sig_len);
        assert_eq!(sig1.as_bytes(), sig2.as_bytes());
        assert!(kp1.public_key().verify(msg, ctx, &sig1).is_ok());

        // Round-trip key deserialization from raw FIPS 204 bytes.
        let pk_parsed = MlDsaPublicKey::from_bytes(level, &pk1).unwrap();
        let sig_parsed = MlDsaSignature::from_bytes(level, sig1.as_bytes()).unwrap();
        assert!(pk_parsed.verify(msg, ctx, &sig_parsed).is_ok());

        // Context binding: wrong context or empty context must reject.
        assert!(matches!(
            pk_parsed.verify(msg, b"zekko-kat-ctx-v2", &sig_parsed),
            Err(CryptoError::VerifyFailed)
        ));
        assert!(matches!(
            pk_parsed.verify(msg, b"", &sig_parsed),
            Err(CryptoError::VerifyFailed)
        ));
        assert!(matches!(
            pk_parsed.verify(msg, &[0xAAu8; 256], &sig_parsed),
            Err(CryptoError::VerifyFailed)
        ));

        // Tamper rejection: 1-bit flip in message or signature (first, middle, last byte).
        let mut bad_msg = msg.to_vec();
        bad_msg[0] ^= 0x01;
        assert!(matches!(
            pk_parsed.verify(&bad_msg, ctx, &sig_parsed),
            Err(CryptoError::VerifyFailed)
        ));

        for pos in [0, sig_len / 2, sig_len - 1] {
            let mut bad_sig_bytes = sig1.to_bytes();
            bad_sig_bytes[pos] ^= 0x01;
            let bad_sig = MlDsaSignature::from_bytes(level, &bad_sig_bytes).unwrap();
            assert!(
                matches!(
                    pk_parsed.verify(msg, ctx, &bad_sig),
                    Err(CryptoError::VerifyFailed)
                ),
                "1-bit signature flip at byte {pos} must fail for {level}"
            );
        }
    }
}

// ---------------------------------------------------------------------------
// (b) Cross-Language `test-vectors/hybrid_envelope_v1.json` Verification
// ---------------------------------------------------------------------------

#[test]
fn verify_committed_hybrid_envelope_v1_vectors_and_tamper_resistance() {
    let vector_path =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../test-vectors/hybrid_envelope_v1.json");
    let vectors = load_vectors(&vector_path);
    assert_eq!(vectors.len(), CryptoScheme::ALL.len());

    let mut seen = HashSet::new();
    for vec in &vectors {
        let scheme = parse_ts_scheme(&vec.scheme);
        assert_eq!(scheme.id(), vec.scheme_id);
        assert!(seen.insert(scheme), "duplicate scheme {}", vec.scheme);
        assert_eq!(vec.domain, "zekko-kat-v1");
        assert_eq!(vec.payload_utf8, "zekko-pq-cross-lang-vector-v1");

        // Derive deterministic keypair from seed and verify exact key_id + public keys.
        let seed_bytes = hex::decode(&vec.seed_hex).unwrap();
        let seed: [u8; 32] = seed_bytes.try_into().unwrap();
        let kp = AgileKeypair::from_master_seed(scheme, seed).unwrap();

        assert_eq!(hex::encode(kp.hybrid_key_id()), vec.expected_key_id_hex);
        assert_eq!(kp.classical_pk_bytes(), vec.envelope.classical_pk);
        assert_eq!(kp.pq_pk_bytes(), vec.envelope.pq_pk);

        // Exact byte-length invariants.
        assert_eq!(
            vec.envelope.classical_pk.len(),
            vec.expected_classical_pk_len
        );
        assert_eq!(vec.envelope.pq_pk.len(), vec.expected_pq_pk_len);
        assert_eq!(
            vec.envelope.classical_sig.len(),
            vec.expected_classical_sig_len
        );
        assert_eq!(vec.envelope.pq_sig.len(), vec.expected_pq_sig_len);
        assert_eq!(vec.envelope.domain, vec.domain);
        assert_eq!(vec.envelope.payload, vec.payload_utf8.as_bytes());

        // Structure & signature verification.
        assert!(vec.envelope.validate_structure().is_ok());
        assert!(
            verify_envelope(&vec.envelope).is_ok(),
            "vector verification failed for {}",
            vec.scheme
        );

        // 1-bit flip in payload must fail.
        let mut bad_payload = vec.envelope.clone();
        bad_payload.payload[0] ^= 0x01;
        assert!(matches!(
            verify_envelope(&bad_payload),
            Err(CryptoError::VerifyFailed)
        ));

        // 1-bit flip in classical_sig (when present) must fail.
        if !vec.envelope.classical_sig.is_empty() {
            let mut bad_csig = vec.envelope.clone();
            bad_csig.classical_sig[0] ^= 0x01;
            assert!(matches!(
                verify_envelope(&bad_csig),
                Err(CryptoError::VerifyFailed)
            ));
        }

        // 1-bit flip in pq_sig (when present) must fail.
        if !vec.envelope.pq_sig.is_empty() {
            let mut bad_pqsig = vec.envelope.clone();
            bad_pqsig.pq_sig[0] ^= 0x01;
            assert!(matches!(
                verify_envelope(&bad_pqsig),
                Err(CryptoError::VerifyFailed)
            ));
        }

        // Cross-leg PQ key substitution on hybrid envelopes must fail even with a valid PQ sig
        // over the modified preimage.
        if scheme.is_hybrid() {
            let level = match scheme {
                CryptoScheme::HybridEd25519MlDsa65 | CryptoScheme::HybridSecp256k1MlDsa65 => {
                    MlDsaLevel::MlDsa65
                }
                CryptoScheme::HybridEd25519MlDsa87 | CryptoScheme::HybridSecp256k1MlDsa87 => {
                    MlDsaLevel::MlDsa87
                }
                _ => unreachable!(),
            };
            let attacker_pq = MlDsaKeypair::from_seed(level, [0x99u8; 32]).unwrap();
            let mut swapped = vec.envelope.clone();
            swapped.pq_pk = attacker_pq.public_key().to_bytes();
            let preimage = swapped.signing_preimage();
            swapped.pq_sig = attacker_pq
                .sign(&preimage, swapped.domain.as_bytes())
                .unwrap()
                .to_bytes();
            assert!(
                matches!(verify_envelope(&swapped), Err(CryptoError::VerifyFailed)),
                "cross-leg PQ key swap must fail for {}",
                vec.scheme
            );
        }
    }

    assert_eq!(seen.len(), CryptoScheme::ALL.len());
}
