<p align="center">
  <img src="docs/assets/logo/zekko-logo-128.png" alt="Zekko" width="96" height="96">
</p>

# Contributing to Zekko

Thanks for your interest in Zekko. Zekko is a store‑of‑value protocol — code in this repository will eventually secure user funds at civilizational scale. Please hold every change to that standard.

---

## Ground Rules

1. **Less is better than more.** Prefer minimal, DRY changes. If a behavior change can be done in 5 lines, do not write 50.
2. **Tests are mandatory.** Every feature lands with unit tests; every invariant (monetary policy, consensus, crypto) also lands with property tests. Do not weaken or delete existing tests without explicit direction.
3. **No fallback `try/catch` everywhere.** Handle real failures explicitly. Use `Result` + `?` idiomatically.
4. **No hard‑coded shortcuts.** Write general‑purpose solutions even when a single call site exists today.
5. **Security first.** Any change touching crypto, consensus, the ledger, or the mempool requires sign‑off from a second agent.
6. **Secrets never land in code.** Use environment variables or the standard config loader. Zeroize any key material; never log it.
7. **No secrets in logs.** `tracing::debug!` and up must be safe to publish.

---

## Development Environment

```bash
# Install rustup (if not already)
curl https://sh.rustup.rs -sSf | sh

# Pinned toolchain is installed automatically from rust-toolchain.toml
rustup component add rustfmt clippy

# Additional tools (recommended)
cargo install cargo-audit cargo-deny cargo-nextest
```

Clone the repo and build:

```bash
git clone https://github.com/codebytelabs/Zekko && cd zekko
cargo build --workspace
cargo test --workspace
```

---

## Pre‑Commit Checklist

Every PR must pass:

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo audit           # no known vulnerable deps
cargo deny check      # license + source policy (Apache‑2.0 / MIT allowed)
```

CI enforces the same gates on every PR.

---

## Commit / PR Conventions

- Use [Conventional Commits](https://www.conventionalcommits.org/): `feat(ledger): enforce 21T supply cap`, `fix(consensus): handle equivocation slash`, `chore(ci): pin rust 1.78`.
- PRs must reference a sprint ticket when one exists (see [`SPRINT_PLAN.md`](./SPRINT_PLAN.md)).
- PR description must include: **what** changed, **why**, **what could break**, and **how it was tested**.
- Add an entry to [`CHANGELOG.md`](./CHANGELOG.md) under `[Unreleased]` in the appropriate section (`Added` / `Changed` / `Fixed` / `Security`).

---

## Code Style

- Edition 2021. Rust stable pinned in [`rust-toolchain.toml`](./rust-toolchain.toml).
- **Naming:** `snake_case` for functions/variables; `PascalCase` for types/traits; `SCREAMING_SNAKE_CASE` for constants.
- **Modules:** keep public surface minimal; prefer `pub(crate)` / `pub(super)`.
- **Errors:** use `thiserror` for library errors, `anyhow` only at binary boundaries.
- **Logging:** use `tracing` everywhere (`info!`, `warn!`, `error!`, `debug!`, `trace!`). Never `println!`.
- **Comments & docs:** do not add or delete comments unless requested; keep rustdoc on all public items.

---

## Security‑Sensitive Changes

Files or modules that require dual review:

- `crates/zekko-crypto/**`
- `crates/zekko-ledger/**` (especially monetary‑policy functions)
- `crates/zekko-consensus/**`
- `crates/zekko-mempool/**` (threshold crypto paths)
- `crates/zekko-stark/**` (proof verification)
- Anything that changes `Cargo.toml` dependencies

Mark the PR with the `security-sensitive` label and request review from a second owner per [`SPRINT_PLAN.md §6`](./SPRINT_PLAN.md#6-agent-ownership).

---

## Reporting Vulnerabilities

**Do not** open a public issue. Email `security@zekko.org` (placeholder — replace with the real contact once bootstrapped). Reports are acknowledged within 48 hours.

---

## License

By contributing, you agree that your contributions are dual‑licensed under the terms of [`LICENSE-MIT`](./LICENSE-MIT) and [`LICENSE-APACHE`](./LICENSE-APACHE), without any additional terms or conditions.
