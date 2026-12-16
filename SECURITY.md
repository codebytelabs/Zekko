# Security Policy & Threat Model (`zekko-pq`)

> **Audit Status:** External cryptographic audit is **pending**. Use `zekko-pq` for evaluation, R&D, and pilot integrations until an independent third-party audit is completed.

---

## Supported Versions

| Version / Target | Supported | Notes |
|---|---|---|
| `v0.1.0-pq-sdk` (`main`) | Yes | Active Path C release (`zekko-types`, `zekko-crypto`, `zekko-wasm`, `zekko-scan`, `zekko-ledger`, `@zekko/pq-sdk`) |
| `archive/l1-prototype-2026` | No | Archived L1/zkVM prototype; unmaintained |

---

## Threat Model & Cryptographic Guarantees

`zekko-pq` is designed for post-quantum hybrid custody and off-chain/L2 transaction authorization under the following security model:

### 1. Dual-Curve Hybrid Verification (`HybridEnvelope`)
- **Conjunction (AND) Semantics:** For hybrid schemes (`HybridEd25519MlDsa65`, `HybridEd25519MlDsa87`, `HybridSecp256k1MlDsa65`, `HybridSecp256k1MlDsa87`), `verify_envelope` **requires both** the classical signature (`Ed25519` or `secp256k1` ECDSA) **and** the NIST FIPS 204 `ML-DSA` signature to verify.
- **Fault Isolation:** If a cryptanalytically relevant quantum computer breaks `Ed25519`/`secp256k1`, the `ML-DSA` leg remains secure. Conversely, if a classical flaw is discovered in `ML-DSA`, the classical leg preserves pre-quantum security.

### 2. Downgrade, Cross-Leg Substitution & Replay Resistance
- **Public-Key-Bound Preimage:** Every signature commits to the envelope version (`ZEKKO_ENV_V1`), explicit `CryptoScheme` identifier, caller-supplied domain separation tag (`<= 128 B`), payload (`<= 1 MiB`), **`classical_pk`**, and **`pq_pk`**. Neither leg can be substituted with another signer's keypair, and an attacker cannot strip `ML-DSA` to downgrade a hybrid envelope.
- **Bounded Wire Decoding:** `HybridEnvelope::from_bytes` enforces a strict `2 MiB` deserialization limit (`bincode::DefaultOptions::with_limit`) to prevent allocation/OOM DoS on untrusted inputs.

### 3. Malleability Prevention
- **Low-S ECDSA Normalization:** `secp256k1` signatures are normalized and verified against canonical low-S bounds via `k256 = "0.14.0"`, preventing third-party signature malleability.
- **Strict Ed25519 Verification:** `ed25519-dalek` uses `verify_strict()` to reject small-order keys and non-canonical signatures.
- **Strict FIPS 204 Lengths & Key Consistency:** `ML-DSA-44` (`1312` / `2560` / `2420` B), `ML-DSA-65` (`1952` / `4032` / `3309` B), and `ML-DSA-87` (`2592` / `4896` / `4627` B) enforce exact finalized NIST FIPS 204 byte lengths and verify `pk == sk.get_public_key()` on import.

### 4. Memory Safety & Key Hygiene
- **Zero `unsafe` Code:** All workspace crates enforce `#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, and `panic = "deny"` in non-test code.
- **Zeroize on Drop & Temporaries:** Secret key structs (`AgileKeypair`, `MlDsaKeypair`, `HybridEdKeypair`, `HybridSecp256k1Keypair`) and intermediate seed/secret buffers use `ZeroizeOnDrop` / `Zeroizing`, redact secrets in `fmt::Debug`, enforce scheme-domain-separated KDFs, and write Unix key files with `0o600` permissions.
- **Zero C-FFI:** Core cryptography is 100% pure Rust (`fips204 = "0.5.1"`, `ed25519-dalek = "2"`, `k256 = "0.14.0"`), eliminating C memory-corruption surfaces and enabling deterministic `wasm32-unknown-unknown` builds.

### 5. Local-Only Browser Key Custody (`wallet-extension` & `pq-playground`)
- **Zero Server Key Transmission:** All key generation, deterministic seed derivation, and signing execute locally inside the browser's WebAssembly sandbox (`@zekko/pq-sdk`) using `crypto.getRandomValues` (`getrandom`), enforced with `connect-src 'none'` CSP in the MV3 extension.
- **Authenticated Vault Encryption:** `apps/wallet-extension` encrypts keys at rest with PBKDF2-SHA256 (`600,000` iterations, bounded `100k–2M`) and AES-256-GCM binding `name`, `address`, `scheme`, `schema`, and `iterations` via `additionalData` (AAD), scrubbing secrets in-place on lock.

---

## Supply-Chain & Fuzzing Controls

- **Dependency Auditing:** Enforced in CI via `cargo audit` and `cargo deny check` (`deny.toml`).
- **Secret Scanning:** Enforced in CI via `gitleaks` (`.gitleaks.toml`).
- **Continuous Fuzzing:** Nightly `cargo-fuzz` targets in `fuzz/` (`fuzz_hybrid_envelope`, ML-DSA verification, ledger state transitions).
- **Formal Verification:** Kani bounded model checking harnesses in `crates/zekko-ledger` for supply-cap conservation.

---

## Reporting a Vulnerability

Please **do not** open public GitHub issues for security vulnerabilities.

- **Email:** `codebyte.devs@gmail.com` (subject: `[SECURITY] zekko-pq: <short summary>`)
- **GitHub:** Private Security Advisories via the repository's **Security** tab.

Include:
1. Affected crate/package and version or commit hash.
2. Minimal reproduction steps or proof-of-concept input.
3. Expected vs. actual security behavior and potential impact.

We aim to acknowledge reports within **48 hours** and provide an initial triage assessment within **5 business days**.
