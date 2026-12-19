# Zekko PQ (`zekko-pq`) — V0.2 Validation-Driven Improvement Plan & Specs

> **Date:** 2026-12-19 · **Driven By:** [`docs/reports/ZEKKO_PRODUCT_REVIEW_2026_12.md`](../reports/ZEKKO_PRODUCT_REVIEW_2026_12.md)  
> **Execution Mode:** `unlazy` Orchestrated Parallel Burst Dev Agents on **`Gemini Hydrogen (High)`**  
> **Non-Negotiable Rules:** `#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"` in non-test Rust; `RUSTDOCFLAGS="-D warnings"`; SPDX headers (`// SPDX-License-Identifier: MIT OR Apache-2.0`) on every new/modified `.rs`/`.ts`/`.tsx`; zero new CVEs; zero `unslop-anything` findings; disjoint file ownership across all 3 leaves.

---

## Shared Interface Contract (Disjoint Ownership Matrix)

| Leaf / Burst Dev Agent | Model | Exclusive File Ownership | Integration Surface |
|---|---|---|---|
| **Leaf 1: Crypto Enterprise Signer & KAT Interop** | `Gemini Hydrogen (High)` | `crates/zekko-crypto/src/signer.rs`, `crates/zekko-crypto/src/lib.rs`, `crates/zekko-crypto/tests/fips204_kat_and_vectors.rs`, `test-vectors/hybrid_envelope_v1.json`, `packages/pq-sdk/tests/vectors.test.ts` | Exports `signer::{HybridSigner, InMemoryHybridSigner, AuditedSigner, AuditLogEntry, AuditOutcome}` from `zekko_crypto`; generates & verifies `test-vectors/hybrid_envelope_v1.json` in both Rust and `@zekko/pq-sdk` Vitest. |
| **Leaf 2: Scanner SARIF 2.1.0, CI Gates & Multi-Chain** | `Gemini Hydrogen (High)` | `crates/zekko-scan/src/**`, `crates/zekko-scan/tests/sarif_and_gates.rs`, `.github/actions/zekko-scan/action.yml` | Adds `--format sarif`, `--fail-under <0..=100>`, `--fail-on <critical\|high\|medium\|low>` (exit code `2` on policy violation), Solana Base58 Ed25519 + Cosmos Bech32 detection, and reusable GitHub Action. |
| **Leaf 3: UI/UX Unslop, Accessibility & Playground V0.2** | `Gemini Hydrogen (High)` | `apps/wallet-extension/**`, `apps/pq-playground/**` | Resolves all 8 `unslop-anything` findings (`0` hits), fixes stale WASM size badge, upgrades playground signer (6 PQ/hybrid schemes, cross-leg key-swap attack, Copy + Verify custom JSON), benchmark progress + visual bars, Solana/Cosmos exposure + JSON export, full ARIA & `:focus-visible`. |

---

## Leaf 1 Spec — Crypto Enterprise Signer Trait, Tamper-Evident Audit Log & Cross-Language KAT Vectors

### Objectives
Close top enterprise objection #1 (`missing_hsm_signer_and_audit_log_trait`, 45.9% simulated rejections) and #3 (`missing_nist_acvp_kat_vectors`, 15.1%).

### Requirements
1. **`crates/zekko-crypto/src/signer.rs`** (exported via `pub mod signer;` in `crates/zekko-crypto/src/lib.rs`, gated behind `#[cfg(all(feature = "ml-dsa", feature = "secp256k1"))]`, zero `unsafe`, zero `unwrap`/`expect`/`panic` in non-test code, full rustdoc):
   - `pub trait HybridSigner: Send + Sync`:
     - `fn scheme(&self) -> CryptoScheme;`
     - `fn key_id(&self) -> [u8; 32];`
     - `fn public_key_bytes(&self) -> HybridPublicKeyBytes;`
     - `fn sign_envelope(&self, domain: &str, payload: &[u8]) -> Result<HybridEnvelope, CryptoError>;`
   - `pub struct InMemoryHybridSigner` wrapping `AgileKeypair`:
     - `pub fn generate(scheme: CryptoScheme) -> Result<Self, CryptoError>`
     - `pub fn from_master_seed(scheme: CryptoScheme, seed: &[u8; 32]) -> Result<Self, CryptoError>`
     - `pub fn from_keypair(keypair: AgileKeypair) -> Self`
     - Redacted `Debug` implementation (never prints secrets).
   - `pub struct AuditLogEntry` (`Serialize, Deserialize, Clone, Debug, PartialEq, Eq`):
     - `pub seq: u64`
     - `pub prev_hash: [u8; 32]` (all zeros for seq 0)
     - `pub entry_hash: [u8; 32]` (BLAKE3 over `"ZEKKO_AUDIT_V1" || seq_le || prev_hash || scheme_id || key_id || domain_len_le || domain || payload_hash || outcome_byte`)
     - `pub scheme_id: u8`
     - `pub key_id: [u8; 32]`
     - `pub domain: String`
     - `pub payload_hash: [u8; 32]` (BLAKE3 of payload, never raw secret)
     - `pub outcome: AuditOutcome` (`Signed` | `Rejected`)
   - `pub struct AuditedSigner<S: HybridSigner>`:
     - Wraps any `S: HybridSigner` behind a `std::sync::Mutex<Vec<AuditLogEntry>>` (handles poisoned mutex cleanly with `CryptoError::Internal` / `CryptoError::InvalidInput`, no `.unwrap()`!).
     - Records every `sign_envelope()` attempt (both `Ok` -> `AuditOutcome::Signed` and `Err` -> `AuditOutcome::Rejected`) into the hash chain.
     - `pub fn audit_log(&self) -> Result<Vec<AuditLogEntry>, CryptoError>`
     - `pub fn verify_audit_chain(entries: &[AuditLogEntry]) -> bool` — recomputes every `entry_hash` and `prev_hash` linkage and returns `false` on any tampered field, reordered entry, or broken seq.
   - Unit tests in `signer.rs`: round-trip signing + verification for `HybridSecp256k1MlDsa65` and `HybridEd25519MlDsa65`, multi-entry hash chain verification, tampered entry detection (`domain`, `seq`, `payload_hash`, `prev_hash`), rejected-domain audit logging, redacted `Debug`.
2. **Deterministic FIPS 204 KAT & Cross-Language Vectors:**
   - Generate and commit **`test-vectors/hybrid_envelope_v1.json`** containing deterministic test vectors (using fixed 32-byte seeds, domain `"zekko-kat-v1"`, known UTF-8 payload `"zekko-pq-cross-lang-vector-v1"`) for:
     - `ed25519`, `secp256k1-ecdsa`, `mldsa-44`, `mldsa-65`, `mldsa-87`, `hybrid-ed25519-mldsa65`, `hybrid-secp256k1-mldsa65`, `hybrid-ed25519-mldsa87`, `hybrid-secp256k1-mldsa87`
     - Each vector records: `scheme`, `seed_hex`, `expected_key_id_hex`, `expected_classical_pk_len`, `expected_pq_pk_len`, `expected_classical_sig_len`, `expected_pq_sig_len`, `domain`, `payload_utf8`, `envelope` (exact serialized `HybridEnvelope` JSON).
   - **`crates/zekko-crypto/tests/fips204_kat_and_vectors.rs`**:
     - Verifies deterministic FIPS 204 ML-DSA-44/65/87 keygen + sign + verify KAT invariants (exact NIST FIPS 204 Table 2 byte lengths, deterministic seed reproducibility, wrong-context rejection, tampered-byte rejection).
     - Loads `../../test-vectors/hybrid_envelope_v1.json` and verifies every single vector's `key_id`, `pk`/`sig` lengths, `verify_envelope()`, and asserts that flipping 1 bit in classical sig, PQ sig, or swapping `pq_pk` causes `verify_envelope()` to FAIL!
   - **`packages/pq-sdk/tests/vectors.test.ts`**:
     - Loads `../../test-vectors/hybrid_envelope_v1.json` in Vitest and verifies EVERY vector using `@zekko/pq-sdk`'s `verifyEnvelope()` AND checks `deriveKeypairFromSeed()` produces the exact same `keyIdHex`, `classicalPkHex`, and `pqPkHex` as Rust!

### Leaf 1 Acceptance Gates
- `cargo test -p zekko-crypto --all-features` passes including `signer` tests and `fips204_kat_and_vectors`.
- `cargo clippy -p zekko-crypto --all-targets --all-features -- -D warnings` passes with 0 warnings.
- `RUSTDOCFLAGS="-D warnings" cargo doc -p zekko-crypto --no-deps` passes with 0 warnings.
- `(cd packages/pq-sdk && npm test -- --run)` passes including `tests/vectors.test.ts`.

---

## Leaf 2 Spec — Scanner SARIF 2.1.0, CI Policy Gates, Multi-Chain Keys & GitHub Action

### Objectives
Close enterprise objection #2 (`missing_sarif_github_ci_gate`, 35.0% simulated rejections) and broaden multi-chain custody scanner coverage.

### Requirements
1. **SARIF 2.1.0 Output (`crates/zekko-scan/src/{model.rs,report.rs,main.rs}`):**
   - Add `OutputFormat::Sarif` (`--format sarif`).
   - Emit valid SARIF 2.1.0 JSON (`$schema: "https://json.schemastore.org/sarif-2.1.0.json"`, `version: "2.1.0"`, `runs[0].tool.driver` with `name: "zekko-scan"`, `version`, `informationUri`, deduplicated `rules[]`, and `results[]` with `ruleId`, `level` (`Critical|High -> "error"`, `Medium -> "warning"`, `Low -> "note"`), `message.text`, and `locations[0].physicalLocation` parsing `path:line` into `artifactLocation.uri` + `region.startLine`).
2. **CI Policy Gate Flags (`crates/zekko-scan/src/main.rs`):**
   - Add optional flags to both `repo` and `keys` subcommands (or global CLI args):
     - `--fail-under <u8>` (validated `0..=100`): if `report.quantum_readiness_score < threshold`, still write the report output, print a clear stderr gate message, and return `ExitCode::from(2)`.
     - `--fail-on <critical|high|medium|low>`: if any finding has severity `>=` threshold (`Critical > High > Medium > Low`), still write the report output, print a clear stderr gate message, and return `ExitCode::from(2)`.
   - Keep default exit code `0` when neither flag is passed (or when gates pass) and exit code `1` for I/O/usage errors.
3. **Multi-Chain Key Exposure Detection (`crates/zekko-scan/src/keys_scanner.rs`):**
   - Add detection for:
     - **Solana Ed25519 public keys / addresses** (Base58 strings decoding to exactly 32 bytes — distinguish from BTC Base58 25-byte P2PKH/P2SH via exact Base58 decode length check! Severity `High`, exposed on-chain directly as Ed25519 pubkey, remediation: hybrid Ed25519 + ML-DSA-65).
     - **Cosmos ecosystem Bech32 addresses** (`cosmos1...`, `osmo1...`, `celestia1...`, `inj1...`, `sei1...` — valid Bech32 charset & length 39–65, Severity `High`, secp256k1 exposed on first tx).
4. **Reusable GitHub Action (`.github/actions/zekko-scan/action.yml`):**
   - Composite GitHub Action that builds/runs `zekko-scan` (or uses prebuilt binary), outputs SARIF 2.1.0 + CycloneDX 1.6 CBOM, supports `path`, `format`, `fail-under`, `fail-on`, and `sarif-output` inputs, and documents uploading to `github/codeql-action/upload-sarif@v3`.
5. **Tests (`crates/zekko-scan/tests/sarif_and_gates.rs`):**
   - Verify valid SARIF 2.1.0 JSON structure (`version == "2.1.0"`, rules, results, `physicalLocation`).
   - Verify `--fail-under` and `--fail-on` exit code `2` on violation and `0` on pass.
   - Verify Solana Base58 (32B) and Cosmos Bech32 (`cosmos1...`, `osmo1...`) classification in `scan_keys_file` without false positives on BTC legacy `1...`/`3...` addresses.

### Leaf 2 Acceptance Gates
- `cargo test -p zekko-scan --all-features` passes (all unit + `sarif_and_gates` tests).
- `cargo clippy -p zekko-scan --all-targets --all-features -- -D warnings` passes with 0 warnings.
- `RUSTDOCFLAGS="-D warnings" cargo doc -p zekko-scan --no-deps` passes with 0 warnings.
- `cargo run -p zekko-scan -- repo crates/zekko-crypto --format sarif` emits valid SARIF 2.1.0 JSON.

---

## Leaf 3 Spec — UI/UX Unslop, Accessibility & Interactive Playground V0.2

### Objectives
Eliminate all 8 `unslop-anything` detector hits (`0` findings), fix stale claims, and elevate `apps/pq-playground` & `apps/wallet-extension` to investor-demo quality.

### Requirements
1. **`apps/wallet-extension` (`popup.html`, `src/components/styles.ts`, and any component referencing `logoDot`):**
   - Remove `outline: 'none'` from `styles.input`, `styles.textarea`, and `styles.walletSelect` in `styles.ts`; add clean `:focus-visible { outline: 2px solid var(--zekko-accent); outline-offset: 2px; }` rules in `popup.html`.
   - Add `@media (prefers-reduced-motion: reduce)` in `popup.html` disabling `animation` and `transition` across `*`, and move animation classes cleanly so `unslop-anything` `reduced-motion` reports 0 findings.
   - Remove decorative `logoDot` (`10px` pulsing dot tell) from `styles.ts` and header component, replacing with clean typographic/badge treatment (`PQ` or shield text mark) without breaking any existing test IDs or Jest assertions!
   - Verify `npm test && npm run build && npm run verify` all pass (25/25 Jest + manifest hygiene).
2. **`apps/pq-playground` (`src/App.tsx`, `src/styles.css`, `src/components/HybridSignerTab.tsx`, `src/components/BenchmarkTab.tsx`, `src/components/ExposureTab.tsx`, `src/lib/quantumCheck.ts`):**
   - **`App.tsx` & `styles.css`:**
     - Remove stale hardcoded `wasm: 246.4 KiB gz` pill; show accurate honest pills (`Client-Side WASM`, `WASM Ready (9 schemes)`) with zero middle-dot (`·`) template punctuation in pills or footer (use clean flex `gap` items or `<dl>` / `<span>` blocks with labels).
     - Add proper ARIA tab semantics (`role="tablist"`, `role="tab"`, `aria-selected`, `aria-controls`, `role="tabpanel"`).
     - Add crisp `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }` on all interactive elements (remove bare `outline: none` on `:focus`), add `@media (prefers-reduced-motion: reduce)`, and add responsive mobile media query (`@media (max-width: 600px)`) so `375px` viewport has zero horizontal overflow!
   - **`HybridSignerTab.tsx`:**
     - Expose 6 PQ & hybrid schemes: `hybrid-secp256k1-mldsa65`, `hybrid-ed25519-mldsa65`, `hybrid-secp256k1-mldsa87`, `hybrid-ed25519-mldsa87`, `mldsa-65`, `mldsa-87`.
     - Add **"Test Attack: Swap PQ Key (Cross-Leg)"** button that generates a second keypair's PQ key/sig and swaps it into the envelope, proving our pk-bound `signing_preimage()` rejects cross-leg substitution live in browser WASM!
     - Add **"Copy Envelope JSON"** button (with inline copied confirmation) and a collapsible **"Verify Custom Envelope JSON"** panel where a developer/investor can paste any `HybridEnvelope` JSON and verify it live!
     - Keep no middle-dot `·` template punctuation in status/timing strings (use separate labeled `<span className="metric-chip">` elements).
   - **`BenchmarkTab.tsx`:**
     - Run schemes sequentially yielding via `setTimeout(..., 16)` between schemes so UI updates live (`Running 3 / 7: mldsa-65…`) without freezing the browser tab!
     - Render pure-CSS horizontal bar visualization comparing verify latency (`ms/op`) alongside the numeric table + keep `Export JSON`.
   - **`ExposureTab.tsx` & `quantumCheck.ts`:**
     - Add **Solana (Base58 Ed25519)** and **Cosmos (`cosmos1...`)** address classification + clickable sample chips (`Solana (Ed25519)`, `Cosmos (cosmos1...)`) + **"Export Assessment JSON"** button!
     - Update CLI hint to also show `--format sarif --fail-under 80`.
3. **Zero `unslop-anything` Findings Gate:**
   - `node /Users/vishnuvardhanmedara/.agents/skills/unslop-anything/scripts/detect.js apps/pq-playground/src apps/wallet-extension/src --platform web --json` MUST return `"findings": []`.
   - All `.ts`/`.tsx` files include `// SPDX-License-Identifier: MIT OR Apache-2.0`.

### Leaf 3 Acceptance Gates
- `unslop-anything` `detect.js` reports `0` findings across `apps/pq-playground/src` and `apps/wallet-extension/src`.
- `(cd apps/wallet-extension && npm test && npm run build && npm run verify)` passes.
- `(cd apps/pq-playground && npm run build)` passes with zero TypeScript or Vite errors.
- `./scripts/check_spdx_headers.sh` passes.

---

## Status Log
- `2026-12-19`: Baseline review & simulations complete; V0.2 Plan created; dispatching Leaves 1, 2, 3 in parallel on `Gemini Hydrogen (High)`.
