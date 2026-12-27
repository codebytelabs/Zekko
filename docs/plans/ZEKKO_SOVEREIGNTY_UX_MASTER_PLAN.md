# Zekko Sovereignty & Wallet UX Master Plan

Status: approved to execute (Wave 1 dispatched). Owner: PMO. Executors: Helium High burst devs.

## 1. Findings (verified in code, not assumed)

| # | Concern | Verdict | Evidence |
|---|---|---|---|
| 1a | Too many schemes, codes, jargon | **Valid.** | Wallet drawer shows 4 schemes ("secp256k1 + ML-DSA-87 (EVM Cat 5)") and "EVM Key Binding". Users think in "account", not curves. |
| 1b | No seed/key given; web-only; odd password | **Valid, and a real gap.** | The **Connect drawer** creates a wallet and never shows a seed (`WalletDrawer.tsx` has no reveal step). Only the `/wallet` page reveals a one-time **64-char hex** seed. No BIP-39 words anywhere. A 15-char "passphrase" is required with no explanation of what it protects. |
| 1b | "EVM-compatible" label | **Misleading.** | The secp256k1 variant only derives a `0x…` identifier. MetaMask cannot sign ML-DSA, so nothing EVM works with it. Zekko is not an EVM chain. |
| 1c | Site/node dies, chain inaccessible? | **Valid. Chain is not yet open or immutable.** | One sealer (`spawn_block_sealer`), no P2P, no peers, no sync. `BlockSummary` has **no sealer signature**. `state_root` is built from `compute_state_root(prev, height, …, issued)`, which does not obviously commit to balances. Live state includes an out-of-band migration (`migrate_faucet_1m_v1`) that is not recorded in any block. An independent verifier cannot replay today's history. |
| 2 | PQ security | **Partly.** | PQ signatures: yes (ML-DSA-65 hybrid, tested). Not audited. No PQ transport (no P2P at all). |
| 2 | Speed | **Unproven.** | 2s active sealer, 30s idle. Only signature verification is benchmarked (~115 µs). **No network TPS has ever been measured.** Docs already say "not network TPS". |
| 2 | Privacy like ZEC/XMR (zk-SNARKs) | **No.** | Zero zk code. `zekko-types` has `Shielded/Shield/Spend` enum variants pointing at a `zekko-shielded` crate that **does not exist**. Dead scaffolding. Do not claim privacy. |
| 2 | Second node on VM7 "as a user" | **Done, but it proves less than it sounds.** | VM7 runs a **separate chain** (height ~1.3k vs Railway ~21k). It validated install/ops UX, not replication or decentralization. |

Note on privacy tech: Groth16/PLONK-style SNARKs rely on elliptic curves, so they are **not** quantum-safe. Hash-based **STARKs** are. A "private + post-quantum" chain is a research track, not a feature to announce.

### Honest positioning after this plan
> Zekko is an open-source **post-quantum signature toolkit and scanner**, plus a **public reference testnet** whose blocks are signed, whose genesis is published, and which anyone can replicate with a verifying follower node. One operator seals blocks today. Multi-sealer is next. No privacy features. Not audited.

Liveness still depends on the sealer until Wave 3. What Wave 1-2 delivers is **no loss of record and no loss of keys**: if zekko.network vanishes, users keep funds-of-record via their 24 words, and anyone with a follower holds the full verified history.

## 2. Decisions (defaults chosen; veto any)

1. **Testnet reset to `zekko-testnet-2` before announcement.** Reason: the live chain has unsigned blocks, a non-committing `state_root`, and an off-chain migration, so it cannot be independently replayed. Pre-launch is the cheapest time. Test balances are worthless. New chain id also blocks cross-chain replay. **Code ships now; the actual Railway/VM7 cutover waits for your explicit go.**
2. **Wallet password minimum: 12 chars** (was 15) with a strength meter and plain-language purpose. The 24 recovery words become the real backup. Change if you prefer 15.
3. **BIP-39 24 words.** 256-bit entropy = exactly the existing 32-byte seed, so existing wallets can show their words. Library: `@scure/bip39` (audited, minimal) for TS; `bip39` crate for Rust.
4. **One default account type** (Ed25519 + ML-DSA-65). Others under **Advanced**, plainly labeled.
5. **Remove all "EVM-compatible" claims.**

## 3. Principles
- One obvious path for a normal user: Create → write down 24 words → confirm 3 words → done.
- Jargon only behind "Advanced" or "Details".
- Never claim what is not shipped (privacy, TPS, immutability, audit, EVM).
- Site-independence is testable: ship a **kill-switch drill**.

## 4. Waves and tickets

File ownership is disjoint inside a wave. Agents must not edit outside their scope, must not commit/push/deploy, and must report exact test output.

### Wave 1 (parallel, now)

#### S1 — Node sovereignty (Rust). Scope: `crates/zekko-testnet-node/**`, `crates/zekko-types/**` (comments only), `Cargo.toml`, `Cargo.lock`, `scripts/qa/**`
Specs:
1. **Genesis file.** `genesis.json` (chain id `zekko-testnet-2`, allocations, pool reserves, sealer public key, genesis time). Node loads it; hash of genesis is the chain identity. Commit `genesis/zekko-testnet-2.json` at repo root. Remove the on-open migration path for new chains (keep legacy code only if needed for old DBs; do not run it on fresh genesis).
2. **Real state commitment.** Read `compute_state_root`. If it does not commit to all account balances, nonces, and pool reserves, replace it with a deterministic commitment (sorted accounts + pools, BLAKE3). Document it in `docs/STATE_COMMITMENT.md`.
3. **Signed blocks.** Header gains `sealer_pubkey`, `sealer_sig` (hybrid ML-DSA-65, domain `zekko-testnet-2:block:v1`) over the block hash. Sealer key is persisted in the data dir (`sealer.key`, mode 0600), **not** regenerated each boot (fixes the faucet-signer-per-boot caveat too). Expose in `/v1/blocks` and `/v1/blocks/:height`.
4. **Sync API.** `GET /v1/sync/blocks?from=H&limit=N` returns full blocks incl. all tx records + envelopes. `GET /v1/genesis` returns the genesis.
5. **Follower mode.** `ZEKKO_FOLLOW_URL=<rpc>`: node pulls blocks, verifies in order: sealer signature against genesis sealer key, `prev_hash` linkage, every tx envelope, deterministic re-execution, resulting state commitment equals the header's. Rejects and logs any mismatch; never writes a bad block. Follower serves the same read RPC, rejects `POST` writes with a clear error pointing at the leader. Reconnects with backoff.
6. **Snapshot.** `zekko-testnet-node export --out chain.jsonl.zst` (blocks + genesis) and `import`. Publishable artifact so history survives the operator.
7. `zekko-types` `Shielded/Shield/Spend` variants: add doc comment "RESERVED, NOT IMPLEMENTED, no privacy features exist". **Do not remove or reorder** (bincode discriminants).
Acceptance:
- Leader + follower (two processes) agree on state commitment after 1,000+ blocks containing faucet, transfer, and swap txs.
- Tampered block (flipped byte, wrong signer, bad prev_hash) is rejected by follower. One test each.
- Restart both: no divergence. Sealer key stable across restarts.
- `cargo fmt --check`, `clippy -D warnings`, `cargo test --locked -p zekko-testnet-node` green. MSRV 1.85 check for `zekko-scan` unaffected (`uuid` stays `<1.27`).

#### W1 — Wallet UX core (TS). Scope: `packages/zekko-provider/**`, `apps/web/src/components/wallet/**`, `apps/web/src/components/layout/WalletDrawer.tsx`, `apps/web/src/components/layout/DualSealBadge.tsx`, `apps/web/e2e/wallet*.spec.ts` and wallet-related fixtures
Specs:
1. `mnemonic.ts` in provider: `seedToMnemonic(seedHex)`, `mnemonicToSeed(words)` using `@scure/bip39` (24 words, English). Round-trip tests incl. known vectors and existing-seed compatibility.
2. **Create flow (drawer and /wallet share one component):** Step 1 "Create wallet" (name optional + password) → Step 2 show 24 words with copy/download warnings, "I wrote them down" disabled until 5s elapsed → Step 3 confirm 3 random word positions → Step 4 done. The wallet is not usable until Step 3 passes.
3. **Restore flow:** 24 words (paste or per-word with autocomplete) or legacy 64-hex seed; show derived address preview and "Not your address? Try another account type" (Advanced).
4. **Settings in drawer:** "Show recovery words" (re-enter password), "Export encrypted backup", "Lock", "Remove wallet from this browser" with a danger confirm.
5. **Scheme UX:** default is a single hidden choice. Advanced accordion: "Standard (recommended)", "Maximum security, larger signatures (ML-DSA-87)", "Ethereum-style key (experimental, does not work in MetaMask)". Remove "EVM-Compatible", "Cat 3/Cat 5", "EVM Key Binding" from default views. Keep technical names in a "Details" popover and in the Explorer.
6. **Copy:** rename "Web Vault" → "Zekko Wallet (this browser)"; "passphrase" → "wallet password". Helper text: "Encrypts your wallet on this device only. Your 24 recovery words are your real backup. If you lose them and clear this browser, funds are gone." Min 12 chars + strength meter.
7. Never log or persist words/seed in plaintext; clear from state on step exit; no analytics.
Acceptance: Playwright: create → confirm words → faucet → transfer; restore from 24 words on a clean browser context yields same address and balance; wrong confirm word blocks; legacy hex import still works; unit tests for mnemonic; typecheck + provider tests green; no new `any`.

#### H1 — Honesty & sovereignty docs. Scope: `apps/web/src/content/docs/**`, `apps/web/src/components/landing/**`, `README.md`, `STATUS.md`, `docs/**` (not `docs/plans/**` other than adding), new `docs/IF_ZEKKO_DISAPPEARS.md`
Specs:
1. New docs page **"If zekko.network goes away"**: your keys (24 words) work with any compatible wallet; how to run a follower node (Docker one-liner, placeholders until S1 lands); how to read your balance from any RPC; honest line that block production is single-operator today.
2. New docs page **"What Zekko is and is not"**: PQ signatures yes; privacy no; EVM no; audited no; TPS not measured; one sealer; roadmap Wave 3 (multi-sealer, audit, privacy research via hash-based proofs).
3. Landing/Hero/README: remove anything implying privacy, EVM, immutability, or network speed. Keep measured crypto numbers with their caveat.
4. Rename user-facing "Evaluation"/"Web Vault" wording consistently with W1 copy ("Zekko Wallet (this browser)").
Acceptance: grep shows zero of: "immutable", "EVM-compatible", "privacy", "zk-SNARK" as claims; links resolve; typecheck green.

### Wave 2 (starts when Wave 1 lands)

| ID | Ticket | Scope | Depends |
|---|---|---|---|
| X1 | Extension parity: 24-word create/restore, Advanced schemes, same copy | `apps/wallet-extension/**` | W1 |
| C1 | `zekko-wallet` Rust CLI: `new` (24 words), `restore`, `address`, `balance`, `sign --offline`, `broadcast`, `send`; Argon2id + AES-256-GCM keystore, `zeroize`, 0600 files, prebuilt binaries via release workflow | new `crates/zekko-wallet/**`, `.github/workflows/release-wallet.yml` | S1 |
| I1 | **Cutover to `zekko-testnet-2`**: chain id + genesis hash across web/provider/extension/e2e/docs; update status page; **deploy only on user go** | `apps/**`, `packages/**`, docs | S1, W1 |
| V1 | VM7 as true follower of Railway on `vm7-rpc.zekko.network`; archive old VM7 volume; verify identical state commitment | VM7 ops | S1 |
| B1 | Honest load test: sustained tx/s (transfers, swaps) vs one node, p50/p99 confirm latency, CPU/RAM; publish numbers with method | `scripts/bench/**`, `docs/BENCHMARKS_NETWORK.md` | S1 |
| D1 | **Kill-switch drill**: with site and leader offline, restore from 24 words, read balance from a follower, export history from snapshot; scripted + documented | `scripts/drill/**`, docs | S1, C1, V1 |

### Wave 3 (planned, not in this run)
- PoA multi-sealer (rotating authorized sealers; volunteer VM) for liveness.
- MetaMask Snap `@zekko/snap` (Flask dev preview; directory listing needs third-party audit).
- Independent audit (grant-funded).
- Privacy research spike: hash-based (STARK-style) shielded transfers. Research only.

## 5. Announcement gate (all must be true)
- [ ] S1, W1, H1, X1, C1 merged; CI 8/8 green on `main`
- [ ] Cutover to `zekko-testnet-2` done; follower on VM7 matches leader state commitment
- [ ] Kill-switch drill passes and is documented
- [ ] Network load numbers published (even if modest)
- [ ] README/hero make no privacy, EVM, immutability, or TPS claims
- [ ] New-user path measured: create + backup + faucet in under 3 minutes without jargon

## 6. Risks
- **Follower re-execution must be deterministic.** Any wall-clock or RNG input in tx execution breaks replay. S1 must find and remove them first.
- **Reset surprises early users.** Mitigate with a banner two days ahead (nobody is announced yet, so low risk).
- **Dependency growth.** Only `@scure/bip39` / `bip39` and Argon2 are new; each pinned and audited upstream.
- **Liveness is still single-operator** until Wave 3. Say so plainly.
