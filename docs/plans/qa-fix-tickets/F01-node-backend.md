# F01 — Node backend: pending visibility, trusted client IP, faucet quotas, heartbeat

**Owns:** `crates/zekko-testnet-node/**` only. Read `docs/plans/ZEKKO_QA_AND_FIX_PLAN.md` §1–§3 first.
**Rules:** `#![deny(unsafe_code)]`, no `unwrap/expect/panic` in non-test code, SPDX header on every new file, `cargo fmt`, `clippy -D warnings`, `RUSTDOCFLAGS=-D warnings cargo doc`. Disk is tight (~700 MB): do **not** create a second `target/`; reuse `/Users/vishnuvardhanmedara/Zekko/target`.

## Tasks
1. **Pending in address summary** (`state.rs address_summary`): after committed txs, append mempool entries where `from == addr || to == addr` as `pending_txs` (newest first, cap 50) and `pending_count`. Add fields to `AddressSummary` (`#[serde(default)]` for compat). Include pending in `tx_count`? **No** — keep `tx_count` committed only.
2. **Trusted client IP** (`rpc.rs ClientIp`): new env `ZEKKO_TRUST_PROXY_HOPS` (u8, default 1). Parse `X-Forwarded-For`, take the entry `hops` from the **right** (rightmost = nearest proxy-appended). Ignore `X-Real-IP` unless hops==0 is impossible. If header missing/short ⇒ fall back to `ConnectInfo` peer IP, else `"local"`. Never trust leftmost.
3. **Faucet limits** (`faucet.rs`): per-address cooldown (existing env `ZEKKO_FAUCET_COOLDOWN_SECS`, default 600) **plus** per-IP sliding-window quota `ZEKKO_FAUCET_IP_MAX_PER_HOUR` (default 20) instead of per-IP 600 s cooldown. 429 body `{error, retry_after_secs, scope}` where scope = `"address"|"ip"`; keep `retry-after` header. Prune maps. Validate address **before** touching limiter state; record limiter state only after successful mempool admission.
4. **Heartbeat** (`state.rs spawn_block_sealer`): read `ZEKKO_HEARTBEAT_SECS` (default 30, min 2). Non-empty mempool still seals within 2 s. Update docs comments (`avg_block_time_ms` semantics).
5. **WS**: emit `WsEvent::Tx` with `status:"pending"` at admission (faucet, transfer, swap) and again on confirmation.
6. **Docs**: update `crates/zekko-testnet-node` README/rustdoc + `Dockerfile.testnet` ENV defaults (`ZEKKO_TRUST_PROXY_HOPS=1`, `ZEKKO_HEARTBEAT_SECS=30`).

## Tests (new files in `crates/zekko-testnet-node/tests/`)
Implement every `BE-*` row of the plan (BE-01…BE-21) as `#[tokio::test]` using the in-process router (`build_router_with_*`). Must include: spoofed-XFF rotation does not bypass limits, concurrent 50-drip consistency, restart persistence (open → write → drop → reopen), WS pending+confirmed events, CORS allow/deny/preflight, 413 body limit.

## Acceptance
- `cargo test -p zekko-testnet-node --all-features` green; `cargo fmt --all --check`; `cargo clippy --workspace --all-targets --all-features -- -D warnings`; `RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps`.
- Report: list of files changed, test names added, and the exact JSON of `/v1/address` (with `pending_txs`) and the 429 body, captured from a local run.
