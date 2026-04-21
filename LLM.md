<p align="center">
  <img src="docs/assets/logo/zekko-logo-128.png" alt="Zekko" width="96" height="96">
</p>

# LLM.md — Guide for AI Agents Working on Zekko

This file is the entry point for any AI coding agent (Cascade, Claude, Codex, GPT, Devin, etc.) operating in this repository. Read it before writing a single line of code.

---

## Project Snapshot

- **Product:** Zekko — ZK‑native Layer 1 blockchain (Bitcoin 2.0).
- **Language / edition:** Rust 2021, pinned stable toolchain.
- **License:** MIT OR Apache‑2.0.
- **Supply cap:** **21 trillion ZKO** (hard, immutable, enforced cryptographically).
- **Canonical spec:** [`Zekko_MASTER.md`](./Zekko_MASTER.md). When any other doc disagrees, master wins.

---

## Repository Map (what matters to you)

| Path                        | Read When                                                         |
| --------------------------- | ----------------------------------------------------------------- |
| `Zekko_MASTER.md`           | Always — it is the canonical spec.                                |
| `ARCHITECTURE.md`           | Before touching crate boundaries, threading, or state layout.     |
| `SPRINT_PLAN.md`            | To pick up the current ticket or understand the delivery context. |
| `CHANGELOG.md`              | Before closing any PR — add an entry.                             |
| `CONTRIBUTING.md`           | Before opening any PR — follow the checklist verbatim.            |
| `crates/zekko-ledger/**`    | Before changing anything about money, issuance, or UTXOs.         |
| `crates/zekko-consensus/**` | Before changing BFT state machine or slashing rules.              |
| `crates/zekko-crypto/**`    | Before changing hash, signature, or threshold crypto.             |

---

## Non‑Negotiable Rules

1. **Do not change monetary policy.** Supply cap, block reward, halving interval, and smallest unit are **immutable**. If asked to change them, surface the request as a risk and stop. Enforcement lives in `crates/zekko-ledger`.
2. **Tests are mandatory.** Every change ships with unit tests. Changes to invariants (monetary law, consensus safety, crypto correctness) also ship with `proptest` property tests.
3. **Never delete or weaken tests** without explicit user direction.
4. **Never `unwrap()` or `expect()`** on hot paths. Use `Result` and proper error types.
5. **No `println!`.** Use `tracing::{info,warn,error,debug,trace}!`.
6. **Minimal diffs.** Prefer a 5‑line fix to a 50‑line rewrite. Do not refactor unrelated code during a bug fix.
7. **No secrets in logs, config, or source.** Use environment variables; zeroize key material via `zeroize` crate.
8. **Feature‑gate heavy / moving dependencies** (SP1, RISC Zero, plonky3). Default build must always compile fast with the mock prover.

---

## Operating Procedure for Every Task

1. **Read the ticket / request.** If scope is unclear, ask one targeted question before coding.
2. **Locate the right crate.** Use `ARCHITECTURE.md` §Crate Boundaries. Do not cross crate boundaries unless the change genuinely requires it.
3. **Write the test first** (or update an existing test). Confirm it fails in the current state.
4. **Implement the minimal change** to make the test pass.
5. **Run locally:**
   ```bash
   cargo fmt --all
   cargo clippy --workspace --all-targets -- -D warnings
   cargo test --workspace
   ```
6. **Update `CHANGELOG.md`** under `[Unreleased]`.
7. **Open a PR** with the conventional‑commit title and the template from `CONTRIBUTING.md`.

---

## Working on Security‑Sensitive Code

If your change touches any of:
- `zekko-ledger` (monetary policy, UTXO, state root)
- `zekko-consensus` (BFT safety, slashing)
- `zekko-crypto` (hashes, signatures, threshold crypto)
- `zekko-stark` (proof verification)
- `zekko-mempool` (threshold decryption)

then:
- Mark the PR `security-sensitive`.
- Add a property test for every invariant you touched.
- Do not introduce `unsafe` without a dedicated review.
- Require a second reviewer per `SPRINT_PLAN.md §6 Agent Ownership`.

---

## Architectural Invariants You Must Preserve

1. **Module independence.** Crates communicate through trait surfaces + channels. No reaching into another crate's internals.
2. **Single‑writer state.** The ledger is the only writer for state; consensus is the only writer for chain metadata.
3. **No global mutable state.** No `lazy_static`/`OnceCell` with mutable content in business logic.
4. **Deterministic execution.** Anything inside `zkVM` or the consensus state machine must be deterministic — no clock, no syscalls, no threadlocal.
5. **Bounded resource use.** All channels, caches, and mempools are bounded. No unbounded `Vec<_>` growth.

---

## Helpful Commands

```bash
# Build everything
cargo build --workspace

# Run the whole test suite quickly
cargo nextest run --workspace          # if nextest installed; else cargo test

# Targeted test by name
cargo test -p zekko-ledger enforces_supply_cap

# Devnet
cargo run -p zekko-node -- devnet --validators 1 --blocks 10

# Format + lint
cargo fmt --all && cargo clippy --workspace --all-targets -- -D warnings
```

---

## When in Doubt

- Default to **asking one clarifying question** rather than guessing at scope.
- Default to **smallest viable change** over clever refactors.
- Default to **writing the test** before writing the fix.
- Default to the **spec in `Zekko_MASTER.md`** when docs conflict.
