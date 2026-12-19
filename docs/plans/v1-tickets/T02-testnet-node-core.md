# T02: Lean PQ Public Testnet Node Core (Ledger + Real FIPS 204 Verify + RPC/WSS)

**Wave:** 0 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** None (can start immediately)

## What to Build
Build a lean, production-grade Rust crate `crates/zekko-testnet-node` (~800–1,000 LOC, Ponytail YAGNI) that turns our hardened `zekko-types` + `zekko-crypto` + `zekko-ledger` into a live Post-Quantum Public Testnet (`zekko-testnet-1`) with persistent `redb` storage, real NIST FIPS 204 `HybridEnvelope` signature verification on every user transaction, 2-second block sealing, REST + JSON-RPC 2.0 endpoints, and a live WebSocket block/tx stream.

## Exclusive File Ownership
- `Cargo.toml` (add `"crates/zekko-testnet-node"` member & minimal needed workspace deps: `axum`, `tokio`, `tower-http`, `tracing-subscriber` ONLY)
- `crates/zekko-testnet-node/**` (NEW — `Cargo.toml`, `src/main.rs`, `src/lib.rs`, `src/state.rs`, `src/tx.rs`, `src/rpc.rs`, `tests/node_e2e.rs`)

## Technical Specification
1. **State & Persistence (`src/state.rs`):**
   - Backed by `redb` (or `PersistentLedger` + persistent testnet account/nonce/tx-index tables in one `redb` file) so restarts preserve chain height, blocks, txs, balances, and nonces.
   - Deterministic genesis block (`height = 0`) seeding the Faucet Treasury account (`10,000,000 tZKO`, `50,000,000 tUSDC`, `1,000 tWBTC`) and initial AMM liquidity reserve hooks (consumed by `T03`).
   - Background 2s block sealer: seals a new block whenever mempool is non-empty, or a lightweight heartbeat block every 10s so Explorer shows live block cadence without bloating disk.
2. **Client-Signed Hybrid Transactions (`src/tx.rs`):**
   - Define `TransferIntent { chain_id: String, from: String, to: String, asset: String, amount: String, fee_zek: String, nonce: u64, expires_at_unix: u64 }`.
   - `submit_hybrid_tx(envelope: HybridEnvelope)` MUST enforce:
     1. `zekko_crypto::agility::verify_envelope(&envelope)` succeeds (both Classical + FIPS 204 ML-DSA verified!).
     2. `envelope.scheme.is_post_quantum()` is `true` (rejects classical-only downgrade!).
     3. `envelope.domain == "zekko-testnet-1:tx:v1"`.
     4. Derived `zk1...` address from `envelope.classical_pk` + `envelope.pq_pk` matches `intent.from`.
     5. `intent.chain_id == "zekko-testnet-1"`, `intent.nonce == current_nonce(from)`, `intent.expires_at_unix >= now`, `fee >= 0.001 tZKO`, sufficient balance.
   - **Zero private keys accepted anywhere in HTTP/RPC.**
3. **Endpoints (`src/rpc.rs`):**
   - `GET /health`, `GET /v1/info`, `GET /v1/blocks`, `GET /v1/blocks/:height`, `GET /v1/txs`, `GET /v1/tx/:txid` (includes full raw `HybridEnvelope` JSON!), `GET /v1/address/:addr`, `POST /v1/tx/submit`, `POST /rpc` (JSON-RPC 2.0 dispatcher for `zekko_chainInfo`, `zekko_getLatestBlocks`, `zekko_getBlockByHeight`, `zekko_getTx`, `zekko_getLatestTxs`, `zekko_getAddressSummary`, `zekko_sendRawHybridTx`), `GET /ws` (broadcast channel pushing live `block` & `tx` JSON events).
   - Security: `DefaultBodyLimit::max(256 * 1024)`, explicit CORS allowlist via `ZEKKO_CORS_ORIGINS` env var, `#![deny(unsafe_code)]`, zero `unwrap`/`expect`/`panic` in non-test code.

## Acceptance Criteria
- [ ] `cargo fmt --all --check`, `cargo clippy -p zekko-testnet-node --all-targets -- -D warnings`, `RUSTDOCFLAGS="-D warnings" cargo doc -p zekko-testnet-node --no-deps` pass with 0 warnings.
- [ ] Integration test `tests/node_e2e.rs` spins up ephemeral server, signs a real `HybridEd25519MlDsa65` & `HybridSecp256k1MlDsa65` transfer locally, submits via `/rpc` & `/v1/tx/submit`, confirms inclusion in block, rejects tampered sig / wrong nonce / classical-only downgrade, and verifies restart persistence.
- [ ] SPDX headers on all `.rs` files.
