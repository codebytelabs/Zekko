// SPDX-License-Identifier: MIT OR Apache-2.0
//! WebAssembly bindings for Zekko pure-Rust FIPS 204 ML-DSA and dual-curve hybrid signatures.
//!
//! Exposes key generation, deterministic seed derivation, domain-separated [`HybridEnvelope`]
//! signing, verification, and in-WASM micro-benchmarking via `wasm-bindgen`.

#![deny(unsafe_code)]
#![warn(missing_docs, rust_2018_idioms)]

use k256::ecdsa::{
    signature::Signer as _, Signature as SecpSignature, SigningKey as SecpSigningKey,
};
use serde::Serialize;
use wasm_bindgen::prelude::*;
use zekko_crypto::agility::{
    derive_classical_seed, derive_pq_seed, verify_envelope as crypto_verify_envelope,
};
use zekko_crypto::hash::keccak256;
use zekko_crypto::mldsa::{MlDsaKeypair, MlDsaLevel};
use zekko_crypto::signing::Keypair as EdKeypair;
use zekko_types::envelope::{ENVELOPE_VERSION, MAX_DOMAIN_LEN, MAX_PAYLOAD_LEN};
use zekko_types::{CryptoScheme, HybridEnvelope};
use zeroize::{ZeroizeOnDrop, Zeroizing};

const HYBRID_KEY_ID_CONTEXT: &str = "ZEKKO_HYBRID_ID_v1";

/// Maximum allowed benchmark iterations per WASM call.
const MAX_BENCHMARK_ITERATIONS: u32 = 10_000;
/// Maximum allowed hex-encoded payload length (2 MiB hex = 1 MiB raw payload).
const MAX_PAYLOAD_HEX_LEN: usize = 2 * 1024 * 1024;
/// Maximum allowed JSON envelope string length (2 MiB).
const MAX_ENVELOPE_JSON_LEN: usize = 2 * 1024 * 1024;
/// Maximum allowed hex-encoded 32-byte seed length.
const MAX_SEED_HEX_LEN: usize = 64;
/// Maximum allowed hex-encoded classical secret key length (32 bytes = 64 hex chars).
const MAX_CLASSICAL_SK_HEX_LEN: usize = 64;
/// Maximum allowed hex-encoded ML-DSA public key length (ML-DSA-87 = 2592 bytes).
const MAX_PQ_PK_HEX_LEN: usize = 2592 * 2;
/// Maximum allowed hex-encoded ML-DSA secret key length (ML-DSA-87 = 4896 bytes).
const MAX_PQ_SK_HEX_LEN: usize = 4896 * 2;

#[derive(Serialize)]
struct SchemeInfo {
    id: u8,
    name: &'static str,
    canonical_name: &'static str,
    is_post_quantum: bool,
    is_hybrid: bool,
    classical_pk_bytes: usize,
    pq_pk_bytes: usize,
    pk_bytes: usize,
    classical_sig_bytes: usize,
    pq_sig_bytes: usize,
    sig_bytes: usize,
}

#[derive(Serialize, ZeroizeOnDrop)]
struct KeypairOutput {
    #[zeroize(skip)]
    scheme: &'static str,
    #[zeroize(skip)]
    classical_pk_hex: String,
    #[zeroize(skip)]
    pq_pk_hex: String,
    classical_sk_hex: String,
    pq_sk_hex: String,
    #[zeroize(skip)]
    key_id_hex: String,
    #[zeroize(skip)]
    #[serde(skip_serializing_if = "Option::is_none")]
    eth_address: Option<String>,
}

#[derive(Serialize)]
struct BenchmarkOutput {
    scheme: &'static str,
    iterations: u32,
    keygen_ms: f64,
    sign_ms: f64,
    verify_ms: f64,
    pk_bytes: usize,
    sig_bytes: usize,
}

#[derive(ZeroizeOnDrop)]
struct GeneratedMaterial {
    #[zeroize(skip)]
    scheme: CryptoScheme,
    #[zeroize(skip)]
    classical_pk: Vec<u8>,
    #[zeroize(skip)]
    pq_pk: Vec<u8>,
    classical_sk: Vec<u8>,
    pq_sk: Vec<u8>,
    #[zeroize(skip)]
    eth_address: Option<[u8; 20]>,
}

fn ts_scheme_name(scheme: CryptoScheme) -> &'static str {
    match scheme {
        CryptoScheme::Ed25519 => "ed25519",
        CryptoScheme::Secp256k1Ecdsa => "secp256k1-ecdsa",
        CryptoScheme::MlDsa44 => "mldsa-44",
        CryptoScheme::MlDsa65 => "mldsa-65",
        CryptoScheme::MlDsa87 => "mldsa-87",
        CryptoScheme::HybridEd25519MlDsa65 => "hybrid-ed25519-mldsa65",
        CryptoScheme::HybridSecp256k1MlDsa65 => "hybrid-secp256k1-mldsa65",
        CryptoScheme::HybridEd25519MlDsa87 => "hybrid-ed25519-mldsa87",
        CryptoScheme::HybridSecp256k1MlDsa87 => "hybrid-secp256k1-mldsa87",
    }
}

fn parse_scheme(input: &str) -> Result<CryptoScheme, String> {
    match input.trim().to_ascii_lowercase().as_str() {
        "ed25519" => Ok(CryptoScheme::Ed25519),
        "secp256k1-ecdsa" | "secp256k1" => Ok(CryptoScheme::Secp256k1Ecdsa),
        "mldsa-44" | "mldsa44" => Ok(CryptoScheme::MlDsa44),
        "mldsa-65" | "mldsa65" => Ok(CryptoScheme::MlDsa65),
        "mldsa-87" | "mldsa87" => Ok(CryptoScheme::MlDsa87),
        "hybrid-ed25519-mldsa65" => Ok(CryptoScheme::HybridEd25519MlDsa65),
        "hybrid-secp256k1-mldsa65" => Ok(CryptoScheme::HybridSecp256k1MlDsa65),
        "hybrid-ed25519-mldsa87" => Ok(CryptoScheme::HybridEd25519MlDsa87),
        "hybrid-secp256k1-mldsa87" => Ok(CryptoScheme::HybridSecp256k1MlDsa87),
        other => Err(format!("unsupported crypto scheme: {other}")),
    }
}

fn decode_hex_allow_prefix(
    input: &str,
    label: &str,
    max_hex_len: usize,
) -> Result<Vec<u8>, String> {
    if input.len() > max_hex_len.saturating_add(16) {
        return Err(format!(
            "{label} hex exceeds maximum length of {max_hex_len} hex chars"
        ));
    }
    let trimmed = input.trim();
    let stripped = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
        .unwrap_or(trimmed);
    if stripped.len() > max_hex_len {
        return Err(format!(
            "{label} hex exceeds maximum length of {max_hex_len} hex chars: got {}",
            stripped.len()
        ));
    }
    if stripped.is_empty() {
        return Ok(Vec::new());
    }
    hex::decode(stripped).map_err(|e| format!("invalid {label} hex: {e}"))
}

fn compute_key_id(scheme: CryptoScheme, classical_pk: &[u8], pq_pk: &[u8]) -> [u8; 32] {
    let mut hasher = blake3::Hasher::new();
    hasher.update(HYBRID_KEY_ID_CONTEXT.as_bytes());
    hasher.update(&[scheme.id()]);
    hasher.update(classical_pk);
    hasher.update(pq_pk);
    *hasher.finalize().as_bytes()
}

fn secp_eth_address(sk: &SecpSigningKey) -> Option<[u8; 20]> {
    let uncompressed = sk.verifying_key().to_sec1_point(false);
    let bytes = uncompressed.as_bytes();
    if bytes.len() != 65 {
        return None;
    }
    let digest = keccak256(&bytes[1..65]);
    let mut addr = [0u8; 20];
    addr.copy_from_slice(&digest[12..32]);
    Some(addr)
}

fn random_32() -> Result<Zeroizing<[u8; 32]>, String> {
    let mut buf = Zeroizing::new([0u8; 32]);
    getrandom::getrandom(buf.as_mut()).map_err(|e| format!("csprng error: {e}"))?;
    Ok(buf)
}

fn generate_secp_signing_key() -> Result<SecpSigningKey, String> {
    let mut raw = Zeroizing::new([0u8; 32]);
    for _ in 0..64 {
        getrandom::getrandom(raw.as_mut()).map_err(|e| format!("csprng error: {e}"))?;
        if let Ok(sk) = SecpSigningKey::from_slice(raw.as_ref()) {
            return Ok(sk);
        }
    }
    Err("failed to sample valid secp256k1 scalar".to_owned())
}

fn mldsa_level_for_scheme(scheme: CryptoScheme) -> Option<MlDsaLevel> {
    match scheme {
        CryptoScheme::MlDsa44 => Some(MlDsaLevel::MlDsa44),
        CryptoScheme::MlDsa65
        | CryptoScheme::HybridEd25519MlDsa65
        | CryptoScheme::HybridSecp256k1MlDsa65 => Some(MlDsaLevel::MlDsa65),
        CryptoScheme::MlDsa87
        | CryptoScheme::HybridEd25519MlDsa87
        | CryptoScheme::HybridSecp256k1MlDsa87 => Some(MlDsaLevel::MlDsa87),
        CryptoScheme::Ed25519 | CryptoScheme::Secp256k1Ecdsa => None,
    }
}

fn generate_material(scheme: CryptoScheme) -> Result<GeneratedMaterial, String> {
    let mut classical_pk = Vec::new();
    let mut pq_pk = Vec::new();
    let mut classical_sk = Zeroizing::new(Vec::new());
    let mut pq_sk = Zeroizing::new(Vec::new());
    let mut eth_address = None;

    match scheme {
        CryptoScheme::Ed25519
        | CryptoScheme::HybridEd25519MlDsa65
        | CryptoScheme::HybridEd25519MlDsa87 => {
            let seed = random_32()?;
            let ed = EdKeypair::from_seed(*seed);
            classical_pk = ed.verifying().to_bytes().to_vec();
            *classical_sk = seed.to_vec();
        }
        CryptoScheme::Secp256k1Ecdsa
        | CryptoScheme::HybridSecp256k1MlDsa65
        | CryptoScheme::HybridSecp256k1MlDsa87 => {
            let sk = generate_secp_signing_key()?;
            classical_pk = sk.verifying_key().to_sec1_point(true).as_bytes().to_vec();
            let raw_sk = Zeroizing::new(sk.to_bytes());
            *classical_sk = raw_sk.to_vec();
            eth_address = secp_eth_address(&sk);
        }
        CryptoScheme::MlDsa44 | CryptoScheme::MlDsa65 | CryptoScheme::MlDsa87 => {}
    }

    if let Some(level) = mldsa_level_for_scheme(scheme) {
        let kp = MlDsaKeypair::generate(level).map_err(|e| e.to_string())?;
        pq_pk = kp.verifying().to_bytes();
        *pq_sk = kp.to_secret_bytes();
    }

    Ok(GeneratedMaterial {
        scheme,
        classical_pk,
        pq_pk,
        classical_sk: std::mem::take(&mut *classical_sk),
        pq_sk: std::mem::take(&mut *pq_sk),
        eth_address,
    })
}

fn derive_material(
    scheme: CryptoScheme,
    master_seed: [u8; 32],
) -> Result<GeneratedMaterial, String> {
    let master_seed = Zeroizing::new(master_seed);
    let mut classical_pk = Vec::new();
    let mut pq_pk = Vec::new();
    let mut classical_sk = Zeroizing::new(Vec::new());
    let mut pq_sk = Zeroizing::new(Vec::new());
    let mut eth_address = None;

    match scheme {
        CryptoScheme::Ed25519
        | CryptoScheme::HybridEd25519MlDsa65
        | CryptoScheme::HybridEd25519MlDsa87 => {
            let c_seed = Zeroizing::new(derive_classical_seed(scheme, &master_seed));
            let ed = EdKeypair::from_seed(*c_seed);
            classical_pk = ed.verifying().to_bytes().to_vec();
            *classical_sk = c_seed.to_vec();
        }
        CryptoScheme::Secp256k1Ecdsa
        | CryptoScheme::HybridSecp256k1MlDsa65
        | CryptoScheme::HybridSecp256k1MlDsa87 => {
            let c_seed = Zeroizing::new(derive_classical_seed(scheme, &master_seed));
            let sk = SecpSigningKey::from_slice(c_seed.as_ref())
                .map_err(|e| format!("secp256k1 derived key invalid: {e}"))?;
            classical_pk = sk.verifying_key().to_sec1_point(true).as_bytes().to_vec();
            let raw_sk = Zeroizing::new(sk.to_bytes());
            *classical_sk = raw_sk.to_vec();
            eth_address = secp_eth_address(&sk);
        }
        CryptoScheme::MlDsa44 | CryptoScheme::MlDsa65 | CryptoScheme::MlDsa87 => {}
    }

    if let Some(level) = mldsa_level_for_scheme(scheme) {
        let p_seed = Zeroizing::new(derive_pq_seed(scheme, &master_seed));
        let kp = MlDsaKeypair::from_seed(level, *p_seed).map_err(|e| e.to_string())?;
        pq_pk = kp.verifying().to_bytes();
        *pq_sk = kp.to_secret_bytes();
    }

    Ok(GeneratedMaterial {
        scheme,
        classical_pk,
        pq_pk,
        classical_sk: std::mem::take(&mut *classical_sk),
        pq_sk: std::mem::take(&mut *pq_sk),
        eth_address,
    })
}

fn format_keypair_output(mat: GeneratedMaterial) -> Result<String, String> {
    let key_id = compute_key_id(mat.scheme, &mat.classical_pk, &mat.pq_pk);
    let out = KeypairOutput {
        scheme: ts_scheme_name(mat.scheme),
        classical_pk_hex: hex::encode(&mat.classical_pk),
        pq_pk_hex: hex::encode(&mat.pq_pk),
        classical_sk_hex: hex::encode(&mat.classical_sk),
        pq_sk_hex: hex::encode(&mat.pq_sk),
        key_id_hex: hex::encode(key_id),
        eth_address: mat.eth_address.map(|a| format!("0x{}", hex::encode(a))),
    };
    serde_json::to_string(&out).map_err(|e| format!("json serialize error: {e}"))
}

fn sign_with_material(
    scheme: CryptoScheme,
    classical_sk: &[u8],
    pq_pk: &[u8],
    pq_sk: &[u8],
    domain: &str,
    payload: &[u8],
) -> Result<HybridEnvelope, String> {
    if domain.len() > MAX_DOMAIN_LEN {
        return Err(format!(
            "domain exceeds maximum length of {MAX_DOMAIN_LEN} bytes: got {}",
            domain.len()
        ));
    }
    if payload.len() > MAX_PAYLOAD_LEN {
        return Err(format!(
            "payload exceeds maximum length of {MAX_PAYLOAD_LEN} bytes: got {}",
            payload.len()
        ));
    }

    let (classical_pk, ed_opt, secp_opt) = match scheme {
        CryptoScheme::Ed25519
        | CryptoScheme::HybridEd25519MlDsa65
        | CryptoScheme::HybridEd25519MlDsa87 => {
            if classical_sk.len() != 32 {
                return Err(format!(
                    "expected 32-byte Ed25519 secret key, got {} bytes",
                    classical_sk.len()
                ));
            }
            let mut arr = Zeroizing::new([0u8; 32]);
            arr.copy_from_slice(classical_sk);
            let ed = EdKeypair::from_seed(*arr);
            let pk = ed.verifying().to_bytes().to_vec();
            (pk, Some(ed), None)
        }
        CryptoScheme::Secp256k1Ecdsa
        | CryptoScheme::HybridSecp256k1MlDsa65
        | CryptoScheme::HybridSecp256k1MlDsa87 => {
            let sk = SecpSigningKey::from_slice(classical_sk)
                .map_err(|e| format!("invalid secp256k1 secret key: {e}"))?;
            let pk = sk.verifying_key().to_sec1_point(true).as_bytes().to_vec();
            (pk, None, Some(sk))
        }
        CryptoScheme::MlDsa44 | CryptoScheme::MlDsa65 | CryptoScheme::MlDsa87 => {
            if !classical_sk.is_empty() {
                return Err(format!(
                    "pure ML-DSA scheme expects empty classical secret key, got {} bytes",
                    classical_sk.len()
                ));
            }
            (Vec::new(), None, None)
        }
    };

    let mldsa_opt = match mldsa_level_for_scheme(scheme) {
        Some(level) => {
            let kp = MlDsaKeypair::from_bytes(level, pq_pk, pq_sk).map_err(|e| e.to_string())?;
            Some(kp)
        }
        None => {
            if !pq_pk.is_empty() || !pq_sk.is_empty() {
                return Err("pure classical scheme expects empty pq key material".to_owned());
            }
            None
        }
    };

    let mut env = HybridEnvelope {
        version: ENVELOPE_VERSION,
        scheme,
        domain: domain.to_owned(),
        payload: payload.to_vec(),
        classical_pk,
        pq_pk: pq_pk.to_vec(),
        classical_sig: Vec::new(),
        pq_sig: Vec::new(),
    };

    let preimage = env.signing_preimage();

    if let Some(ed) = ed_opt {
        env.classical_sig = ed.sign(&preimage).to_bytes().to_vec();
    }
    if let Some(secp) = secp_opt {
        let raw_sig: SecpSignature = secp
            .try_sign(&preimage)
            .map_err(|e| format!("secp256k1 sign error: {e}"))?;
        env.classical_sig = raw_sig.normalize_s().to_bytes().to_vec();
    }
    if let Some(mldsa) = mldsa_opt {
        let sig = mldsa
            .sign(&preimage, domain.as_bytes())
            .map_err(|e| e.to_string())?;
        env.pq_sig = sig.to_bytes();
    }

    Ok(env)
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = Date, js_name = now)]
    fn js_date_now() -> f64;
}

#[cfg(target_arch = "wasm32")]
fn now_ms() -> f64 {
    js_date_now()
}

#[cfg(not(target_arch = "wasm32"))]
fn now_ms() -> f64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

// ---------------------------------------------------------------------------
// Pure-Rust testable implementations
// ---------------------------------------------------------------------------

fn supported_schemes_impl() -> Result<String, String> {
    let list: Vec<SchemeInfo> = CryptoScheme::ALL
        .iter()
        .map(|&s| SchemeInfo {
            id: s.id(),
            name: ts_scheme_name(s),
            canonical_name: s.canonical_name(),
            is_post_quantum: s.is_post_quantum(),
            is_hybrid: s.is_hybrid(),
            classical_pk_bytes: s.expected_classical_pk_len(),
            pq_pk_bytes: s.expected_pq_pk_len(),
            pk_bytes: s.expected_pk_len(),
            classical_sig_bytes: s.expected_classical_sig_len(),
            pq_sig_bytes: s.expected_pq_sig_len(),
            sig_bytes: s.expected_sig_len(),
        })
        .collect();
    serde_json::to_string(&list).map_err(|e| format!("json serialize error: {e}"))
}

fn generate_keypair_impl(scheme: &str) -> Result<String, String> {
    let parsed = parse_scheme(scheme)?;
    let mat = generate_material(parsed)?;
    format_keypair_output(mat)
}

fn derive_keypair_from_seed_impl(scheme: &str, seed_hex: &str) -> Result<String, String> {
    let parsed = parse_scheme(scheme)?;
    let raw = Zeroizing::new(decode_hex_allow_prefix(seed_hex, "seed", MAX_SEED_HEX_LEN)?);
    if raw.len() != 32 {
        return Err(format!(
            "seed must be 32 bytes (64 hex chars), got {} bytes",
            raw.len()
        ));
    }
    let mut seed = Zeroizing::new([0u8; 32]);
    seed.copy_from_slice(&raw);
    let mat = derive_material(parsed, *seed)?;
    format_keypair_output(mat)
}

fn sign_envelope_impl(
    scheme: &str,
    classical_sk_hex: &str,
    pq_pk_hex: &str,
    pq_sk_hex: &str,
    domain: &str,
    payload_hex: &str,
) -> Result<String, String> {
    let parsed = parse_scheme(scheme)?;
    let classical_sk = Zeroizing::new(decode_hex_allow_prefix(
        classical_sk_hex,
        "classical_sk",
        MAX_CLASSICAL_SK_HEX_LEN,
    )?);
    let pq_pk = decode_hex_allow_prefix(pq_pk_hex, "pq_pk", MAX_PQ_PK_HEX_LEN)?;
    let pq_sk = Zeroizing::new(decode_hex_allow_prefix(
        pq_sk_hex,
        "pq_sk",
        MAX_PQ_SK_HEX_LEN,
    )?);
    let payload = decode_hex_allow_prefix(payload_hex, "payload", MAX_PAYLOAD_HEX_LEN)?;

    let env = sign_with_material(parsed, &classical_sk, &pq_pk, &pq_sk, domain, &payload)?;
    serde_json::to_string(&env).map_err(|e| format!("json serialize error: {e}"))
}

fn verify_envelope_impl(envelope_json: &str) -> Result<bool, String> {
    if envelope_json.len() > MAX_ENVELOPE_JSON_LEN {
        return Err(format!(
            "envelope JSON exceeds maximum length of {MAX_ENVELOPE_JSON_LEN} bytes: got {}",
            envelope_json.len()
        ));
    }
    let env: HybridEnvelope =
        serde_json::from_str(envelope_json).map_err(|e| format!("invalid envelope json: {e}"))?;
    Ok(crypto_verify_envelope(&env).is_ok())
}

fn benchmark_scheme_impl(scheme: &str, iterations: u32) -> Result<String, String> {
    if iterations == 0 || iterations > MAX_BENCHMARK_ITERATIONS {
        return Err(format!(
            "iterations must be between 1 and {MAX_BENCHMARK_ITERATIONS}, got {iterations}"
        ));
    }
    let parsed = parse_scheme(scheme)?;

    let t0 = now_ms();
    let mut last_mat = generate_material(parsed)?;
    for _ in 1..iterations {
        last_mat = generate_material(parsed)?;
    }
    let keygen_ms = (now_ms() - t0).max(0.0);

    let payload = b"zekko-wasm-benchmark-payload-v1";
    let domain = "zekko-bench-v1";

    let t1 = now_ms();
    let mut last_env = sign_with_material(
        parsed,
        &last_mat.classical_sk,
        &last_mat.pq_pk,
        &last_mat.pq_sk,
        domain,
        payload,
    )?;
    for _ in 1..iterations {
        last_env = sign_with_material(
            parsed,
            &last_mat.classical_sk,
            &last_mat.pq_pk,
            &last_mat.pq_sk,
            domain,
            payload,
        )?;
    }
    let sign_ms = (now_ms() - t1).max(0.0);

    drop(last_mat);

    let t2 = now_ms();
    for _ in 0..iterations {
        if crypto_verify_envelope(&last_env).is_err() {
            return Err("benchmark verification failed".to_owned());
        }
    }
    let verify_ms = (now_ms() - t2).max(0.0);

    let out = BenchmarkOutput {
        scheme: ts_scheme_name(parsed),
        iterations,
        keygen_ms,
        sign_ms,
        verify_ms,
        pk_bytes: parsed.expected_pk_len(),
        sig_bytes: parsed.expected_sig_len(),
    };
    serde_json::to_string(&out).map_err(|e| format!("json serialize error: {e}"))
}

// ---------------------------------------------------------------------------
// Exported wasm-bindgen entry points
// ---------------------------------------------------------------------------

/// Return a JSON array describing all supported cryptographic schemes and byte sizes.
#[wasm_bindgen]
pub fn supported_schemes() -> String {
    supported_schemes_impl().unwrap_or_else(|_| "[]".to_owned())
}

/// Generate a fresh keypair for `scheme` using browser/runtime CSPRNG.
#[wasm_bindgen]
pub fn generate_keypair(scheme: &str) -> Result<String, JsValue> {
    generate_keypair_impl(scheme).map_err(|e| JsValue::from_str(&e))
}

/// Deterministically derive a keypair for `scheme` from a 32-byte hex-encoded master seed.
#[wasm_bindgen]
pub fn derive_keypair_from_seed(scheme: &str, seed_hex: &str) -> Result<String, JsValue> {
    derive_keypair_from_seed_impl(scheme, seed_hex).map_err(|e| JsValue::from_str(&e))
}

/// Sign `payload_hex` under `domain` into a serialized [`HybridEnvelope`] JSON string.
#[wasm_bindgen]
pub fn sign_envelope(
    scheme: &str,
    classical_sk_hex: &str,
    pq_pk_hex: &str,
    pq_sk_hex: &str,
    domain: &str,
    payload_hex: &str,
) -> Result<String, JsValue> {
    sign_envelope_impl(
        scheme,
        classical_sk_hex,
        pq_pk_hex,
        pq_sk_hex,
        domain,
        payload_hex,
    )
    .map_err(|e| JsValue::from_str(&e))
}

/// Verify a serialized [`HybridEnvelope`] JSON string.
#[wasm_bindgen]
pub fn verify_envelope(envelope_json: &str) -> Result<bool, JsValue> {
    verify_envelope_impl(envelope_json).map_err(|e| JsValue::from_str(&e))
}

/// Run a keygen/sign/verify micro-benchmark inside WASM and return JSON timing metrics.
#[wasm_bindgen]
pub fn benchmark_scheme(scheme: &str, iterations: u32) -> Result<String, JsValue> {
    benchmark_scheme_impl(scheme, iterations).map_err(|e| JsValue::from_str(&e))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use serde::Deserialize;
    use zekko_crypto::agility::AgileKeypair;

    #[derive(Deserialize)]
    struct KeypairParsed {
        scheme: String,
        classical_pk_hex: String,
        pq_pk_hex: String,
        classical_sk_hex: String,
        pq_sk_hex: String,
        key_id_hex: String,
        eth_address: Option<String>,
    }

    #[test]
    fn supported_schemes_lists_all_nine() {
        let json = supported_schemes_impl().unwrap();
        let items: Vec<serde_json::Value> = serde_json::from_str(&json).unwrap();
        assert_eq!(items.len(), 9);
    }

    #[test]
    fn roundtrip_all_nine_schemes() {
        for scheme in CryptoScheme::ALL {
            let name = ts_scheme_name(scheme);
            let kp_json = generate_keypair_impl(name).unwrap();
            let kp: KeypairParsed = serde_json::from_str(&kp_json).unwrap();
            assert_eq!(kp.scheme, name);

            if matches!(
                scheme,
                CryptoScheme::Secp256k1Ecdsa
                    | CryptoScheme::HybridSecp256k1MlDsa65
                    | CryptoScheme::HybridSecp256k1MlDsa87
            ) {
                assert!(kp.eth_address.is_some());
            } else {
                assert!(kp.eth_address.is_none());
            }

            let payload_hex = hex::encode(b"zekko-wasm-roundtrip");
            let env_json = sign_envelope_impl(
                &kp.scheme,
                &kp.classical_sk_hex,
                &kp.pq_pk_hex,
                &kp.pq_sk_hex,
                "zekko-custody-v1",
                &payload_hex,
            )
            .unwrap();

            assert!(verify_envelope_impl(&env_json).unwrap());

            // Tamper payload -> must fail verification
            let mut env: HybridEnvelope = serde_json::from_str(&env_json).unwrap();
            env.payload[0] ^= 0x01;
            let tampered_json = serde_json::to_string(&env).unwrap();
            assert!(!verify_envelope_impl(&tampered_json).unwrap());
        }
    }

    #[test]
    fn deterministic_seed_matches_agile_keypair_byte_for_byte() {
        let seed = [0x42u8; 32];
        let seed_hex = hex::encode(seed);

        for scheme in CryptoScheme::ALL {
            let name = ts_scheme_name(scheme);
            let kp_json = derive_keypair_from_seed_impl(name, &seed_hex).unwrap();
            let kp: KeypairParsed = serde_json::from_str(&kp_json).unwrap();

            let native = AgileKeypair::from_master_seed(scheme, seed).unwrap();
            assert_eq!(
                kp.classical_pk_hex,
                hex::encode(native.classical_pk_bytes())
            );
            assert_eq!(kp.pq_pk_hex, hex::encode(native.pq_pk_bytes()));
            assert_eq!(kp.key_id_hex, hex::encode(native.hybrid_key_id()));
            assert_eq!(
                kp.eth_address,
                native
                    .ethereum_address()
                    .map(|a| format!("0x{}", hex::encode(a)))
            );

            // Cross-verify: envelope signed by native AgileKeypair verifies in wasm impl
            let native_env = native
                .sign_envelope("zekko-parity-v1", b"cross-runtime")
                .unwrap();
            let native_env_json = serde_json::to_string(&native_env).unwrap();
            assert!(verify_envelope_impl(&native_env_json).unwrap());

            // Cross-verify: envelope signed by wasm impl verifies in native AgileKeypair verifier
            let wasm_env_json = sign_envelope_impl(
                name,
                &kp.classical_sk_hex,
                &kp.pq_pk_hex,
                &kp.pq_sk_hex,
                "zekko-parity-v1",
                &hex::encode(b"cross-runtime"),
            )
            .unwrap();
            let wasm_env: HybridEnvelope = serde_json::from_str(&wasm_env_json).unwrap();
            assert!(crypto_verify_envelope(&wasm_env).is_ok());
        }
    }

    #[test]
    fn tamper_and_downgrade_rejected() {
        let kp_json = generate_keypair_impl("hybrid-secp256k1-mldsa65").unwrap();
        let kp: KeypairParsed = serde_json::from_str(&kp_json).unwrap();
        let env_json = sign_envelope_impl(
            &kp.scheme,
            &kp.classical_sk_hex,
            &kp.pq_pk_hex,
            &kp.pq_sk_hex,
            "zekko-evm-v1",
            &hex::encode(b"transfer-100"),
        )
        .unwrap();

        // Tamper PQ sig
        let mut env: HybridEnvelope = serde_json::from_str(&env_json).unwrap();
        env.pq_sig[0] ^= 0xFF;
        assert!(!verify_envelope_impl(&serde_json::to_string(&env).unwrap()).unwrap());

        // Downgrade attack: strip PQ key/sig and switch to secp256k1-ecdsa
        let mut downgrade: HybridEnvelope = serde_json::from_str(&env_json).unwrap();
        downgrade.scheme = CryptoScheme::Secp256k1Ecdsa;
        downgrade.pq_pk.clear();
        downgrade.pq_sig.clear();
        assert!(!verify_envelope_impl(&serde_json::to_string(&downgrade).unwrap()).unwrap());
    }

    #[test]
    fn benchmark_scheme_runs_and_reports_metrics() {
        let res = benchmark_scheme_impl("hybrid-ed25519-mldsa65", 2).unwrap();
        let val: serde_json::Value = serde_json::from_str(&res).unwrap();
        assert_eq!(val["iterations"], 2);
        assert_eq!(val["pk_bytes"], 1984);
        assert_eq!(val["sig_bytes"], 3373);
    }

    #[test]
    fn input_and_iteration_caps_are_enforced() {
        // Benchmark iterations capped at MAX_BENCHMARK_ITERATIONS (10_000) and >= 1
        assert!(benchmark_scheme_impl("ed25519", 0).is_err());
        assert!(benchmark_scheme_impl("ed25519", MAX_BENCHMARK_ITERATIONS + 1).is_err());

        // Oversized payload_hex (> 2 MiB hex) rejected
        let kp_json = generate_keypair_impl("ed25519").unwrap();
        let kp: KeypairParsed = serde_json::from_str(&kp_json).unwrap();
        let oversized_payload = "aa".repeat((MAX_PAYLOAD_HEX_LEN / 2) + 1);
        assert!(sign_envelope_impl(
            "ed25519",
            &kp.classical_sk_hex,
            "",
            "",
            "zekko-cap-v1",
            &oversized_payload,
        )
        .is_err());

        // Oversized key hex inputs rejected
        let oversized_sk = "aa".repeat(33);
        assert!(
            sign_envelope_impl("ed25519", &oversized_sk, "", "", "zekko-cap-v1", "aa").is_err()
        );
        let oversized_pq_pk = "aa".repeat(2593);
        assert!(
            sign_envelope_impl("mldsa-65", "", &oversized_pq_pk, "", "zekko-cap-v1", "aa").is_err()
        );
        let oversized_pq_sk = "aa".repeat(4897);
        assert!(
            sign_envelope_impl("mldsa-65", "", "", &oversized_pq_sk, "zekko-cap-v1", "aa").is_err()
        );

        // Oversized seed_hex rejected
        let oversized_seed = "42".repeat(33);
        assert!(derive_keypair_from_seed_impl("ed25519", &oversized_seed).is_err());

        // Oversized envelope_json (> 2 MiB) rejected
        let oversized_json = " ".repeat(MAX_ENVELOPE_JSON_LEN + 1);
        assert!(verify_envelope_impl(&oversized_json).is_err());
    }

    #[test]
    fn derived_schemes_from_same_seed_do_not_reuse_keys() {
        let seed_hex = "42".repeat(32);
        let ed_hyb: KeypairParsed = serde_json::from_str(
            &derive_keypair_from_seed_impl("hybrid-ed25519-mldsa65", &seed_hex).unwrap(),
        )
        .unwrap();
        let secp_hyb: KeypairParsed = serde_json::from_str(
            &derive_keypair_from_seed_impl("hybrid-secp256k1-mldsa65", &seed_hex).unwrap(),
        )
        .unwrap();
        assert_ne!(ed_hyb.pq_pk_hex, secp_hyb.pq_pk_hex);
    }
}
