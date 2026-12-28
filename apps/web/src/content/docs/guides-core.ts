// SPDX-License-Identifier: MIT OR Apache-2.0
import type { DocGuide } from './types';

export const CORE_DOC_GUIDES: readonly DocGuide[] = [
  {
    slug: 'quickstart',
    title: '5-Minute Developer Quickstart',
    shortTitle: 'Quickstart',
    category: 'Getting Started',
    summary:
      'Generate dual-curve post-quantum signatures in Rust or browser WebAssembly, scan a repository for quantum exposure, and query zekko-testnet-2.',
    readingTime: '5 min read',
    sourcePath: 'README.md',
    keywords: [
      'quickstart',
      'install',
      'cargo',
      'npm',
      'pq-sdk',
      'zekko-crypto',
      'zekko-scan',
      'wasm',
      'testnet',
      'curl',
    ],
    sections: [
      {
        id: 'choose-your-path',
        heading: 'Choose Your Entry Path',
        blocks: [
          {
            type: 'paragraph',
            text: 'Zekko ships pure-Rust post-quantum cryptography (zero C-FFI), a browser/Node WebAssembly SDK (`@zekko/pq-sdk`), an offline CycloneDX CBOM scanner (`zekko-scan`), and a public reference testnet (`zekko-testnet-2`). Pick the integration surface that matches your stack.',
          },
          {
            type: 'callout',
            tone: 'warning',
            title: 'Independent Audit Status: Pending',
            text: 'ML-DSA is standardized in NIST FIPS 204; Zekko is not represented as a FIPS-validated module. Independent third-party cryptographic audit is pending. Use Zekko for evaluation, R&D, and non-production fixtures only. Read [What Zekko Is (and Is Not)](/docs/what-zekko-is) and [If zekko.network Goes Away](/docs/if-zekko-disappears) before relying on the testnet.',
          },
        ],
      },
      {
        id: 'rust-crate',
        heading: '1. Sign & Verify in Rust (`zekko-crypto`)',
        blocks: [
          {
            type: 'paragraph',
            text: 'Add `zekko-types` and `zekko-crypto` to `Cargo.toml`. Both crates enforce `#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, and `panic = "deny"` in non-test code and compile natively or to `wasm32-unknown-unknown`.',
          },
          {
            type: 'code',
            language: 'toml',
            filename: 'Cargo.toml',
            code: `[dependencies]
zekko-types = { git = "https://github.com/codebytelabs/Zekko", package = "zekko-types" }
zekko-crypto = { git = "https://github.com/codebytelabs/Zekko", package = "zekko-crypto", features = ["ml-dsa", "secp256k1"] }
hex = "0.4"`,
          },
          {
            type: 'code',
            language: 'rust',
            filename: 'src/main.rs',
            code: `use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_types::CryptoScheme;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let keypair = AgileKeypair::generate(CryptoScheme::HybridEd25519MlDsa65)?;
    let payload = b"approve:transfer:100-ZKO";
    let envelope = keypair.sign_envelope("zekko-custody-v1", payload)?;

    // Conjunction (AND) verification: both Ed25519 and ML-DSA-65 must pass.
    verify_envelope(&envelope)?;
    println!("Verified scheme={} key_id={}", envelope.scheme.canonical_name(), hex::encode(keypair.hybrid_key_id()));
    Ok(())
}`,
          },
        ],
      },
      {
        id: 'ts-wasm-sdk',
        heading: '2. Sign Locally in TypeScript / Browser WASM (`@zekko/pq-sdk`)',
        blocks: [
          {
            type: 'paragraph',
            text: '`@zekko/pq-sdk` is a **source preview** (not published on npm yet). Build it locally from the repository and link it with a `file:` dependency. The WASM bundle (`zekko_wasm_bg.wasm`) is `805,711 B` raw (`252,275 B` / `246.36 KiB` gzipped) with zero server key transmission. It loads cleanly in both browsers and Node.js (`v22.20.0` verified).',
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'build-local.sh',
            code: `git clone https://github.com/codebytelabs/Zekko.git
cd Zekko/packages/pq-sdk && npm ci && npm run build:wasm && npm run build
# Then add in your project's package.json:
# "@zekko/pq-sdk": "file:../Zekko/packages/pq-sdk"`,
          },
          {
            type: 'code',
            language: 'typescript',
            filename: 'sign-local.ts',
            code: `import {
  initPqSdk,
  generateKeypair,
  signEnvelope,
  verifyEnvelope,
} from '@zekko/pq-sdk';

await initPqSdk();

const kp = generateKeypair('hybrid-ed25519-mldsa65');
const payload = new TextEncoder().encode('zekko-testnet-2 intent');
const envelope = signEnvelope(kp, 'zekko-custody-v1', payload);

const ok = verifyEnvelope(envelope);
if (!ok) {
  throw new Error('Hybrid envelope verification failed');
}
console.log('keyId:', kp.keyIdHex, 'scheme:', envelope.scheme);`,
          },
        ],
      },
      {
        id: 'cbom-cli',
        heading: '3. Run the Offline CBOM Scanner (`zekko-scan`)',
        blocks: [
          {
            type: 'paragraph',
            text: 'Inventory recognized cryptographic patterns offline and emit CycloneDX 1.6 CBOM JSON or SARIF 2.1.0 for CI review. Download prebuilt binaries (zero Rust required) or install from source with **Rust 1.85+** (verified on `1.85.0`, `1.87.0`, and `1.100.1`) via [`v0.1.1-scanner`](https://github.com/codebytelabs/Zekko/releases/tag/v0.1.1-scanner) (`352b3f72`; not yet on crates.io).',
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'terminal',
            code: `# Install from verified tag v0.1.1-scanner (Rust 1.85+) — or download prebuilt binaries
cargo install --locked --git https://github.com/codebytelabs/Zekko --tag v0.1.1-scanner zekko-scan
zekko-scan repo . --format markdown
zekko-scan repo . --format cbom --out cbom.json
zekko-scan repo . --format sarif --out sarif.json`,
          },
        ],
      },
      {
        id: 'public-testnet-rpc',
        heading: '4. Query the Public Testnet (`zekko-testnet-2`)',
        blocks: [
          {
            type: 'paragraph',
            text: 'Public reference testnet · test assets have no monetary value · service may reset · independent audit pending. Point `ZEKKO_RPC_URL` at your local node (`http://127.0.0.1:26657`) or the public reference endpoint (`https://testnet-rpc.zekko.network`).',
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'terminal',
            code: `ZEKKO_RPC_URL="\${ZEKKO_RPC_URL:-http://127.0.0.1:26657}"
curl -s "\${ZEKKO_RPC_URL}/health" | jq
curl -s "\${ZEKKO_RPC_URL}/v1/info" | jq`,
          },
          {
            type: 'add-testnet-card',
          },
        ],
      },
      {
        id: 'metamask-snap-local',
        heading: '5. Local MetaMask Flask Snap Preview (`@zekko/snap`)',
        blocks: [
          {
            type: 'paragraph',
            text: 'Zekko ships `@zekko/snap` as a **Developer Preview** for MetaMask Flask only. It runs pure-Rust FIPS 204 ML-DSA-65 WASM inside MetaMask\'s SES sandbox with zero network permissions. Public `snaps.metamask.io` directory listing requires a third-party audit. Start a local Snap dev server after building `@zekko/pq-sdk`:',
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'serve-snap.sh',
            code: `cd packages/zekko-snap && npm ci && npm run build && npm run serve`,
          },
        ],
      },
    ],
  },
  {
    slug: 'architecture',
    title: 'Protocol & Cryptographic Architecture',
    shortTitle: 'Architecture',
    category: 'Core Protocol & APIs',
    summary:
      'Pure-Rust NIST FIPS 204 stack, ZEKKO_ENV_V1 HybridEnvelope wire format, public-key-bound signing_preimage(), domain-separated KDFs, and zekko-testnet-2 node architecture.',
    readingTime: '8 min read',
    sourcePath: 'crates/zekko-types/src/envelope.rs',
    keywords: [
      'architecture',
      'fips 204',
      'ml-dsa',
      'hybrid envelope',
      'ZEKKO_ENV_V1',
      'signing_preimage',
      'kdf',
      'blake3',
      'ed25519',
      'secp256k1',
      'downgrade',
    ],
    sections: [
      {
        id: 'pure-rust-stack',
        heading: 'Pure-Rust FIPS 204 Stack (Zero C-FFI)',
        blocks: [
          {
            type: 'paragraph',
            text: 'Core signing and verification avoid C-FFI libraries (`pqcrypto-dilithium` / liboqs) so every primitive compiles deterministically to native targets and `wasm32-unknown-unknown` under `#![deny(unsafe_code)]`.',
          },
          {
            type: 'table',
            caption: 'Core Cryptographic Dependencies',
            headers: ['Crate', 'Pinned Version', 'Role', 'Hardening'],
            rows: [
              ['fips204', '0.5.2', 'Finalized NIST FIPS 204 ML-DSA-44/65/87', 'Pure Rust, #![no_std], zero C-FFI'],
              ['ed25519-dalek', '2', 'Ed25519 signatures (Solana/Sui/Cosmos compat)', 'verify_strict() rejects small-order keys'],
              ['k256', '0.14.0', 'secp256k1 ECDSA (Bitcoin/Ethereum compat)', 'Canonical low-S normalization'],
              ['blake3', '1', 'Preimage hashing, key IDs, audit chain, KDF', 'Domain-separated derivation contexts'],
            ],
          },
        ],
      },
      {
        id: 'hybrid-envelope-wire',
        heading: 'HybridEnvelope (`ZEKKO_ENV_V1`) Wire Format',
        blocks: [
          {
            type: 'paragraph',
            text: '`HybridEnvelope` is a versioned, scheme-tagged container defined in `crates/zekko-types/src/envelope.rs` (`ENVELOPE_VERSION = 1`). All nine `CryptoScheme` variants share one uniform envelope structure.',
          },
          {
            type: 'table',
            caption: 'Envelope Bounds & Wire Limits',
            headers: ['Constant', 'Value', 'Purpose'],
            rows: [
              ['ENVELOPE_VERSION', '1', 'Wire schema version byte'],
              ['ENVELOPE_PREIMAGE_TAG', 'b"ZEKKO_ENV_V1"', 'Domain tag prefix for signing preimages'],
              ['MAX_DOMAIN_LEN', '128 B', 'Upper bound on caller domain string'],
              ['MAX_PAYLOAD_LEN', '1,048,576 B (1 MiB)', 'Upper bound on raw payload bytes'],
              ['MAX_ENVELOPE_BYTES', '2,097,152 B (2 MiB)', 'Strict bincode decode limit preventing OOM DoS'],
            ],
          },
          {
            type: 'table',
            caption: 'Exact Finalized FIPS 204 & Hybrid Key/Signature Sizes',
            headers: ['CryptoScheme', 'ID', 'PK (B)', 'Sig (B)', 'Mode'],
            rows: [
              ['Ed25519', '1', '32', '64', 'Classical'],
              ['Secp256k1Ecdsa', '2', '33', '64', 'Classical'],
              ['MlDsa44', '10', '1,312', '2,420', 'Pure PQ (Cat 2)'],
              ['MlDsa65', '11', '1,952', '3,309', 'Pure PQ (Cat 3)'],
              ['MlDsa87', '12', '2,592', '4,627', 'Pure PQ (Cat 5)'],
              ['HybridEd25519MlDsa65', '20', '1,984', '3,373', 'Dual-Curve Hybrid'],
              ['HybridSecp256k1MlDsa65', '21', '1,985', '3,373', 'Dual-Curve Hybrid'],
              ['HybridEd25519MlDsa87', '22', '2,624', '4,691', 'Dual-Curve Hybrid'],
              ['HybridSecp256k1MlDsa87', '23', '2,625', '4,691', 'Dual-Curve Hybrid'],
            ],
          },
        ],
      },
      {
        id: 'pk-bound-preimage',
        heading: 'Public-Key-Bound `signing_preimage()` & Conjunction Semantics',
        blocks: [
          {
            type: 'paragraph',
            text: 'Both signature legs sign the exact same canonical preimage generated by `HybridEnvelope::signing_preimage()`. Binding `classical_pk` and `pq_pk` directly into the signed digest prevents cross-leg key substitution and downgrade stripping.',
          },
          {
            type: 'code',
            language: 'text',
            filename: 'preimage-layout',
            code: `signing_preimage =
  "ZEKKO_ENV_V1"
  || version (u8 = 1)
  || scheme.id() (u8)
  || domain_len (u32 LE) || domain_utf8
  || payload_len (u32 LE) || payload_bytes
  || classical_pk_len (u32 LE) || classical_pk
  || pq_pk_len (u32 LE) || pq_pk`,
          },
          {
            type: 'list',
            items: [
              'Conjunction (AND) verification: hybrid envelopes pass only when both the classical signature and the ML-DSA signature verify strictly.',
              'Domain isolation: a signature produced for `"zekko-testnet-2:tx:v1"` cannot be replayed under `"zekko-testnet-2:swap:v1"` or any other domain.',
              'Key identity: `key_id = BLAKE3("ZEKKO_HYBRID_ID_v1" || scheme.id() || classical_pk || pq_pk)` and bech32m addresses use HRP `"zk"` (`zk1...`).',
            ],
          },
        ],
      },
      {
        id: 'kdf-domain-separation',
        heading: 'KDF Domain Separation & Zeroize Hygiene',
        blocks: [
          {
            type: 'paragraph',
            text: 'When deriving keys deterministically from a 32-byte master seed via `AgileKeypair::from_master_seed()`, `zekko-crypto` mixes `scheme.id() || master_seed` into distinct BLAKE3 `derive_key` contexts inside `Zeroizing<[u8; 33]>` buffers.',
          },
          {
            type: 'code',
            language: 'rust',
            filename: 'crates/zekko-crypto/src/agility.rs',
            code: `pub fn derive_classical_seed(scheme: CryptoScheme, master_seed: &[u8; 32]) -> [u8; 32] {
    let mut input = Zeroizing::new([0u8; 33]);
    input[0] = scheme.id();
    input[1..].copy_from_slice(master_seed);
    blake3::derive_key("zekko-pq-v1 classical-key", input.as_ref())
}

pub fn derive_pq_seed(scheme: CryptoScheme, master_seed: &[u8; 32]) -> [u8; 32] {
    let mut input = Zeroizing::new([0u8; 33]);
    input[0] = scheme.id();
    input[1..].copy_from_slice(master_seed);
    blake3::derive_key("zekko-pq-v1 mldsa-key", input.as_ref())
}`,
          },
          {
            type: 'paragraph',
            text: 'Because `scheme.id()` is mixed into the input and classical/PQ contexts differ, deriving two different schemes from the same master seed never produces overlapping sub-keys.',
          },
        ],
      },
      {
        id: 'testnet-architecture',
        heading: '`zekko-testnet-2` Node Architecture',
        blocks: [
          {
            type: 'paragraph',
            text: '`crates/zekko-testnet-node` runs a hardened Axum server enforcing a `256 KiB` HTTP body cap (`MAX_HTTP_BODY_BYTES`), explicit CORS allowlisting (`ZEKKO_CORS_ORIGINS`), CPU-offloaded `tokio::task::spawn_blocking` signature verification, a rate-limited faucet, and constant-product AMM pools (`ZKO`, `USDC`, `WBTC`).',
          },
          {
            type: 'list',
            items: [
              'Zero private-key custody on server: users sign `TransferIntent` and `SwapIntent` JSON payloads locally in WASM or the Chrome MV3 extension.',
              'Domain separation per action: `zekko-testnet-2:tx:v1`, `zekko-testnet-2:swap:v1`, and `zekko-testnet-2:faucet:v1`.',
              'Real-time push feed: `/ws` streams `block` and `tx` JSON events for the Explorer, Wallet, and Status pages.',
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'sdk-reference',
    title: 'SDK & Provider API Reference',
    shortTitle: 'SDK Reference',
    category: 'Core Protocol & APIs',
    summary:
      'Exact API signatures for zekko-crypto (AgileKeypair, HybridSigner, AuditedSigner), @zekko/pq-sdk (WASM/ESM), and @zekko/provider (window.zekko & React hooks).',
    readingTime: '7 min read',
    sourcePath: 'crates/zekko-crypto/src/signer.rs',
    keywords: [
      'sdk',
      'api',
      'AgileKeypair',
      'HybridSigner',
      'AuditedSigner',
      'InMemoryHybridSigner',
      'AuditLogEntry',
      '@zekko/pq-sdk',
      '@zekko/provider',
      'window.zekko',
      'useZekko',
    ],
    sections: [
      {
        id: 'rust-agile-keypair',
        heading: 'Rust: `AgileKeypair` & `verify_envelope`',
        blocks: [
          {
            type: 'paragraph',
            text: '`AgileKeypair` in `crates/zekko-crypto/src/agility.rs` unifies all 9 classical, pure-PQ, and dual-curve hybrid schemes behind one zeroize-on-drop type with redacted `fmt::Debug` output.',
          },
          {
            type: 'table',
            headers: ['Method / Function', 'Description'],
            rows: [
              ['AgileKeypair::generate(scheme)', 'Generates a fresh keypair from the OS CSPRNG.'],
              ['AgileKeypair::from_master_seed(scheme, seed)', 'Deterministic derivation via domain-separated BLAKE3 KDFs.'],
              ['keypair.scheme()', 'Returns the active CryptoScheme variant.'],
              ['keypair.hybrid_key_id()', 'Returns the 32-byte ZEKKO_HYBRID_ID_v1 digest.'],
              ['keypair.public_key_bytes()', 'Returns tagged HybridPublicKeyBytes.'],
              ['keypair.sign_envelope(domain, payload)', 'Produces a versioned HybridEnvelope (ZEKKO_ENV_V1).'],
              ['verify_envelope(&envelope)', 'Strict verification (AND semantics for hybrid schemes).'],
            ],
          },
        ],
      },
      {
        id: 'rust-hybrid-signer',
        heading: 'Rust: `HybridSigner` & `AuditedSigner`',
        blocks: [
          {
            type: 'paragraph',
            text: 'Use the `HybridSigner` trait (`crates/zekko-crypto/src/signer.rs`) so HSM, MPC, KMS, and in-memory backends share one interface. Wrap any signer in `AuditedSigner` to record every signed or rejected attempt in a tamper-evident BLAKE3 hash chain (`ZEKKO_AUDIT_V1`).',
          },
          {
            type: 'code',
            language: 'rust',
            filename: 'crates/zekko-crypto/src/signer.rs',
            code: `pub trait HybridSigner: Send + Sync {
    fn scheme(&self) -> CryptoScheme;
    fn key_id(&self) -> [u8; 32];
    fn public_key_bytes(&self) -> HybridPublicKeyBytes;
    fn sign_envelope(&self, domain: &str, payload: &[u8]) -> Result<HybridEnvelope, CryptoError>;
}`,
          },
          {
            type: 'code',
            language: 'rust',
            filename: 'audited-signer-example.rs',
            code: `use zekko_crypto::signer::{AuditedSigner, HybridSigner, InMemoryHybridSigner};
use zekko_types::CryptoScheme;

let inner = InMemoryHybridSigner::generate(CryptoScheme::HybridSecp256k1MlDsa65)?;
let audited = AuditedSigner::new(inner);

let envelope = audited.sign_envelope("zekko-custody-v1", b"withdrawal:42")?;
let entries = audited.audit_log()?;
assert_eq!(entries.len(), 1);
assert_eq!(entries[0].seq, 0);`,
          },
        ],
      },
      {
        id: 'ts-pq-sdk',
        heading: 'TypeScript / WASM: `@zekko/pq-sdk`',
        blocks: [
          {
            type: 'paragraph',
            text: '`@zekko/pq-sdk` is a **source preview** (not published on npm yet). It wraps `zekko-wasm` with full TypeScript types, automatic browser/Node runtime detection, and direct access to all 9 `CryptoScheme` literals.',
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'build-local.sh',
            code: `git clone https://github.com/codebytelabs/Zekko.git
cd Zekko/packages/pq-sdk && npm ci && npm run build:wasm && npm run build
# Then add in your project's package.json:
# "@zekko/pq-sdk": "file:../Zekko/packages/pq-sdk"`,
          },
          {
            type: 'table',
            headers: ['Export', 'Type / Purpose'],
            rows: [
              ['CryptoScheme', "Union of 'ed25519' | 'secp256k1-ecdsa' | 'mldsa-44' | 'mldsa-65' | 'mldsa-87' | 'hybrid-ed25519-mldsa65' | 'hybrid-secp256k1-mldsa65' | 'hybrid-ed25519-mldsa87' | 'hybrid-secp256k1-mldsa87'"],
              ['initPqSdk()', 'Initializes the WebAssembly module idempotently (browser or Node.js).'],
              ['supportedSchemes()', 'Returns SchemeInfo[] with exact key and signature byte counts.'],
              ['generateKeypair(scheme)', 'Generates a HybridKeypair locally using CSPRNG.'],
              ['deriveKeypairFromSeed(scheme, seedHex)', 'Deterministic derivation matching Rust AgileKeypair::from_master_seed.'],
              ['signEnvelope(kp, domain, payload)', 'Signs domain-separated bytes into a HybridEnvelope JSON object.'],
              ['verifyEnvelope(envelope)', 'Returns boolean after strict Rust-compiled WASM verification.'],
              ['benchmarkScheme(scheme, iterations)', 'Measures live keygenMs, signMs, verifyMs inside the current runtime.'],
            ],
          },
        ],
      },
      {
        id: 'window-zekko-provider',
        heading: 'Wallet Connector: `@zekko/provider` & `window.zekko`',
        blocks: [
          {
            type: 'paragraph',
            text: '`@zekko/provider` standardizes the EIP-1193/6963-style `window.zekko` interface (`version: "1.0.0"`, `isZekko: true`), ships a typed RPC/WebSocket client, **Zekko Wallet (this browser)** (local AES-256-GCM encryption protected by your wallet password, with 24 recovery words rolling out in this release wave), and React `<ZekkoProvider>` / `useZekko()` hooks.',
          },
          {
            type: 'code',
            language: 'typescript',
            filename: 'window-zekko.ts',
            code: `if (window.zekko?.isZekko) {
  const accounts = await window.zekko.request<string[]>({
    method: 'zekko_requestAccounts',
  });
  const chainId = await window.zekko.request<string>({
    method: 'zekko_chainId',
  });
  const envelope = await window.zekko.request({
    method: 'zekko_signEnvelope',
    params: {
      domain: 'zekko-testnet-2:tx:v1',
      payloadHex: '7b7d',
    },
  });
  console.log({ accounts, chainId, envelope });
}`,
          },
          {
            type: 'list',
            items: [
              'Supported RPC methods: `zekko_requestAccounts`, `zekko_accounts`, `zekko_chainId`, `zekko_signEnvelope`, `zekko_switchRpc`.',
              'Emitted events: `accountsChanged`, `chainChanged`, `disconnect`.',
              'Assets supported: `ZKO` (18 decimals), `USDC` (6 decimals; test asset, not USD-backed), `WBTC` (8 decimals; test asset, not BTC-backed).',
            ],
          },
        ],
      },
      {
        id: 'metamask-snap-sdk',
        heading: 'MetaMask Snap: `@zekko/snap` (Flask Developer Preview)',
        blocks: [
          {
            type: 'paragraph',
            text: '`@zekko/snap` (`packages/zekko-snap`) embeds `zekko_wasm_bg.wasm` directly inside MetaMask Flask\'s hardened SES sandbox (`endowment:webassembly`, zero `endowment:network-access`). Raw MetaMask cannot natively sign ML-DSA-65; this Snap provides local hybrid signing derived from `snap_getEntropy`. Public `snaps.metamask.io` listing is pending third-party audit.',
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'snap-local.sh',
            code: `# Requires packages/pq-sdk WASM built first
cd packages/zekko-snap && npm ci && npm run build
npm run serve # Serves local Snap for MetaMask Flask testing`,
          },
        ],
      },
    ],
  },
  {
    slug: 'testnet-rpc',
    title: 'Testnet RPC, REST & WebSocket Reference',
    shortTitle: 'Testnet RPC',
    category: 'Core Protocol & APIs',
    summary:
      'Complete endpoint reference for zekko-testnet-2: copyable curl and TypeScript examples for REST, JSON-RPC 2.0, Prometheus metrics, and live WebSockets.',
    readingTime: '7 min read',
    sourcePath: 'crates/zekko-testnet-node/src/rpc.rs',
    keywords: [
      'rpc',
      'rest',
      'websocket',
      'ws',
      'json-rpc',
      'curl',
      'faucet',
      'swap',
      'pools',
      'metrics',
      'health',
      'zekko-testnet-2',
    ],
    sections: [
      {
        id: 'network-config',
        heading: 'Add Zekko Testnet (`zekko-testnet-2`)',
        blocks: [
          {
            type: 'paragraph',
            text: 'Public reference testnet · test assets have no monetary value · service may reset · independent audit pending. Single-node reference testnet operated by Zekko for evaluation only (centralized block sealer; no external validator set or decentralized consensus). Copy these parameters into local scripts or custom RPC clients (minimum fee `0.001 ZKO` = `10^15 zek`).',
          },
          {
            type: 'add-testnet-card',
          },
        ],
      },
      {
        id: 'rest-endpoints',
        heading: 'HTTP REST Endpoints',
        blocks: [
          {
            type: 'table',
            headers: ['Method', 'Path', 'Description'],
            rows: [
              ['GET', '/health', 'Liveness status, chain_id, height, uptime_secs, version.'],
              ['GET', '/metrics', 'Prometheus text exposition format metrics.'],
              ['GET', '/v1/metrics', 'Structured JSON telemetry snapshot.'],
              ['GET', '/v1/info', 'Chain height, state_root, supply, total_txs, pq_verified_txs, mempool_depth.'],
              ['GET', '/v1/blocks', 'Paginated block headers (`limit`, `cursor`).'],
              ['GET', '/v1/blocks/:height', 'Full block detail including ordered TxRecord array.'],
              ['GET', '/v1/txs', 'Latest confirmed & pending transactions.'],
              ['GET', '/v1/tx/:txid', 'Single transaction record with full HybridEnvelope.'],
              ['GET', '/v1/address/:addr', 'Account nonce, ZKO/USDC/WBTC balances, and tx history.'],
              ['POST', '/v1/tx/submit', 'Submit a client-signed HybridEnvelope transfer.'],
              ['POST', '/v1/faucet', 'Request rate-limited testnet ZKO + USDC drip.'],
              ['GET', '/v1/pools', 'Constant-product AMM pool reserves and spot prices.'],
              ['GET', '/v1/swap/quote', 'Deterministic swap quote with price_impact_bps and fee_amount.'],
              ['POST', '/v1/swap/submit', 'Submit a client-signed HybridEnvelope AMM swap.'],
            ],
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'rest-examples.sh',
            code: `ZEKKO_RPC_URL="\${ZEKKO_RPC_URL:-http://127.0.0.1:26657}"

# Chain summary & latest blocks
curl -s "\${ZEKKO_RPC_URL}/v1/info" | jq
curl -s "\${ZEKKO_RPC_URL}/v1/blocks?limit=5" | jq

# Quote a 10 ZKO -> USDC swap (10 * 10^18 zek)
curl -s "\${ZEKKO_RPC_URL}/v1/swap/quote?pool_id=ZKO-USDC&token_in=ZKO&amount_in=10000000000000000000" | jq

# Request faucet drip (rate-limited per IP and address)
curl -s -X POST "\${ZEKKO_RPC_URL}/v1/faucet" \\
  -H "Content-Type: application/json" \\
  -d '{"address":"zk1yourbech32maddresshere"}' | jq`,
          },
        ],
      },
      {
        id: 'json-rpc',
        heading: 'JSON-RPC 2.0 (`POST /rpc`)',
        blocks: [
          {
            type: 'paragraph',
            text: 'All JSON-RPC 2.0 calls share the `POST /rpc` endpoint with a `256 KiB` body limit. Unknown methods return `-32601`, invalid params return `-32602`, and faucet rate limits return `-32029` with `retry_after_secs`.',
          },
          {
            type: 'list',
            items: [
              '`zekko_chainInfo` — Network summary and PQ verification counters',
              '`zekko_getLatestBlocks` — Paginated block headers (`limit`, `cursor`)',
              '`zekko_getBlockByHeight` — Full block by `height`',
              '`zekko_getTx` — Transaction lookup by `tx_id` / `txid`',
              '`zekko_getLatestTxs` — Recent transactions (`limit`)',
              '`zekko_getAddressSummary` — Account nonce, balances, and tx history',
              '`zekko_sendRawHybridTx` — Submit signed transfer `HybridEnvelope`',
              '`zekko_requestFaucet` — Rate-limited faucet drip for `address`',
              '`zekko_getPools` — AMM liquidity pool views',
              '`zekko_sendRawSwapTx` — Submit signed AMM swap `HybridEnvelope`',
            ],
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'jsonrpc.sh',
            code: `ZEKKO_RPC_URL="\${ZEKKO_RPC_URL:-http://127.0.0.1:26657}"
curl -s -X POST "\${ZEKKO_RPC_URL}/rpc" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"zekko_chainInfo","params":[]}' | jq`,
          },
        ],
      },
      {
        id: 'websocket-stream',
        heading: 'WebSocket Feed (`GET /ws`)',
        blocks: [
          {
            type: 'paragraph',
            text: 'Subscribe to live `block` and `tx` events with zero polling using `ws://127.0.0.1:26657/ws` locally (or `wss://testnet-rpc.zekko.network/ws` for the public reference node).',
          },
          {
            type: 'code',
            language: 'typescript',
            filename: 'subscribe-ws.ts',
            code: `import type { WsEvent } from '@zekko/provider';

const ws = new WebSocket('ws://127.0.0.1:26657/ws');

ws.onmessage = (event) => {
  const msg = JSON.parse(String(event.data)) as WsEvent;
  if (msg.type === 'block') {
    console.log('New block', msg.data.height, 'txs=', msg.data.tx_count);
  } else if (msg.type === 'tx') {
    console.log('Tx', msg.data.tx_id, 'pqVerified=', msg.data.pq_verified);
  }
};`,
          },
        ],
      },
    ],
  },
];
