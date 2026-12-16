<p align="center">
  <img src="docs/assets/logo/zekko-logo-128.png" alt="Zekko PQ" width="96" height="96">
</p>

# Contributing to Zekko PQ (`zekko-pq`)

Thanks for contributing to Zekko PQ. Every crate in this workspace handles cryptographic key material, post-quantum verification, or custody invariants — please keep changes small, well-tested, and auditable.

---

## Ground Rules

1. **Zero `unsafe` & zero non-test panics:** `#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, and `panic = "deny"` are enforced across the Rust workspace.
2. **Pure Rust in default builds:** Never introduce C-FFI dependencies into `zekko-types`, `zekko-crypto` (default features), `zekko-wasm`, or `zekko-scan`. Everything in the signing path must compile cleanly to `wasm32-unknown-unknown`.
3. **Tests & regression cases are mandatory:** Every security fix or feature requires unit/regression tests covering both happy and adversarial paths.
4. **Never commit secrets or private CRM data:** Keep `.env`, key files, and `seed/` untracked. `gitleaks` runs on every PR.

---

## Pre-Commit Verification Checklist

```bash
# Rust workspace + benchmarks + WASM
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-features
cargo bench -p zekko-crypto --bench pq_bench -- --test
cargo check -p zekko-types -p zekko-crypto -p zekko-wasm \
  --target wasm32-unknown-unknown --no-default-features --features "ml-dsa,secp256k1,wasm"

# TypeScript SDK, Wallet Extension & Playground
(cd packages/pq-sdk && npm ci && npm run build:wasm && npm run build && npm test -- --run)
(cd apps/wallet-extension && npm ci && npm test && npm run build && npm run verify)
(cd apps/pq-playground && npm ci && npm run build)
```

---

## Commit Conventions

Use [Conventional Commits](https://www.conventionalcommits.org/):
- `feat(crypto): ...`
- `fix(ledger): ...`
- `sec(wallet): ...`
- `docs(readme): ...`

---

## Security Disclosures

Do **not** open public issues for vulnerabilities. Follow [`SECURITY.md`](SECURITY.md).
