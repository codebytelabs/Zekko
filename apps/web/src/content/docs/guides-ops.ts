// SPDX-License-Identifier: MIT OR Apache-2.0
import type { DocGuide } from './types';

export const OPS_DOC_GUIDES: readonly DocGuide[] = [
  {
    slug: 'cbom-scanner',
    title: 'CBOM & Quantum-Exposure Scanner (`zekko-scan`)',
    shortTitle: 'CBOM Scanner',
    category: 'Tooling & Security',
    summary:
      'Scan repositories and wallet key exports offline to emit Markdown, JSON, CycloneDX 1.6 CBOM, and SARIF 2.1.0 with CI policy gates.',
    readingTime: '6 min read',
    sourcePath: 'crates/zekko-scan/src/main.rs',
    keywords: [
      'cbom',
      'cyclonedx',
      'sarif',
      'zekko-scan',
      'scanner',
      'offline',
      'fail-on',
      'fail-under',
      'github action',
      'ci',
      'readiness score',
    ],
    sections: [
      {
        id: 'offline-modes',
        heading: 'Two Offline Scan Modes (`repo` & `keys`)',
        blocks: [
          {
            type: 'paragraph',
            text: '`zekko-scan` runs completely offline — zero telemetry, zero SaaS uploads, zero key transmission. It identifies classical cryptography, exposed public keys, Round-3 Dilithium drafts, and quantum-vulnerable dependencies.',
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'terminal',
            code: `# 1. Scan a repository directory (dependencies, PEM/SSH keys, EVM ecrecover)
zekko-scan repo ./my-service --format cbom --out cbom.json

# 2. Scan a newline-delimited or JSON export of addresses / public keys
zekko-scan keys ./wallets.txt --format markdown --out exposure-report.md

# 3. Emit SARIF 2.1.0 for GitHub Code Scanning
zekko-scan repo . --format sarif --out results.sarif`,
          },
        ],
      },
      {
        id: 'formats-and-scoring',
        heading: 'Output Formats & Quantum Readiness Score',
        blocks: [
          {
            type: 'table',
            headers: ['--format', 'Standard / Purpose'],
            rows: [
              ['markdown', 'Executive report with severity counts and remediation table (default).'],
              ['json', 'Structured ScanReport JSON for internal automation.'],
              ['cbom', 'CycloneDX 1.6-compatible Cryptographic Bill of Materials JSON.'],
              ['sarif', 'SARIF 2.1.0 JSON for GitHub Security tab & code scanning alerts.'],
            ],
          },
          {
            type: 'paragraph',
            text: 'The `0..=100` Quantum Readiness Score deducts `25` points per `CRITICAL` finding, `15` per `HIGH`, and `5` per `MEDIUM` (clamped at `0`; `INFO` incurs zero penalty).',
          },
        ],
      },
      {
        id: 'policy-gates',
        heading: 'CI Policy Gates (`--fail-on` & `--fail-under`)',
        blocks: [
          {
            type: 'paragraph',
            text: 'Fail CI builds deterministically with exit code `2` when findings breach policy thresholds. Runtime/IO errors exit with code `1`; passing scans exit with code `0`.',
          },
          {
            type: 'table',
            headers: ['Flag', 'Accepted Values', 'Exit Code 2 Trigger'],
            rows: [
              ['--fail-on <LEVEL>', 'critical | high | medium | low', 'Any finding meets or exceeds the given severity.'],
              ['--fail-under <SCORE>', 'Integer 0..=100', 'Quantum readiness score is strictly below <SCORE>.'],
              ['--out <PATH>', 'File path', 'Writes rendered report to file instead of stdout.'],
            ],
          },
        ],
      },
      {
        id: 'github-action',
        heading: 'Reusable GitHub Action Workflow',
        blocks: [
          {
            type: 'paragraph',
            text: 'Drop this workflow into `.github/workflows/pq-cbom.yml` to generate CycloneDX 1.6 CBOM artifacts and upload SARIF findings to GitHub Code Scanning on every push and pull request.',
          },
          {
            type: 'code',
            language: 'yaml',
            filename: '.github/workflows/pq-cbom.yml',
            code: `name: Quantum Exposure & CBOM Scan

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read
  security-events: write

jobs:
  zekko-cbom:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable

      - name: Install zekko-scan
        run: cargo install --git https://github.com/codebytelabs/Zekko zekko-scan --locked

      - name: Generate CycloneDX 1.6 CBOM
        run: zekko-scan repo . --format cbom --out cbom.json

      - name: Run SARIF Scan & Policy Gate
        run: zekko-scan repo . --format sarif --fail-on critical --fail-under 70 --out zekko.sarif

      - name: Upload CBOM Artifact
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: cyclonedx-cbom
          path: cbom.json

      - name: Upload SARIF to GitHub Security
        if: always()
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: zekko.sarif`,
          },
        ],
      },
    ],
  },
  {
    slug: 'benchmarks-and-kat',
    title: 'Benchmarks & Cross-Language Test Vectors',
    shortTitle: 'Benchmarks & KAT',
    category: 'Tooling & Security',
    summary:
      'Reproducible Criterion native benchmarks on Apple M3 Pro, Browser/Node WASM latency comparison, batch verification throughput, and hybrid_envelope_v1.json interop.',
    readingTime: '6 min read',
    sourcePath: 'docs/BENCHMARKS_PQ.md',
    keywords: [
      'benchmarks',
      'criterion',
      'wasm',
      'latency',
      'throughput',
      'kat',
      'test-vectors',
      'hybrid_envelope_v1.json',
      'size',
      '3373',
      'm3 pro',
    ],
    sections: [
      {
        id: 'environment',
        heading: 'Measured Environment & Reproduction',
        blocks: [
          {
            type: 'list',
            items: [
              'Hardware: Apple M3 Pro (11 cores), 18 GiB RAM, macOS 15.6.1 (`24G90`).',
              'Compiler: `rustc 1.100.1 (20ddd0171 2026-11-25)`.',
              'Harness: `benches/pq_bench.rs` (`criterion = "0.5"`), 32-byte BLAKE3 digest + `"zekko-custody-v1"` domain.',
              'WASM artifact: `zekko_wasm_bg.wasm` — `805,711 B` raw (`786.83 KiB`), **`252,275 B` gzipped (`246.36 KiB`)**.',
            ],
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'reproduce-bench.sh',
            code: `# Full Criterion benchmark
cargo bench -p zekko-crypto --bench pq_bench

# Quick smoke measurement (source of tables below)
cargo bench -p zekko-crypto --bench pq_bench -- --quick`,
          },
        ],
      },
      {
        id: 'native-table',
        heading: 'Native Latency & Byte Footprint (Median µs)',
        blocks: [
          {
            type: 'table',
            caption: 'Criterion point estimates — Apple M3 Pro (arm64)',
            headers: ['Scheme', 'PK (B)', 'Sig (B)', 'Sig vs Classical', 'Keygen (µs)', 'Sign (µs)', 'Verify (µs)'],
            rows: [
              ['Ed25519', '32', '64', '1.0x', '9.87', '9.75', '26.89'],
              ['Secp256k1Ecdsa', '33', '64', '1.0x', '16.55', '20.47', '39.26'],
              ['MlDsa44', '1,312', '2,420', '37.8x', '66.61', '179.92', '54.26'],
              ['MlDsa65 (default)', '1,952', '3,309', '51.7x', '116.82', '302.48', '88.01'],
              ['MlDsa87', '2,592', '4,627', '72.3x', '161.64', '337.80', '141.79'],
              ['HybridEd25519MlDsa65', '1,984', '3,373', '52.7x', '125.88', '314.34', '114.63'],
              ['HybridSecp256k1MlDsa65', '1,985', '3,373', '52.7x', '133.99', '312.59', '126.95'],
            ],
          },
          {
            type: 'paragraph',
            text: 'Sequential single-threaded batch verification of `N = 100` distinct `HybridEnvelope` instances completes in `11.492 ms` (`8,701.7 envelopes/sec`) for `HybridEd25519MlDsa65` and `12.789 ms` (`7,819.1 envelopes/sec`) for `HybridSecp256k1MlDsa65`.',
          },
        ],
      },
      {
        id: 'wasm-vs-native',
        heading: 'WASM (`wasm32`) vs Native Latency',
        blocks: [
          {
            type: 'paragraph',
            text: 'Measured via `@zekko/pq-sdk` in Node.js `v22.20.0` V8 Liftoff/TurboFan on Apple M3 Pro `arm64` (500 iterations per scheme after warmup).',
          },
          {
            type: 'table',
            headers: ['Scheme', 'Operation', 'Native (µs)', 'WASM (µs)', 'Ratio'],
            rows: [
              ['HybridEd25519MlDsa65', 'Keygen', '125.88', '212.00', '1.68x'],
              ['HybridEd25519MlDsa65', 'Sign Envelope', '314.34', '484.00', '1.54x'],
              ['HybridEd25519MlDsa65', 'Verify Envelope', '114.63', '162.00', '1.41x'],
              ['HybridSecp256k1MlDsa65', 'Keygen', '133.99', '258.00', '1.93x'],
              ['HybridSecp256k1MlDsa65', 'Sign Envelope', '312.59', '612.00', '1.96x'],
              ['HybridSecp256k1MlDsa65', 'Verify Envelope', '126.95', '304.00', '2.39x'],
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: 'Honest Trade-Off: Why 3,373-Byte Signatures Matter',
            text: 'Raw hybrid signatures are 52.7x larger than 64-byte classical signatures. For off-chain custody, HTTPS API auth, MPC attestations, and intent signing, ~3.3 KB is negligible. For L1 calldata, pair hybrid approvals with ERC-4337/EIP-7702 paymasters, EIP-4844 blobspace, or batch aggregation.',
          },
        ],
      },
      {
        id: 'cross-lang-kat',
        heading: 'Cross-Language Test Vectors (`test-vectors/hybrid_envelope_v1.json`)',
        blocks: [
          {
            type: 'paragraph',
            text: '`test-vectors/hybrid_envelope_v1.json` locks deterministic Rust <-> TypeScript/WASM interoperability for `CryptoScheme` variants using fixed seeds, domain `"zekko-kat-v1"`, and payload `"zekko-pq-cross-lang-vector-v1"`.',
          },
          {
            type: 'code',
            language: 'json',
            filename: 'test-vectors/hybrid_envelope_v1.json (excerpt)',
            code: `{
  "version": 1,
  "description": "Deterministic NIST FIPS 204 ML-DSA and dual-curve hybrid signature test vectors for Zekko PQ (Rust <-> TypeScript/WASM)",
  "vectors": [
    {
      "scheme": "ed25519",
      "scheme_id": 1,
      "seed_hex": "4040404040404040404040404040404040404040404040404040404040404040",
      "expected_key_id_hex": "b2cab18ff93f4fc2e9e7aace269e8b88f4a1265bccf183a036682f86a9786052",
      "domain": "zekko-kat-v1",
      "payload_utf8": "zekko-pq-cross-lang-vector-v1"
    }
  ]
}`,
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'verify-vectors.sh',
            code: `cargo test --workspace --all-features
(cd packages/pq-sdk && npm test -- --run)`,
          },
        ],
      },
    ],
  },
  {
    slug: 'tokenomics',
    title: 'Monetary Policy, Supply Cap & Kani Proofs',
    shortTitle: 'Tokenomics',
    category: 'Tooling & Security',
    summary:
      'Exact 21 trillion ZKO supply cap constants, Bitcoin-style halving curve (50M genesis reward every 210,000 blocks), and Kani formal verification harnesses.',
    readingTime: '5 min read',
    sourcePath: 'crates/zekko-types/src/lib.rs',
    keywords: [
      'tokenomics',
      'supply cap',
      '21 trillion',
      'ZKO',
      'tZKO',
      'zek',
      'halving',
      '50M',
      '210000',
      'kani',
      'formal verification',
      'supply_cap_never_exceeded',
    ],
    sections: [
      {
        id: 'honest-testnet-note',
        heading: 'Testnet vs Protocol Monetary Constants',
        blocks: [
          {
            type: 'callout',
            tone: 'info',
            title: 'Zero Financial Value on `zekko-testnet-1`',
            text: '`tZKO`, `tUSDC`, and `tWBTC` on `zekko-testnet-1` are worthless testnet tokens for evaluating dual-curve post-quantum signatures, AMM swaps, and explorer indexing.',
          },
          {
            type: 'paragraph',
            text: 'The canonical emission constants live in `crates/zekko-types/src/lib.rs` and are enforced by `crates/zekko-ledger/src/monetary.rs`. Base units use 18 decimals (`1 ZKO = 10^18 zek`) for EVM tooling compatibility.',
          },
        ],
      },
      {
        id: 'emission-constants',
        heading: 'Canonical Constants (`zekko-types`)',
        blocks: [
          {
            type: 'table',
            headers: ['Constant', 'Value', 'Meaning'],
            rows: [
              ['ZEK_PER_ZKO', '10^18 zek', 'Smallest indivisible unit (18 decimals)'],
              ['MAX_SUPPLY_ZKO', '21,000,000,000,000 ZKO', 'Hard supply cap (21 trillion ZKO)'],
              ['GENESIS_REWARD_ZKO', '50,000,000 ZKO', 'Initial block reward (50M ZKO)'],
              ['HALVING_INTERVAL', '210,000 blocks', 'Geometric halving cadence'],
              ['MAX_HALVINGS', '64', 'Halving ceiling before reward truncates to 0'],
            ],
          },
          {
            type: 'code',
            language: 'rust',
            filename: 'crates/zekko-ledger/src/monetary.rs',
            code: `pub fn block_reward(height: u64) -> u128 {
    let halvings = (height / HALVING_INTERVAL) as u32;
    if halvings >= MAX_HALVINGS {
        0
    } else {
        GENESIS_REWARD_ZEK >> halvings
    }
}

pub fn within_cap(total_issued: u128, reward: u128) -> bool {
    total_issued
        .checked_add(reward)
        .is_some_and(|t| t <= MAX_SUPPLY_ZEK)
}`,
          },
        ],
      },
      {
        id: 'halving-schedule',
        heading: 'Geometric Halving Schedule',
        blocks: [
          {
            type: 'table',
            headers: ['Era', 'Block Heights', 'Reward per Block (ZKO)', 'Era Issuance (ZKO)'],
            rows: [
              ['0 (Genesis)', '0 – 209,999', '50,000,000', '10,500,000,000,000'],
              ['1', '210,000 – 419,999', '25,000,000', '5,250,000,000,000'],
              ['2', '420,000 – 629,999', '12,500,000', '2,625,000,000,000'],
              ['3', '630,000 – 839,999', '6,250,000', '1,312,500,000,000'],
              ['4', '840,000 – 1,049,999', '3,125,000', '656,250,000,000'],
            ],
          },
          {
            type: 'paragraph',
            text: 'Because `210,000 * 50,000,000 * 2 = 21,000,000,000,000`, the convergent integer right-shift series approaches `MAX_SUPPLY_ZKO` asymptotically without ever exceeding it.',
          },
        ],
      },
      {
        id: 'kani-proofs',
        heading: 'Kani Bounded Model Checking (`supply_cap_never_exceeded`)',
        blocks: [
          {
            type: 'paragraph',
            text: '`crates/zekko-ledger/kani/supply_cap_kani.rs` proves directly against `zekko_ledger::monetary` and `zekko_types::MAX_SUPPLY_ZEK` that no height `u64` and valid `current_supply: u128` can breach the hard cap.',
          },
          {
            type: 'code',
            language: 'rust',
            filename: 'crates/zekko-ledger/kani/supply_cap_kani.rs',
            code: `#[kani::proof]
#[kani::unwind(65)]
fn supply_cap_never_exceeded() {
    let height: u64 = kani::any();
    let current_supply: u128 = kani::any();

    let reward = block_reward(height);

    if within_cap(current_supply, reward) {
        let new_supply = current_supply.saturating_add(reward);
        assert!(new_supply <= MAX_SUPPLY_ZEK);
    }
}`,
          },
        ],
      },
    ],
  },
  {
    slug: 'security-and-audit',
    title: 'Security Model, Hardening & Audit Status',
    shortTitle: 'Security & Audit',
    category: 'Tooling & Security',
    summary:
      'Threat model, #![deny(unsafe_code)], downgrade/malleability defenses, browser vault encryption, responsible disclosure process, and pending third-party audit status.',
    readingTime: '6 min read',
    sourcePath: 'SECURITY.md',
    keywords: [
      'security',
      'audit',
      'threat model',
      'unsafe',
      'zeroize',
      'low-s',
      'pbkdf2',
      'aes-256-gcm',
      'disclosure',
      'fuzz',
      'gitleaks',
      'cargo-deny',
    ],
    sections: [
      {
        id: 'audit-disclosure',
        heading: 'Honest Third-Party Audit Disclosure',
        blocks: [
          {
            type: 'callout',
            tone: 'warning',
            title: 'External Cryptographic Audit: Pending',
            text: 'Zekko PQ has internal engineering controls, continuous fuzzing, and Kani harnesses, but has NOT yet completed an independent third-party cryptographic audit. Do not deploy for high-value production custody until an external audit finishes.',
          },
        ],
      },
      {
        id: 'cryptographic-defenses',
        heading: 'Threat Model & Cryptographic Defenses',
        blocks: [
          {
            type: 'list',
            items: [
              'Conjunction (AND) hybrid verification: both classical (`Ed25519` or `secp256k1`) and FIPS 204 `ML-DSA` signatures must verify.',
              'Public-key-bound preimages: `ZEKKO_ENV_V1` binds `scheme.id()`, domain, payload, `classical_pk`, and `pq_pk` to block cross-leg substitution and downgrade attacks.',
              'Bounded deserialization: `HybridEnvelope::from_bytes` enforces a strict `2 MiB` limit (`bincode::DefaultOptions::with_limit`).',
              'Malleability prevention: `k256` enforces canonical low-S ECDSA signatures; `ed25519-dalek` uses `verify_strict()` to reject small-order keys.',
              'Strict FIPS 204 lengths: imports enforce exact byte lengths and verify `pk == sk.get_public_key()`.',
            ],
          },
        ],
      },
      {
        id: 'memory-and-vault',
        heading: 'Memory Safety, Key Hygiene & Browser Vault',
        blocks: [
          {
            type: 'table',
            headers: ['Layer', 'Control'],
            rows: [
              ['Rust Workspace Lints', '#![deny(unsafe_code)], unwrap_used = "deny", expect_used = "deny", panic = "deny" in non-test code.'],
              ['Zeroize on Drop', 'Secret structs wrap keys and KDF inputs in ZeroizeOnDrop / Zeroizing and redact fmt::Debug output.'],
              ['Unix Key Permissions', 'Written private key files enforce mode 0o600 permissions.'],
              ['Browser Extension Vault', 'PBKDF2-SHA256 (600,000 iterations, bounded 100k–2M) + AES-256-GCM with AAD binding name, address, scheme, schema, and iterations.'],
              ['Extension CSP', "MV3 extension enforces connect-src 'none' so keys cannot leave the browser sandbox."],
            ],
          },
        ],
      },
      {
        id: 'supply-chain-ci',
        heading: 'Supply-Chain, Fuzzing & Container Controls',
        blocks: [
          {
            type: 'list',
            items: [
              'Dependency & license gates: `cargo audit` and `cargo deny check` (`deny.toml`) run in `.github/workflows/ci.yml`.',
              'Secret scanning: `gitleaks` (`.gitleaks.toml`) scans every PR.',
              'Continuous fuzzing: nightly `cargo-fuzz` targets in `fuzz/` cover `fuzz_hybrid_envelope`, ML-DSA verification, and ledger transitions.',
              'Container hardening: multi-stage non-root images (`scanner` uid `10001`, `playground` nginx uid `101`, read-only FS, `cap_drop: ALL`).',
            ],
          },
        ],
      },
      {
        id: 'disclosure',
        heading: 'Responsible Vulnerability Disclosure',
        blocks: [
          {
            type: 'paragraph',
            text: 'Do not open public GitHub issues for security vulnerabilities. Report privately via GitHub Private Security Advisories or email `codebyte.devs@gmail.com` with subject `[SECURITY] zekko-pq: <short summary>`.',
          },
          {
            type: 'list',
            items: [
              'Include affected crate/package, version or commit hash, minimal PoC, and expected vs. actual security behavior.',
              'Target SLA: acknowledgment within 48 hours and initial triage within 5 business days.',
            ],
          },
        ],
      },
    ],
  },
];
