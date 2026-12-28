// SPDX-License-Identifier: MIT OR Apache-2.0
import type {
  ContributionTrack,
  GrantProgram,
  RepoLinkItem,
  VerificationCommandGroup,
  WorkspaceEntry,
} from './types';

export const GITHUB_REPO_URL = 'https://github.com/codebytelabs/Zekko';

export const REPO_DOC_LINKS: readonly RepoLinkItem[] = [
  {
    label: 'Repository',
    description: 'Browse full Rust workspace, TypeScript packages, tests, and CI workflows.',
    href: GITHUB_REPO_URL,
    pathLabel: 'codebytelabs/Zekko',
  },
  {
    label: 'CONTRIBUTING.md',
    description: 'Ground rules, Conventional Commits, and pre-commit checklist.',
    href: `${GITHUB_REPO_URL}/blob/main/CONTRIBUTING.md`,
    pathLabel: 'CONTRIBUTING.md',
  },
  {
    label: 'SECURITY.md',
    description: 'Threat model, memory-safety rules, and private disclosure SLA.',
    href: `${GITHUB_REPO_URL}/blob/main/SECURITY.md`,
    pathLabel: 'SECURITY.md',
  },
  {
    label: 'STATUS.md',
    description: 'Live implementation matrix, CI gates, and honest audit boundaries.',
    href: `${GITHUB_REPO_URL}/blob/main/STATUS.md`,
    pathLabel: 'STATUS.md',
  },
  {
    label: 'CHANGELOG.md',
    description: 'Release history, breaking changes, and security remediation notes.',
    href: `${GITHUB_REPO_URL}/blob/main/CHANGELOG.md`,
    pathLabel: 'CHANGELOG.md',
  },
];

export const WORKSPACE_MATRIX: readonly WorkspaceEntry[] = [
  {
    name: 'zekko-types',
    path: 'crates/zekko-types',
    group: 'rust',
    groupLabel: 'Rust Crate',
    status: 'Implemented',
    summary: 'Shared deterministic primitives, CryptoScheme, HybridEnvelope (ZEKKO_ENV_V1), and monetary constants.',
    keyDetail: '#![deny(unsafe_code)], wasm32-ready, 2 MiB decode cap',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/crates/zekko-types`,
  },
  {
    name: 'zekko-crypto',
    path: 'crates/zekko-crypto',
    group: 'rust',
    groupLabel: 'Rust Crate',
    status: 'Implemented',
    summary: 'Pure-Rust NIST FIPS 204 ML-DSA-44/65/87, Ed25519, secp256k1 ECDSA, AgileKeypair, HybridSigner, AuditedSigner.',
    keyDetail: 'fips204 0.5.2, zero C-FFI, Criterion bench',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/crates/zekko-crypto`,
  },
  {
    name: 'zekko-wasm',
    path: 'crates/zekko-wasm',
    group: 'rust',
    groupLabel: 'Rust Crate',
    status: 'Implemented',
    summary: 'wasm-bindgen bridge exporting keygen, derivation, signing, verification, and benchmarking to JS/TS.',
    keyDetail: '246.36 KiB gzipped .wasm binary',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/crates/zekko-wasm`,
  },
  {
    name: 'zekko-scan',
    path: 'crates/zekko-scan',
    group: 'rust',
    groupLabel: 'Rust Crate',
    status: 'Release v0.1.2-scanner',
    summary: 'Offline CLI scanning repositories and key exports for recognized crypto patterns; emits CycloneDX 1.6 CBOM + SARIF 2.1.0.',
    keyDetail: 'Prebuilt binaries (no Rust) + Rust 1.85+ Git tag v0.1.2-scanner',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/crates/zekko-scan`,
  },
  {
    name: 'zekko-ledger',
    path: 'crates/zekko-ledger',
    group: 'rust',
    groupLabel: 'Rust Crate',
    status: 'Implemented',
    summary: 'Hardened UTXO ledger, 256-bit sparse Merkle tree, monetary curve, and Kani supply-cap verification proofs.',
    keyDetail: 'supply_cap_never_exceeded Kani harness',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/crates/zekko-ledger`,
  },
  {
    name: 'zekko-testnet-node',
    path: 'crates/zekko-testnet-node',
    group: 'rust',
    groupLabel: 'Rust Crate',
    status: 'Active',
    summary: 'Axum server exposing REST, JSON-RPC 2.0, WebSocket /ws, Prometheus /metrics, faucet, and constant-product AMM.',
    keyDetail: '256 KiB body cap, spawn_blocking verify',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/crates/zekko-testnet-node`,
  },
  {
    name: '@zekko/pq-sdk',
    path: 'packages/pq-sdk',
    group: 'package',
    groupLabel: 'TS Package',
    status: 'Source preview',
    summary: 'TypeScript/ESM wrapper over zekko-wasm supporting browser and Node.js runtimes with vitest interop tests.',
    keyDetail: 'Not yet on npm · build from source',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/packages/pq-sdk`,
  },
  {
    name: '@zekko/provider',
    path: 'packages/zekko-provider',
    group: 'package',
    groupLabel: 'TS Package',
    status: 'Internal preview',
    summary: 'window.zekko wallet connector, typed RPC/WS client, Zekko Wallet (this browser) with local AES-256-GCM encryption, and React hooks.',
    keyDetail: 'Not yet on npm · uses file:../pq-sdk',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/packages/zekko-provider`,
  },
  {
    name: '@zekko/snap',
    path: 'packages/zekko-snap',
    group: 'package',
    groupLabel: 'TS Package',
    status: 'Developer Preview',
    summary: 'MetaMask Snap running pure-Rust FIPS 204 ML-DSA-65 WASM inside MetaMask Flask SES sandbox with zero network-access permission.',
    keyDetail: 'Flask only · snaps.metamask.io listing pending audit',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/packages/zekko-snap`,
  },
  {
    name: '@zekko/design-tokens',
    path: 'packages/design-tokens',
    group: 'package',
    groupLabel: 'TS Package',
    status: 'Active',
    summary: 'Shared CSS custom properties, dark/light surfaces, typography tokens, and Tailwind preset.',
    keyDetail: 'Zero hardcoded brand hex drift',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/packages/design-tokens`,
  },
  {
    name: 'wallet-extension',
    path: 'apps/wallet-extension',
    group: 'app',
    groupLabel: 'Application',
    status: 'Implemented',
    summary: 'Chrome MV3 local-signing extension using @zekko/pq-sdk with PBKDF2-SHA256 + AES-256-GCM vault.',
    keyDetail: "connect-src 'none' CSP, jest tests",
    githubUrl: `${GITHUB_REPO_URL}/tree/main/apps/wallet-extension`,
  },
  {
    name: 'pq-playground',
    path: 'apps/pq-playground',
    group: 'app',
    groupLabel: 'Application',
    status: 'Implemented',
    summary: 'Zero-backend standalone browser demo for keygen, dual-curve sign/verify, and live WASM benchmarks.',
    keyDetail: 'CSP-hardened static bundle',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/apps/pq-playground`,
  },
  {
    name: 'web',
    path: 'apps/web',
    group: 'app',
    groupLabel: 'Application',
    status: 'Active',
    summary: 'Next.js 15 platform powering Explorer, Faucet, Wallet, Swap DEX, Playground, Docs, Contribute, and Status.',
    keyDetail: 'App Router, @zekko/provider, Tailwind',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/apps/web`,
  },
  {
    name: 'fuzz',
    path: 'fuzz',
    group: 'infra',
    groupLabel: 'Infra & QA',
    status: 'Implemented',
    summary: 'Nightly cargo-fuzz libFuzzer harnesses targeting HybridEnvelope parsing, ML-DSA verify, and ledger invariants.',
    keyDetail: 'fuzz_hybrid_envelope CI smoke',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/fuzz`,
  },
  {
    name: 'Docker & CI',
    path: '.github/workflows',
    group: 'infra',
    groupLabel: 'Infra & QA',
    status: 'Implemented',
    summary: 'Hardened multi-stage Dockerfiles (non-root, read-only FS, cap_drop: ALL) and GitHub Actions verification gates.',
    keyDetail: 'cargo audit, cargo deny, gitleaks',
    githubUrl: `${GITHUB_REPO_URL}/tree/main/.github/workflows`,
  },
];

export const VERIFICATION_COMMANDS: readonly VerificationCommandGroup[] = [
  {
    id: 'rust-gates',
    title: 'Rust Formatting, Clippy, Tests & Benchmarks',
    description: 'Exact workspace gates enforced by CI before any Rust PR merges.',
    language: 'bash',
    filename: 'rust-verify.sh',
    code: `cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-features
cargo bench -p zekko-crypto --bench pq_bench -- --test
RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps`,
  },
  {
    id: 'wasm-gate',
    title: 'WebAssembly Target Check',
    description: 'Ensures the default signing path stays 100% pure Rust with zero C-FFI.',
    language: 'bash',
    filename: 'wasm-verify.sh',
    code: `cargo check -p zekko-types -p zekko-crypto -p zekko-wasm \\
  --target wasm32-unknown-unknown --no-default-features --features "ml-dsa,secp256k1,wasm"`,
  },
  {
    id: 'ts-gates',
    title: 'TypeScript SDK (`vitest`), Extension (`jest`) & Web App',
    description: 'Builds WASM bindings and verifies TypeScript packages, wallet extension, and Next.js portal.',
    language: 'bash',
    filename: 'ts-verify.sh',
    code: `(cd packages/pq-sdk && npm ci && npm run build:wasm && npm run build && npm test -- --run)
(cd packages/zekko-snap && npm ci && npm run build && npm run typecheck && npm test)
(cd apps/wallet-extension && npm ci && npm test && npm run build && npm run verify)
(cd apps/pq-playground && npm ci && npm run build)
(cd apps/web && npm run typecheck)`,
  },
  {
    id: 'quality-gates',
    title: 'SPDX Headers, CBOM Smoke & UI Anti-Slop Gate',
    description: 'Run repository hygiene checks before opening a pull request.',
    language: 'bash',
    filename: 'hygiene-verify.sh',
    code: `./scripts/check_spdx_headers.sh
cargo run -p zekko-scan -- repo crates/zekko-crypto --format cbom > /dev/null
node /path/to/unslop-anything/scripts/detect.js apps/web/src --platform web --json`,
  },
];

export const CONTRIBUTION_TRACKS: readonly ContributionTrack[] = [
  {
    id: 'hsm-pkcs11',
    number: '01',
    title: 'HSM / PKCS#11 Signer Adapters',
    difficulty: 'Advanced · Rust',
    crates: ['zekko-crypto', 'zekko-types'],
    summary:
      'Implement external custody backends conforming to the HybridSigner trait so hardware modules and KMS enclaves can co-sign ZEKKO_ENV_V1 envelopes without exposing secret scalars.',
    deliverables: [
      'Trait implementation gated behind an optional Cargo feature (keep default build pure Rust).',
      'Mocked integration tests verifying AuditedSigner BLAKE3 hash-chain recording.',
      'Strict zeroize and debug-redaction tests for session tokens and PIN buffers.',
    ],
    issueSearchUrl: `${GITHUB_REPO_URL}/issues?q=is%3Aissue+is%3Aopen+label%3Ahsm`,
  },
  {
    id: 'scan-rules',
    number: '02',
    title: 'Additional Language Rules in `zekko-scan`',
    difficulty: 'Good First Issue · Rust',
    crates: ['zekko-scan'],
    summary:
      'Expand offline quantum-exposure detection across Go, Python, Java, and smart-contract repositories so CycloneDX 1.6 CBOM and SARIF 2.1.0 outputs catch more legacy primitives.',
    deliverables: [
      'Deterministic rule IDs (e.g., ZK-GO-001) mapped to CycloneDX primitives and NIST status.',
      'Fixture tests covering both vulnerable and false-positive edge cases.',
      'Zero network calls or external runtime dependencies.',
    ],
    issueSearchUrl: `${GITHUB_REPO_URL}/issues?q=is%3Aissue+is%3Aopen+label%3Azekko-scan`,
  },
  {
    id: 'eip712-erc4337',
    number: '03',
    title: 'EIP-712 / ERC-4337 Hybrid Verifier Examples',
    difficulty: 'Intermediate · TypeScript / Solidity',
    crates: ['@zekko/pq-sdk', '@zekko/provider'],
    summary:
      'Build reference examples demonstrating how Ethereum wallets and Account Abstraction bundlers attach HybridSecp256k1MlDsa65 signatures to typed-data intents and off-chain co-signers.',
    deliverables: [
      'End-to-end TypeScript example signing EIP-712 typed data inside HybridEnvelope.',
      'Batch verification benchmark showing sub-15 ms off-chain verification for 100 approvals.',
      'Honest calldata and L2 blobspace cost breakdown.',
    ],
    issueSearchUrl: `${GITHUB_REPO_URL}/issues?q=is%3Aissue+is%3Aopen+label%3Aethereum`,
  },
  {
    id: 'fuzz-formal',
    number: '04',
    title: 'Fuzzing & Formal Verification Harnesses',
    difficulty: 'Intermediate · Rust / Kani',
    crates: ['fuzz', 'zekko-ledger', 'zekko-crypto'],
    summary:
      'Expand libFuzzer corpora and Kani bounded model checking proofs across envelope decoding, key derivation, and AMM/ledger conservation invariants.',
    deliverables: [
      'New cargo-fuzz targets covering JSON-RPC parameter parsing or CBOM report generation.',
      'Updated Kani proofs aligning standalone monetary harnesses with zekko-types constants.',
      'Reproducible crash-regression unit tests committed alongside fixes.',
    ],
    issueSearchUrl: `${GITHUB_REPO_URL}/issues?q=is%3Aissue+is%3Aopen+label%3Asecurity`,
  },
];

export const FOSS_GRANT_PROGRAMS: readonly GrantProgram[] = [
  {
    name: 'NLnet Foundation (NGI0 Core)',
    focus: 'Pure-Rust zero-C-FFI ML-DSA hybrid signing, browser WASM SDK, and CycloneDX 1.6 CBOM tooling.',
    targetAsk: 'EUR 50,000',
    scope: 'Proposed scope: ACVP KAT alignment, source/package distribution, and multi-language scanner rules.',
  },
  {
    name: 'Sovereign Tech Fund (STF)',
    focus: 'Hardening post-quantum hybrid cryptography and offline CBOM tooling as open-source infrastructure.',
    targetAsk: 'EUR 75,000 - 120,000',
    scope: 'Proposed scope: independent third-party audit, HSM/PKCS#11 trait design, and sustained fuzzing.',
  },
  {
    name: 'Ethereum Foundation (ESP / PQ Wishlist)',
    focus: 'secp256k1 + ML-DSA-65 hybrid tooling for wallets, ERC-4337 bundlers, and EIP-8051 interop.',
    targetAsk: 'USD 60,000',
    scope: 'Proposed scope: EIP-712 adapter, off-chain UserOperation batch co-signer, and cross-language test vectors.',
  },
];
