# T11: Technical Documentation Portal (`/docs`) & GitHub Contribution Hub (`/contribute`)

**Wave:** 4 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T06` (Web Shell)

## What to Build
Build the technical backbone of Zekko's web presence:
1. **`/docs` (`/docs` + `/docs/[slug]`):** Structured, searchable developer documentation portal covering both everyday onboarding and deep cryptographic/engineering specs (with copyable code blocks, syntax highlighting, table of contents, and light/dark reading toggle).
2. **`/contribute`:** Dedicated Open-Source & GitHub Contribution Hub connecting builders directly to `https://github.com/codebytelabs/Zekko` with crate ownership matrix, local dev quickstart, PR/lint gates, good-first-issue tracks, and security disclosure / grant pathways.

## Exclusive File Ownership
- `apps/web/src/app/docs/page.tsx` (NEW)
- `apps/web/src/app/docs/[slug]/page.tsx` (NEW)
- `apps/web/src/app/contribute/page.tsx` (NEW)
- `apps/web/src/content/docs/**` (NEW — structured Markdown/TS docs source files)
- `apps/web/src/components/docs/**` (NEW)

## Technical Specification
1. **Docs Information Architecture (`/docs/[slug]`):**
   - `quickstart`: 5-minute guide (Rust crate, `@zekko/pq-sdk` TS/WASM, `zekko-scan` CLI, Public Testnet RPC).
   - `architecture`: Pure-Rust FIPS 204 stack, `HybridEnvelope` (`ZEKKO_ENV_V1`) wire format, pk-bound `signing_preimage()`, KDF domain separation, and `zekko-testnet-1` architecture.
   - `sdk-reference`: Exact API docs for `zekko-crypto` (`AgileKeypair`, `HybridSigner`, `AuditedSigner`) and `@zekko/pq-sdk` + `@zekko/provider` (`window.zekko`).
   - `testnet-rpc`: Complete copyable `curl` & TypeScript examples for all `zekko-testnet-1` REST, JSON-RPC 2.0, and WebSocket endpoints + Chain ID / RPC URL copy card ("Add Zekko Testnet").
   - `cbom-scanner`: `zekko-scan` offline repo/keys scanning, CycloneDX 1.6 CBOM, SARIF 2.1.0, `--fail-under`/`--fail-on`, and reusable GitHub Action YAML snippet.
   - `benchmarks-and-kat`: Reproducible Criterion + Browser WASM latency table + `test-vectors/hybrid_envelope_v1.json` cross-language interop verification.
   - `tokenomics`: Honest 21 trillion `ZKO` supply cap, halving curve (`50M` genesis reward, every `210,000` blocks), and Kani formal verification proofs (`supply_cap_never_exceeded`).
   - `security-and-audit`: Threat model, `#![deny(unsafe_code)]`, CSO audit remediations, responsible disclosure (`SECURITY.md`), and honest pending 3rd-party audit disclosure.
   - Client-side instant keyword search across all doc titles & sections (`Cmd+K` / `/` shortcut).
2. **GitHub & Contribution Hub (`/contribute`):**
   - Links cleanly to `https://github.com/codebytelabs/Zekko`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, and `STATUS.md`.
   - Interactive Workspace Crate & Package Matrix (`zekko-types`, `zekko-crypto`, `zekko-wasm`, `zekko-scan`, `zekko-ledger`, `zekko-testnet-node`, `@zekko/pq-sdk`, `@zekko/provider`, `wallet-extension`, `web`) with direct GitHub directory links.
   - Copyable local setup & verification commands (`cargo clippy`, `cargo test`, `vitest`, `jest`, `unslop-anything`).
   - Curated Contribution Tracks: (1) HSM/PKCS#11 Signer Adapters, (2) Additional Language Rules in `zekko-scan`, (3) EIP-712 / ERC-4337 Hybrid Verifier Examples, (4) Fuzzing & Formal Verification Harnesses.

## Acceptance Criteria
- [ ] All 8 doc pages statically generate (`generateStaticParams`) with clean SEO metadata, copy-code buttons, sidebar navigation, and instant search.
- [ ] `/contribute` renders crate matrix, setup commands, and live GitHub links with zero broken internal URLs.
- [ ] `npm run build` passes and `unslop-anything` `detect.js` reports `0` findings.
