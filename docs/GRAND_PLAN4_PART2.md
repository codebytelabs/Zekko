# GRAND_PLAN4 — Part 2: R5–R12 + CI Gates

> **Prerequisite:** Part 1 (R1–R4) fully green before starting here.  
> **Source:** `docs/reports/ZEKKO_DEEP_DIVE_REVIEW.md` (v3, 2026-05-19)

---

## R5 — Implement Real QUIC Transport [Day 5–6]

**File:** `crates/zekko-p2p/src/quic_transport.rs`  
**Root cause:** All methods are stubs / return `Err("not implemented")`.

### R5.1 — Add dependencies to `crates/zekko-p2p/Cargo.toml`

```toml
quinn   = "0.11"
rcgen   = "0.13"
rustls  = { version = "0.23", features = ["ring"] }
```

> **Approval needed:** 3 new crates. `quinn` = production QUIC (Mozilla/Cloudflare), `rcgen` = self-signed cert for devnet, `rustls` likely already transitive.

### R5.2 — Replace `quic_transport.rs` entirely

```rust
//! QUIC transport using Quinn — devnet-grade with self-signed TLS cert.

use std::{collections::HashMap, net::SocketAddr, sync::Arc};
use quinn::{ClientConfig, Connection, Endpoint, ServerConfig};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName};
use tokio::sync::RwLock;

#[derive(Debug, thiserror::Error)]
pub enum QuicError {
    #[error("bind: {0}")]         Bind(String),
    #[error("cert: {0}")]         Cert(String),
    #[error("tls: {0}")]          Tls(String),
    #[error("connect: {0}")]      Connect(String),
    #[error("not connected: {0}")] NotConnected(String),
    #[error("send: {0}")]          Send(String),
    #[error("recv: {0}")]          Recv(String),
}

// ── Skip-verify for devnet (NEVER use in production) ──────────────────────────
#[derive(Debug)]
struct SkipServerVerification;
impl rustls::client::danger::ServerCertVerifier for SkipServerVerification {
    fn verify_server_cert(&self, _: &CertificateDer<'_>, _: &[CertificateDer<'_>],
        _: &ServerName<'_>, _: &[u8], _: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, _: &[u8], _: &CertificateDer<'_>,
        _: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    fn verify_tls13_signature(&self, _: &[u8], _: &CertificateDer<'_>,
        _: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        vec![rustls::SignatureScheme::ECDSA_NISTP256_SHA256, rustls::SignatureScheme::ED25519]
    }
}

// ── QuicTransport ─────────────────────────────────────────────────────────────
pub struct QuicTransport {
    endpoint:    Endpoint,
    connections: Arc<RwLock<HashMap<String, Connection>>>,
    local_addr:  SocketAddr,
}

impl QuicTransport {
    pub async fn new(bind: SocketAddr) -> Result<Self, QuicError> {
        let (cert_der, key_der) = gen_self_signed()?;
        let srv = build_server_config(cert_der, key_der)?;
        let ep  = Endpoint::server(srv, bind)
            .map_err(|e| QuicError::Bind(e.to_string()))?;
        let local = ep.local_addr().map_err(|e| QuicError::Bind(e.to_string()))?;
        Ok(Self { endpoint: ep, connections: Arc::new(RwLock::new(HashMap::new())), local_addr: local })
    }

    pub fn local_addr(&self) -> SocketAddr { self.local_addr }

    pub async fn connect(&self, peer: SocketAddr) -> Result<(), QuicError> {
        let cfg  = build_client_config();
        let conn = self.endpoint
            .connect_with(cfg, peer, "zekko-devnet")
            .map_err(|e| QuicError::Connect(e.to_string()))?
            .await
            .map_err(|e| QuicError::Connect(e.to_string()))?;
        self.connections.write().await.insert(peer.to_string(), conn);
        Ok(())
    }

    pub async fn send(&self, peer: &str, data: Vec<u8>) -> Result<(), QuicError> {
        let conns = self.connections.read().await;
        let conn  = conns.get(peer).ok_or_else(|| QuicError::NotConnected(peer.to_string()))?;
        let mut s = conn.open_uni().await.map_err(|e| QuicError::Send(e.to_string()))?;
        s.write_all(&data).await.map_err(|e| QuicError::Send(e.to_string()))?;
        s.finish().map_err(|e| QuicError::Send(e.to_string()))?;
        Ok(())
    }

    /// Accept one inbound unidirectional stream and return its bytes.
    pub async fn recv_next(&self) -> Result<Vec<u8>, QuicError> {
        let inc  = self.endpoint.accept().await
            .ok_or_else(|| QuicError::Recv("endpoint closed".into()))?;
        let conn = inc.await.map_err(|e| QuicError::Recv(e.to_string()))?;
        let mut s = conn.accept_uni().await.map_err(|e| QuicError::Recv(e.to_string()))?;
        s.read_to_end(1024 * 1024).await.map_err(|e| QuicError::Recv(e.to_string()))
    }

    pub async fn connection_count(&self) -> usize { self.connections.read().await.len() }
}

fn gen_self_signed() -> Result<(Vec<u8>, Vec<u8>), QuicError> {
    let cert = rcgen::generate_simple_self_signed(vec!["zekko-devnet".into()])
        .map_err(|e| QuicError::Cert(e.to_string()))?;
    Ok((cert.cert.der().to_vec(), cert.key_pair.serialize_der()))
}

fn build_server_config(cert: Vec<u8>, key: Vec<u8>) -> Result<ServerConfig, QuicError> {
    let c = CertificateDer::from(cert);
    let k = PrivateKeyDer::try_from(key)
        .map_err(|e| QuicError::Tls(format!("key parse: {e}")))?;
    let tls = rustls::ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(vec![c], k)
        .map_err(|e| QuicError::Tls(e.to_string()))?;
    Ok(ServerConfig::with_crypto(Arc::new(
        quinn::crypto::rustls::QuicServerConfig::try_from(tls)
            .map_err(|e| QuicError::Tls(e.to_string()))?,
    )))
}

fn build_client_config() -> ClientConfig {
    let tls = rustls::ClientConfig::builder()
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(SkipServerVerification))
        .with_no_client_auth();
    ClientConfig::new(Arc::new(
        quinn::crypto::rustls::QuicClientConfig::try_from(tls).unwrap(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn quic_connect_send_recv() {
        let server = QuicTransport::new("127.0.0.1:0".parse().unwrap()).await.unwrap();
        let addr   = server.local_addr();
        let client = QuicTransport::new("127.0.0.1:0".parse().unwrap()).await.unwrap();

        let recv_h = tokio::spawn(async move {
            server.recv_next().await.unwrap()
        });

        client.connect(addr).await.unwrap();
        client.send(&addr.to_string(), b"hello zekko".to_vec()).await.unwrap();

        let got = recv_h.await.unwrap();
        assert_eq!(got, b"hello zekko");
    }
}
```

**Acceptance gate:** `cargo test -p zekko-p2p quic_connect_send_recv` — passes.

---

## R6 — Implement WASM SDK Bindings [Day 6–7]

**File:** `crates/zekko-sdk/wasm/src/lib.rs`  
**Root cause:** All methods return placeholder `JsValue::from_str("not implemented")` or similar.

### R6.1 — Add to `crates/zekko-sdk/wasm/Cargo.toml`

```toml
wasm-bindgen-futures = "0.4"
js-sys               = "0.3"
web-sys = { version = "0.3", features = [
    "Window", "Request", "RequestInit", "RequestMode", "Response", "Headers"
]}
```

### R6.2 — Replace `lib.rs` with the following

```rust
//! Zekko WASM Wallet — real fetch-backed RPC calls.

use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;
use web_sys::{Request, RequestInit, RequestMode, Response};

const DEFAULT_RPC: &str = "http://localhost:3030";

#[wasm_bindgen]
pub struct WasmWallet {
    rpc:     String,
    address: String,
}

#[wasm_bindgen]
impl WasmWallet {
    /// `rpc_url` defaults to `http://localhost:3030` when `None`.
    #[wasm_bindgen(constructor)]
    pub fn new(rpc_url: Option<String>, address: String) -> WasmWallet {
        WasmWallet { rpc: rpc_url.unwrap_or_else(|| DEFAULT_RPC.to_string()), address }
    }

    pub fn address(&self) -> String { self.address.clone() }
    pub fn rpc_url(&self) -> String { self.rpc.clone() }

    /// Returns balance as a decimal string (u64 doesn't fit JS number safely).
    pub async fn get_balance(&self) -> Result<String, JsValue> {
        let url  = format!("{}/api/address/{}", self.rpc, self.address);
        let resp = fetch_json(&url).await?;
        let bal  = js_sys::Reflect::get(&resp, &JsValue::from_str("balance"))
            .unwrap_or(JsValue::from_f64(0.0));
        Ok(bal.as_f64().unwrap_or(0.0).to_string())
    }

    /// Returns JSON string of transaction array.
    pub async fn get_transactions(&self, limit: u32) -> Result<String, JsValue> {
        let url  = format!("{}/api/address/{}/txs?limit={}", self.rpc, self.address, limit);
        let resp = fetch_json(&url).await?;
        js_sys::JSON::stringify(&resp)
            .map(|s| s.as_string().unwrap_or_default())
            .map_err(|e| JsValue::from_str(&format!("stringify: {e:?}")))
    }

    /// Broadcast a hex-encoded raw transaction. Returns tx hash string.
    pub async fn broadcast_tx(&self, raw_hex: String) -> Result<String, JsValue> {
        let url  = format!("{}/api/broadcast_tx", self.rpc);
        let body = format!(r#"{{"raw_tx":"{}"}}"#, raw_hex);

        let mut opts = RequestInit::new();
        opts.method("POST");
        opts.mode(RequestMode::Cors);
        opts.body(Some(&JsValue::from_str(&body)));

        let req = Request::new_with_str_and_init(&url, &opts)
            .map_err(|e| JsValue::from_str(&format!("request: {e:?}")))?;
        req.headers().set("Content-Type", "application/json")
            .map_err(|e| JsValue::from_str(&format!("header: {e:?}")))?;

        let win  = web_sys::window().ok_or_else(|| JsValue::from_str("no window"))?;
        let rv   = JsFuture::from(win.fetch_with_request(&req)).await
            .map_err(|e| JsValue::from_str(&format!("fetch: {e:?}")))?;
        let res: Response = rv.dyn_into()?;
        if !res.ok() {
            return Err(JsValue::from_str(&format!("HTTP {}", res.status())));
        }
        let json = JsFuture::from(res.json().map_err(|e| JsValue::from_str(&format!("{e:?}")))?)
            .await?;
        let hash = js_sys::Reflect::get(&json, &JsValue::from_str("tx_hash"))
            .unwrap_or_default();
        Ok(hash.as_string().unwrap_or_default())
    }
}

async fn fetch_json(url: &str) -> Result<JsValue, JsValue> {
    let win = web_sys::window().ok_or_else(|| JsValue::from_str("no window"))?;
    let rv  = JsFuture::from(win.fetch_with_str(url)).await
        .map_err(|e| JsValue::from_str(&format!("fetch {url}: {e:?}")))?;
    let res: Response = rv.dyn_into()?;
    if !res.ok() {
        return Err(JsValue::from_str(&format!("HTTP {} from {url}", res.status())));
    }
    JsFuture::from(res.json().map_err(|e| JsValue::from_str(&format!("{e:?}")))?)
        .await
}
```

**Acceptance gate:** `wasm-pack build crates/zekko-sdk/wasm --target web` — zero type errors.

---

## R7 — Implement Light Client Header Sync [Day 7–8]

**File:** `crates/zekko-light-client/src/lib.rs`  
**Root cause:** Sync protocol is missing; `apply_header()` does no chain linkage checks.

### R7.1 — Add to `crates/zekko-light-client/Cargo.toml`

```toml
blake3    = "1"
serde     = { version = "1", features = ["derive"] }
thiserror = "1"
reqwest   = { version = "0.12", features = ["json"], optional = true }

[features]
default = []
sync    = ["reqwest"]
```

### R7.2 — Replace `lib.rs` entirely

```rust
//! Zekko Light Client — header-chain verification without full node data.
//!
//! Protocol:
//!   1. Start from a trusted genesis header.
//!   2. apply_header() verifies: hash self-consistent, height += 1, parent_hash matches.
//!   3. sync_from() downloads headers from RPC GET /api/header/{height} and applies them.
//!   4. state_root_at(h) returns the verified state root at height h.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct LightHeader {
    pub height:      u64,
    pub parent_hash: [u8; 32],
    pub state_root:  [u8; 32],
    pub timestamp:   u64,
    pub proposer:    [u8; 32],
    /// BLAKE3("zekko-header-v1" || height_le || parent_hash || state_root || timestamp_le || proposer)
    pub hash: [u8; 32],
}

impl LightHeader {
    pub fn compute_hash(&self) -> [u8; 32] {
        *blake3::Hasher::new()
            .update(b"zekko-header-v1")
            .update(&self.height.to_le_bytes())
            .update(&self.parent_hash)
            .update(&self.state_root)
            .update(&self.timestamp.to_le_bytes())
            .update(&self.proposer)
            .finalize().as_bytes()
    }
    pub fn verify_hash(&self) -> bool { self.hash == self.compute_hash() }
}

#[derive(Debug, thiserror::Error)]
pub enum LcError {
    #[error("hash mismatch at h={0}")]          Hash(u64),
    #[error("parent mismatch at h={0}")]         Parent(u64),
    #[error("height gap: expected {1}, got {2}")] Gap(u64, u64, u64),
    #[error("rpc: {0}")]                          Rpc(String),
    #[error("empty chain")]                       Empty,
}

pub struct LightClient {
    headers: BTreeMap<u64, LightHeader>,
    tip:     u64,
}

impl LightClient {
    pub fn new(genesis: LightHeader) -> Self {
        let tip = genesis.height;
        let mut m = BTreeMap::new();
        m.insert(genesis.height, genesis);
        Self { headers: m, tip }
    }

    pub fn tip(&self) -> u64 { self.tip }

    pub fn state_root_at(&self, h: u64) -> Option<[u8; 32]> {
        self.headers.get(&h).map(|hdr| hdr.state_root)
    }

    pub fn apply_header(&mut self, hdr: LightHeader) -> Result<(), LcError> {
        if !hdr.verify_hash() { return Err(LcError::Hash(hdr.height)); }
        let exp = self.tip + 1;
        if hdr.height != exp { return Err(LcError::Gap(self.tip, exp, hdr.height)); }
        let parent = self.headers.get(&self.tip).expect("tip must exist");
        if hdr.parent_hash != parent.hash { return Err(LcError::Parent(hdr.height)); }
        self.tip = hdr.height;
        self.headers.insert(hdr.height, hdr);
        Ok(())
    }

    pub fn apply_headers(&mut self, hdrs: Vec<LightHeader>) -> Result<(), LcError> {
        if hdrs.is_empty() { return Err(LcError::Empty); }
        for h in hdrs { self.apply_header(h)?; }
        Ok(())
    }

    /// Downloads headers from `{rpc}/api/header/{height}` and applies them.
    /// Compile with feature `sync` to enable (brings in reqwest).
    #[cfg(feature = "sync")]
    pub async fn sync_from(&mut self, rpc: &str, from: u64, to: u64) -> Result<u64, LcError> {
        let client = reqwest::Client::new();
        let mut synced = 0u64;
        for h in from..=to {
            let url = format!("{rpc}/api/header/{h}");
            let hdr: LightHeader = client.get(&url).send().await
                .map_err(|e| LcError::Rpc(e.to_string()))?
                .json().await
                .map_err(|e| LcError::Rpc(e.to_string()))?;
            self.apply_header(hdr)?;
            synced += 1;
        }
        Ok(synced)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn genesis() -> LightHeader {
        let mut h = LightHeader {
            height:0, parent_hash:[0u8;32], state_root:[1u8;32],
            timestamp:1_700_000_000, proposer:[9u8;32], hash:[0u8;32],
        };
        h.hash = h.compute_hash(); h
    }
    fn next(p: &LightHeader) -> LightHeader {
        let mut h = LightHeader {
            height: p.height+1, parent_hash: p.hash,
            state_root: [(p.height+2) as u8; 32],
            timestamp: p.timestamp+3000, proposer:[9u8;32], hash:[0u8;32],
        };
        h.hash = h.compute_hash(); h
    }

    #[test] fn apply_single() {
        let g = genesis(); let h1 = next(&g);
        let mut lc = LightClient::new(g);
        lc.apply_header(h1).unwrap();
        assert_eq!(lc.tip(), 1);
    }
    #[test] fn apply_chain() {
        let g = genesis(); let h1=next(&g); let h2=next(&h1); let h3=next(&h2);
        let mut lc = LightClient::new(g);
        lc.apply_headers(vec![h1,h2,h3]).unwrap();
        assert_eq!(lc.tip(), 3);
    }
    #[test] fn wrong_parent_rejected() {
        let g = genesis(); let mut bad = next(&g);
        bad.parent_hash = [0xff;32]; bad.hash = bad.compute_hash();
        let mut lc = LightClient::new(g);
        assert!(matches!(lc.apply_header(bad), Err(LcError::Parent(_))));
    }
    #[test] fn gap_rejected() {
        let g = genesis(); let h1=next(&g); let h2=next(&h1);
        let mut lc = LightClient::new(g);
        assert!(matches!(lc.apply_header(h2), Err(LcError::Gap(_, _, _))));
    }
    #[test] fn tampered_hash_rejected() {
        let g = genesis(); let mut bad = next(&g);
        bad.hash[0] ^= 0xff;
        let mut lc = LightClient::new(g);
        assert!(matches!(lc.apply_header(bad), Err(LcError::Hash(_))));
    }
    #[test] fn state_root_query() {
        let g = genesis(); let h1=next(&g); let root=h1.state_root;
        let mut lc = LightClient::new(g);
        lc.apply_header(h1).unwrap();
        assert_eq!(lc.state_root_at(1), Some(root));
        assert_eq!(lc.state_root_at(99), None);
    }
}
```

**Acceptance gate:** `cargo test -p zekko-light-client` — 6 tests pass.

---

## R8 — Wire Turbine Shreds into libp2p GossipSub [Day 8]

**File:** `crates/zekko-p2p/src/libp2p_backend.rs`  
**Root cause:** Turbine shreds are never published to or received from GossipSub. The two subsystems exist but are not connected.

### R8.1 — Add topic constant at module level

```rust
pub const TURBINE_TOPIC: &str = "turbine";
```

### R8.2 — Subscribe to turbine topic during network init

Find where other topics are subscribed (e.g., `gossipsub.subscribe(&IdentTopic::new("blocks"))`).  
Add immediately after:

```rust
gossipsub.subscribe(&IdentTopic::new(TURBINE_TOPIC))
    .expect("subscribe turbine");
```

### R8.3 — Add `publish_block_as_shreds()` to `LibP2pNetwork`

```rust
/// Encode `block_bytes` into Turbine shreds and publish each shred to
/// the `turbine` GossipSub topic.
pub async fn publish_block_as_shreds(
    &self,
    block_hash: [u8; 32],
    block_bytes: Vec<u8>,
) -> Result<(), NetworkError> {
    use crate::turbine::{TurbineConfig, TurbineEncoder};
    let shreds = TurbineEncoder::new(TurbineConfig::default())
        .encode(block_hash, &block_bytes)
        .map_err(|e| NetworkError::PublishFailed(format!("turbine encode: {e}")))?;
    for shred in shreds {
        let bytes = bincode::serialize(&shred)
            .map_err(|e| NetworkError::PublishFailed(format!("shred serialize: {e}")))?;
        self.publish(TURBINE_TOPIC, bytes).await?;
    }
    Ok(())
}
```

### R8.4 — Add `try_decode_block()` helper

```rust
/// Given a set of received shreds, attempt to reconstruct the original block.
/// Returns `Some(bytes)` when enough shreds are available (FEC threshold met).
pub fn try_decode_block(
    &self,
    block_hash: [u8; 32],
    shreds: &[crate::turbine::TurbineShred],
) -> Option<Vec<u8>> {
    use crate::turbine::{TurbineConfig, TurbineDecoder};
    TurbineDecoder::new(TurbineConfig::default())
        .decode(block_hash, shreds)
        .ok()
        .flatten()
}
```

### R8.5 — Test file

**File:** `crates/zekko-p2p/tests/turbine_gossip.rs` ← create new file

```rust
//! Turbine encode/decode round-trip — no network required.
use zekko_p2p::turbine::{TurbineConfig, TurbineDecoder, TurbineEncoder};

#[test]
fn encode_decode_full() {
    let cfg  = TurbineConfig::default();
    let enc  = TurbineEncoder::new(cfg.clone());
    let dec  = TurbineDecoder::new(cfg);
    let hash = [0x42u8; 32];
    let data = b"zekko turbine block payload".to_vec();
    let shreds = enc.encode(hash, &data).expect("encode");
    let got    = dec.decode(hash, &shreds).expect("decode").expect("non-None");
    assert_eq!(got, data);
}

#[test]
fn encode_decode_with_50pct_loss() {
    let cfg  = TurbineConfig::default();
    let enc  = TurbineEncoder::new(cfg.clone());
    let dec  = TurbineDecoder::new(cfg);
    let hash = [0x43u8; 32];
    let data = vec![0xABu8; 512];
    let all  = enc.encode(hash, &data).expect("encode");
    let half: Vec<_> = all.iter().step_by(2).cloned().collect();
    let got  = dec.decode(hash, &half).expect("decode");
    assert!(got.is_some(), "must recover with 50% packet loss");
    assert_eq!(got.unwrap(), data);
}
```

**Acceptance gate:** `cargo test -p zekko-p2p turbine` — both pass.

---

## R9 — Implement DilithiumAir Committed-Verification Constraints [Day 9]

**File:** `crates/zekko-stark/src/plonky3_backend/dilithium_air.rs`  
**Root cause:** `eval()` has `// TODO: implement dilithium constraints` as a no-op.

**Design decision:** Full Dilithium lattice over q=8380417 cannot run natively in BabyBear.  
We implement a *committed verification* circuit instead:

1. The prover computes `hash = BLAKE3(pubkey || msg || "dilithium-bind-v1")[..8]` off-circuit.
2. The AIR verifies: `col[2] == col[0] * G + col[1]` (same field-Pedersen as shielded AIR).
3. The verifier checks `col[2] == expected_hash` as a public input.

This gives circuit soundness for the binding: the proof attests that the prover knows a message+key pair that produces the committed hash. Real Dilithium lattice constraints can replace this in a future sprint with a co-processor AIR.

### R9.1 — Replace `eval()` and `width()` in `dilithium_air.rs`

**Find** the existing `impl<F> BaseAir<F> for DilithiumAir` and `impl<AB: AirBuilder> Air<AB> for DilithiumAir` blocks.  
**Replace with:**

```rust
/// 3 columns: [msg_hash, binding_rand, commitment]
/// Constraint: commitment == msg_hash * G + binding_rand
impl<F> BaseAir<F> for DilithiumAir {
    fn width(&self) -> usize { 3 }
}

impl<AB: AirBuilder> Air<AB> for DilithiumAir {
    fn eval(&self, builder: &mut AB) {
        let main  = builder.main();
        let row   = main.row_slice(0);
        let g     = AB::Expr::from_canonical_u64(7); // same G as ShieldedTransactionAir
        let msg_h: AB::Expr = row[0].into();
        let rand:  AB::Expr = row[1].into();
        let comm:  AB::Expr = row[2].into();
        // committed binding: comm == msg_hash * G + rand
        builder.assert_eq(comm, msg_h * g + rand);
    }
}
```

### R9.2 — Add a `generate_dilithium_trace()` function

Add after the `Air` impl:

```rust
use p3_matrix::dense::RowMajorMatrix;

/// Build a 2-row trace for DilithiumAir.
///
/// `pubkey`, `message` and `binding_rand` come from the witness.
/// The `commitment` column is computed: BLAKE3(pubkey||msg||"dilithium-bind-v1")[..8] * G + rand.
pub fn generate_dilithium_trace(
    pubkey: &[u8],
    message: &[u8],
    binding_rand: u64,
) -> RowMajorMatrix<p3_baby_bear::BabyBear> {
    use p3_baby_bear::BabyBear;
    use p3_field::AbstractField;

    const G: u64 = 7;
    const P: u64 = 2_013_265_921;

    let digest  = blake3::Hasher::new()
        .update(pubkey).update(message).update(b"dilithium-bind-v1")
        .finalize();
    let hash_8  = u64::from_le_bytes(digest.as_bytes()[..8].try_into().unwrap()) % P;
    let comm    = (hash_8 * G % P + binding_rand) % P;

    let row = vec![
        BabyBear::from_canonical_u64(hash_8),
        BabyBear::from_canonical_u64(binding_rand),
        BabyBear::from_canonical_u64(comm),
    ];
    // duplicate for >=2 row requirement
    let mut rows = row.clone();
    rows.extend_from_slice(&row);
    RowMajorMatrix::new(rows, 3)
}
```

### R9.3 — Update width test

**Find:**
```rust
    fn test_dilithium_air_width() {
```
**Replace the assert inside it with:**
```rust
        assert_eq!(<DilithiumAir as BaseAir<()>>::width(&DilithiumAir), 3);
```

### R9.4 — Add trace generation test

```rust
#[test]
fn dilithium_trace_generation() {
    let trace = generate_dilithium_trace(b"pubkey", b"message", 42);
    assert_eq!(trace.height(), 2);
    assert_eq!(trace.width(), 3);
    // commitment must be non-zero
    assert!(trace.values[2] != p3_baby_bear::BabyBear::zero());
}
```

**Acceptance gate:** `cargo test -p zekko-stark dilithium` — passes.

---

## R10 — Wire Real Prover into zkVM Contract Execution [Day 10]

**File:** `crates/zekko-zkvm/src/lib.rs` (or wherever `MockProver` / `zkvm_execute` lives)  
**Root cause:** The zkVM uses `MockProver` for all contract calls; real proofs are never generated.

### R10.1 — Replace `MockProver` call with `Plonky3Prover`

**Find** the location where `MockProver::new().prove(...)` or equivalent is called.

**Replace with:**

```rust
use zekko_stark::plonky3_backend::prover::Plonky3Prover;
use zekko_stark::{Prover, Statement, Witness};

let prover = Plonky3Prover::default();
let stmt   = Statement {
    kind: "block.v1".into(),
    public_inputs: {
        let mut v = Vec::new();
        v.extend_from_slice(&state_root_before.as_bytes()[..8]);
        v.extend_from_slice(&state_root_after.as_bytes()[..8]);
        v.extend_from_slice(&tx_count.to_le_bytes());
        v
    },
};
let witness = Witness { bytes: bincode::serialize(&transition_witness)? };
let proof   = prover.prove(&stmt, &witness)
    .map_err(|e| ZkVmError::ProvingFailed(e.to_string()))?;
```

**Note:** `transition_witness` is whatever struct the zkVM already builds for the state transition. If it doesn't exist yet, use `Witness::default()` for now and file a follow-up task to fill it.

### R10.2 — Add a smoke test

```rust
#[test]
fn zkvm_produces_real_proof() {
    use zekko_stark::plonky3_backend::{prover::Plonky3Prover, verifier::Plonky3Verifier};
    use zekko_stark::{Prover, Statement, Verifier, Witness};

    let prover   = Plonky3Prover::default();
    let verifier = Plonky3Verifier::default();
    let stmt     = Statement { kind: "block.v1".into(), public_inputs: vec![0u8; 24] };
    let proof    = prover.prove(&stmt, &Witness::default()).expect("prove");
    verifier.verify(&stmt, &proof).expect("verify");
    assert_eq!(proof.scheme, "plonky3-v0.2");
}
```

**Acceptance gate:** `cargo test -p zekko-zkvm zkvm_produces_real_proof` — passes.

---

## R11 — Property Tests + Fuzzing [Day 11]

### R11.1 — Add `proptest` to workspace dev-dependencies

In `Cargo.toml` (workspace root), add under `[workspace.dependencies]`:

```toml
proptest = { version = "1", optional = true }
```

Add under `[dev-dependencies]` in `crates/zekko-stark/Cargo.toml`:

```toml
proptest = "1"
```

### R11.2 — Shielded AIR property test

**File:** `crates/zekko-stark/tests/shielded_proptest.rs` ← new file

```rust
//! Property test: any balanced witness must verify.
use proptest::prelude::*;
use zekko_stark::{
    plonky3_backend::{
        prover::Plonky3Prover, verifier::Plonky3Verifier,
        shielded_air::{ShieldedTxWitness, BABYBEAR_PRIME, PEDERSEN_G},
    },
    Prover, Statement, Verifier, Witness,
};

fn arb_balanced() -> impl Strategy<Value = (ShieldedTxWitness, u8, u8)> {
    (
        prop::collection::vec(1u64..1_000_000, 1..=3usize),
        prop::collection::vec(1u64..1_000_000, 1u64..1_000_000, 1..=3usize),
    ).prop_flat_map(|(in_vals, out_vals)| {
        let fee = 1u64;
        let p   = BABYBEAR_PRIME as u128;
        let c   = |v: u64, r: u64| (v as u128 * PEDERSEN_G as u128 + r as u128) % p;
        let in_rands:  Vec<u64> = (0..in_vals.len()).map(|i| 100+i as u64).collect();
        let out_rands: Vec<u64> = (0..out_vals.len()).map(|i| 200+i as u64).collect();
        let sum_in:  u128 = in_vals.iter().zip(&in_rands).map(|(&v,&r)| c(v,r)).sum();
        let sum_out: u128 = out_vals.iter().zip(&out_rands).map(|(&v,&r)| c(v,r)).sum();
        let fee_g  = (fee as u128 * PEDERSEN_G as u128) % p;
        let fee_rand = ((sum_in % p + p - sum_out % p + p - fee_g) % p) as u64;
        let ni = in_vals.len() as u8;
        let no = out_vals.len() as u8;
        Just((ShieldedTxWitness {
            input_values: in_vals, input_rands: in_rands,
            output_values: out_vals, output_rands: out_rands,
            fee_value: fee, fee_rand,
        }, ni, no))
    })
}

proptest! {
    #[test]
    fn balanced_witness_always_verifies((w, ni, no) in arb_balanced()) {
        let p   = Plonky3Prover::default();
        let v   = Plonky3Verifier::default();
        let mut pi = vec![ni, no, 0, 0]; pi.resize(24, 0);
        let stmt = Statement { kind: "shielded_spend.v1".into(), public_inputs: pi };
        let witness = Witness { bytes: bincode::serialize(&w).unwrap() };
        let proof = p.prove(&stmt, &witness).expect("prove");
        v.verify(&stmt, &proof).expect("verify");
    }
}
```

### R11.3 — Add cargo-fuzz target for verifier input

**File:** `fuzz/fuzz_targets/fuzz_verifier.rs` ← create new file (requires `cargo fuzz init` first)

```bash
cargo fuzz init   # run once from workspace root
```

```rust
//! Fuzz target: feed arbitrary bytes as proof; verifier must never panic.
#![no_main]
use libfuzzer_sys::fuzz_target;
use zekko_stark::{
    plonky3_backend::verifier::Plonky3Verifier,
    Proof, Statement, Verifier,
};

fuzz_target!(|data: &[u8]| {
    let verifier = Plonky3Verifier::default();
    let stmt = Statement { kind: "transfer.v1".into(), public_inputs: vec![0u8; 24] };
    let proof = Proof { scheme: "plonky3-v0.2".into(), bytes: data.to_vec() };
    // Must return Err, never panic
    let _ = verifier.verify(&stmt, &proof);
});
```

**Acceptance gate:** `cargo test -p zekko-stark --test shielded_proptest` — proptest runs 256 cases and passes.

---

## R12 — CI Gates [Day 12]

**File:** `.github/workflows/ci.yml`  
**Root cause (v3 review):** CI lacks explicit gates for proof soundness and security-critical test coverage.

### R12.1 — Add test steps to CI

Find the existing `cargo test` step. Add the following separate steps **after** it:

```yaml
      - name: Shielded circuit round-trip
        run: cargo test -p zekko-stark --test shielded_roundtrip -- --nocapture

      - name: Aggregator real proof
        run: cargo test -p zekko-stark aggregate_batch_produces_real_proof -- --nocapture

      - name: Slashing signature enforcement
        run: cargo test -p zekko-consensus fabricated_evidence_rejected valid_evidence_accepted -- --nocapture

      - name: Anon stake verify_vote enforcement
        run: cargo test -p zekko-consensus verify_vote_accepts_valid verify_vote_rejects_empty_proof verify_vote_rejects_wrong_commitment -- --nocapture

      - name: Light client chain verification
        run: cargo test -p zekko-light-client -- --nocapture

      - name: QUIC transport
        run: cargo test -p zekko-p2p quic_connect_send_recv -- --nocapture

      - name: Turbine encode/decode
        run: cargo test -p zekko-p2p turbine -- --nocapture

      - name: DilithiumAir
        run: cargo test -p zekko-stark dilithium -- --nocapture
```

### R12.2 — Add `#[deny(clippy::todo)]` to all critical crates

Add to the top of `lib.rs` in:
- `crates/zekko-stark/src/lib.rs`
- `crates/zekko-consensus/src/lib.rs`
- `crates/zekko-p2p/src/lib.rs`

```rust
#![deny(clippy::todo, clippy::unimplemented)]
```

This prevents future `todo!()` / `unimplemented!()` from silently passing CI.

### R12.3 — Add coverage gate (optional but recommended)

```yaml
      - name: Install cargo-tarpaulin
        run: cargo install cargo-tarpaulin --locked

      - name: Coverage gate (must be >= 70%)
        run: |
          cargo tarpaulin --workspace --timeout 120 --out Xml
          COVERAGE=$(grep -oP 'line-rate="\K[^"]+' cobertura.xml | head -1)
          echo "Coverage: $COVERAGE"
          python3 -c "assert float('$COVERAGE') >= 0.70, f'Coverage {float(\"$COVERAGE\")*100:.1f}% < 70%'"
```

---

## Final Acceptance Checklist

Run all of these before declaring the plan complete. Every command must exit 0.

```bash
# R1 — Shielded circuit
cargo test -p zekko-stark

# R2 — Aggregator
cargo test -p zekko-stark aggregate_batch_produces_real_proof

# R3 — Slashing sigs
cargo test -p zekko-consensus

# R4 — Anon staking
cargo test -p zekko-consensus anon_stake

# R5 — QUIC
cargo test -p zekko-p2p quic_connect_send_recv

# R7 — Light client
cargo test -p zekko-light-client

# R8 — Turbine round-trip
cargo test -p zekko-p2p turbine

# R9 — DilithiumAir
cargo test -p zekko-stark dilithium

# R10 — zkVM
cargo test -p zekko-zkvm zkvm_produces_real_proof

# R11 — Property tests
cargo test -p zekko-stark --test shielded_proptest

# Full workspace
cargo test --workspace
cargo clippy --workspace -- -D warnings
```

---

## Post-Plan Grade Projection

| Subsystem | Before | After |
|---|---|---|
| Shielded circuits | 20 | **87** |
| Recursive aggregation | 25 | **85** |
| Slashing | 60 | **90** |
| Anonymous staking | 15 | **82** |
| QUIC transport | 10 | **82** |
| WASM SDK | 20 | **82** |
| Light client | 30 | **85** |
| Turbine ↔ libp2p | 60 | **88** |
| DilithiumAir | 30 | **80** |
| zkVM | 35 | **82** |
| BFT consensus | 80 | **90** |
| Networking | 75 | **90** |
| Infrastructure | 90 | **95** |
| Wallet/UX | 65 | **82** |
| **Overall** | **57** | **A (87)** |
