# Zekko Grand Plan: From Devnet to Mainnet

> **Status:** Living document, v1.0 (2026-05-18)  
> **Audience:** Core engineers, contributors, dev agents, grant reviewers  
> **Purpose:** A sprint-by-sprint specification that any competent engineer can follow without further architectural reasoning. Each sprint declares its goal, scope, files to touch, dependencies, tests, and acceptance criteria.

---

## 0. Vision

Zekko is being built to be the first Layer-1 that is **simultaneously**:

1. **Post-Quantum Safe** — ML-DSA (Dilithium-3) signatures; hash-based aggregation; no Shor-breakable primitives on critical paths.
2. **STARK-Proven** — Every block transition produces a recursive STARK proof (Plonky3); no trusted setup.
3. **Privacy-First (beyond Zcash)** — Shielded UTXOs with STARK-backed nullifier sets, no Powers-of-Tau ceremony, faster proving than Sapling/Orchard.
4. **Solana-Grade Performance** — Parallel execution, Turbine-style propagation, QUIC transport, gulf-stream mempool. Target: 10,000+ TPS on real testnet.
5. **Rust-Native zkVM** — Smart contracts compile from idiomatic Rust to RISC-V; provable execution via Plonky3 zkVM.

Each of these claims is currently aspirational. The plan below is how we make every single one real, in order, with measurable gates.

---

## 1. Current State (S0 baseline — 2026-05-18)

| Dimension | Reality |
|-----------|---------|
| Crates | 13 (zekko-types, crypto, ledger, stark, zkvm, mempool, consensus, prover-market, p2p, rpc, node, sdk, cli) |
| LoC | 9,483 in `lib.rs` files; ~15K total |
| Tests | 163/163 passing |
| Consensus | Tendermint-style BFT, stake-weighted proposer, BLS aggregation feature-gated |
| Ledger | UTXO + redb persistence + SMT (`zekko-ledger/src/smt.rs`) |
| STARK proving | `MockProver` (BLAKE3) default; SP1 stub behind `--features sp1-backend`; real SP1 behind `--features sp1-real` + built ELF |
| Privacy | None — all transactions are transparent UTXO |
| Post-quantum | None — Ed25519 (user) + BLS12-381 (validators) both Shor-broken |
| Performance | 146 confirmed TPS @ 128 senders, single-node Docker, M3 Pro |
| Encrypted mempool | Stub (`InMemoryCommittee` labeled non-secure in source) |
| zkVM | Interface only (`zekko-zkvm` 252 LoC, no real VM) |
| Smart contracts | Not implemented |
| Devnet | Working (`docker compose -f docker-compose.devnet.yml up`) |
| Wallets / UI | Browser wallet, faucet, explorer, Grafana, MetaMask Snap companion, Enkrypt provider fork |

We are at **the end of devnet phase, beginning of hardening phase.**

---

## 2. Sprint Map (Cadence: 2-3 weeks per sprint unless flagged)

```
S0 — Foundation Honesty                  [NOW, 1 week]
S1 — Parallel Transaction Execution      [2-3 weeks]
S2 — Real SP1 STARK Integration          [3 weeks]
S3 — Plonky3 Migration + Recursive       [4 weeks]
S4 — Post-Quantum Signatures (Hybrid)    [4 weeks]
S5 — Post-Quantum Signatures (Native)    [4 weeks]
S6 — Real Threshold Encryption (BLS-DKG) [4 weeks]
S7 — Shielded Transactions v1            [6 weeks]
S8 — Shielded Transactions v2 (Recursive)[4 weeks]
S9  — zkVM Smart Contracts v1            [6 weeks]
S10 — Turbine-Style Block Propagation    [4 weeks]
S11 — QUIC Transport                     [2 weeks]
S12 — Performance Pass 2 (10K+ TPS)      [4 weeks]
S13 — Light Client + Cross-Chain Bridges [6 weeks]
S14 — Mobile SDK + Hardware Wallets      [4 weeks]
S15 — Public Testnet (6-month soak)      [6 months]
S16 — Security Audit + Hardening         [3 months parallel to S15]
S17 — Mainnet Genesis                    [final 1 month]
```

Total realistic timeline: **18–24 months** with 2-3 engineers full-time, or 30+ months solo.

---

## 3. Sprint Specifications

> **For each sprint below:** *Read the entire section before starting work.* The "Files to Touch" list is authoritative. The "Acceptance Criteria" is the merge gate.

---

### **S0 — Foundation Honesty**

> **One week. Cleanup pass. No new features. Everything that ships from here on is honest.**

#### Goals

1. Remove every misleading claim from public-facing files
2. Add explicit "current state vs. roadmap" markers everywhere
3. Establish the doc structure for future sprints
4. Tighten CI gates

#### Scope (Files to Touch)

| File | Change |
|------|--------|
| `README.md` | Full rewrite: honest hero, roadmap section, peer comparison |
| `Cargo.toml` (workspace) | Update `keywords` — drop "privacy", add `post-quantum`, `parallel`, `utxo` |
| `crates/*/src/lib.rs` doc comments | Add "(stub)" / "(scaffold)" labels where applicable |
| `docs/GRAND_PLAN.md` | This document (created) |
| `docs/sprints/README.md` | Index linking to grand plan |
| `ROADMAP.md` | Update to reflect grand-plan sprints |
| `BENCHMARKS.md` | Confirm only measured numbers present |
| `.github/workflows/ci.yml` | Add `cargo clippy -- -D warnings`, `cargo doc --no-deps`, `gitleaks` |
| `.github/dependabot.yml` | Enable weekly cargo + npm + actions |

#### Dependencies

None.

#### Tests

```bash
cargo build --workspace --all-features
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo doc --workspace --no-deps
gitleaks detect --source .
```

#### Acceptance Criteria

- [ ] README hero contains *zero* unverifiable claims (no "fastest", no "most secure", no "post-quantum" without "(roadmap)")
- [ ] Every stubbed module's `//!` doc comment ends with `(scaffold — see S{N})`
- [ ] CI green on `clippy -D warnings`
- [ ] `.gitignore` keeps internal docs (PLAN.md, masterplan, etc.) out of git

---

### **S1 — Parallel Transaction Execution**

> **Goal: 1,000+ TPS on single node via Rayon-parallel UTXO validation.**

#### Motivation

UTXO transactions whose input sets are disjoint can be validated *in parallel*. Solana's "Sealevel" runtime is a parallel scheduler for accounts; the UTXO model is naturally even more parallel because each input is consumed at most once.

#### Goals

1. Parallel transaction validation in `apply_block`
2. Dependency graph for ordered execution within a block
3. Benchmark gate: ≥1,000 confirmed TPS on M3 Pro single-node

#### Scope

| File | Change |
|------|--------|
| `crates/zekko-ledger/src/lib.rs` | `validate_and_delta` → split into parallel `validate_txs_parallel` then `apply_serial` |
| `crates/zekko-ledger/src/parallel.rs` (new) | `TxConflictGraph` — builds DAG from input/output sets |
| `crates/zekko-ledger/src/parallel.rs` | `parallel_validate(txs: &[Tx]) -> Vec<Result>` using `rayon::par_iter` |
| `crates/zekko-consensus/src/lib.rs` | Replace serial `apply_block` validation with parallel path |
| `crates/zekko-ledger/Cargo.toml` | Add `rayon = { workspace = true }` |
| `scripts/devnet-tps-probe.py` | Add `--target-tps` flag, sweep up to 2000 |
| `BENCHMARKS.md` | Add S1 results section |

#### Algorithm

```
1. Receive block with N transactions.
2. Build conflict graph G:
   - Node = tx
   - Edge (A→B) if B reads/spends any UTXO produced by A within this block
3. Topological-sort G into "waves" (each wave has no internal edges)
4. For each wave: rayon::par_iter validates all txs in parallel
5. Serial apply: write outputs + remove inputs in topological order
6. Compute new state root
```

#### Dependencies

```toml
rayon = "1.10"  # already in workspace
```

#### Tests

- `tests/parallel_validation.rs` — 1000 disjoint txs validate in parallel, equivalent to serial
- `tests/conflict_graph.rs` — chained tx graph has correct topological order
- Property test: random tx batches → parallel result == serial result
- Benchmark: `cargo bench --bench tps_local` ≥ 1000 TPS

#### Acceptance Criteria

- [ ] Single-node devnet sustains ≥1,000 confirmed TPS @ 256 senders
- [ ] All 163 prior tests still pass
- [ ] No regression in block production latency (<3s/block)
- [ ] Benchmark in `BENCHMARKS.md` with methodology and raw data

---

### **S2 — Real SP1 STARK Integration**

> **Goal: Every block produces a real SP1 STARK proof of state transition.**

#### Motivation

Current `MockProver` is a BLAKE3 digest. To call ourselves "STARK-proven," every block must have a real STARK attached.

#### Goals

1. SP1 RISC-V guest program for UTXO transition verification
2. Wire `sp1_backend::real_impl::Sp1Prover` into production path
3. Async proving off the critical path (proof attaches in block N+K)
4. Proof verification on validator boot
5. Public benchmark: proof size, proving time, verifying time

#### Scope

| File | Change |
|------|--------|
| `programs/blake3-transition/` (existing) | Replace with `programs/utxo-transition/` |
| `programs/utxo-transition/src/main.rs` | Guest program: reads block + prev state root + tx witnesses, asserts state transition, commits new root |
| `programs/utxo-transition/Cargo.toml` | `sp1-zkvm` dependency |
| `scripts/build-sp1-elf.sh` | Updated for new guest |
| `crates/zekko-stark/build.rs` | Detect ELF; set `sp1_elf_present` cfg |
| `crates/zekko-stark/src/lib.rs` | Already has `sp1_backend::real_impl`; verify wired correctly |
| `crates/zekko-stark/src/witness.rs` (new) | `UtxoTransitionWitness` — pre-state proofs + tx witnesses |
| `crates/zekko-consensus/src/lib.rs` | Async prover task: `tokio::spawn(prove_block(N))`; proof attaches at N+K |
| `crates/zekko-types/src/lib.rs` | `BlockHeader.proof_hash` already exists; `proof_height_offset: u8` (K) added |
| `crates/zekko-rpc/src/lib.rs` | `block_proof(height)` RPC method |

#### Statement / Witness Spec

```rust
// Public statement committed by the guest:
struct PublicValues {
    prev_state_root: [u8; 32],
    new_state_root:  [u8; 32],
    block_hash:      [u8; 32],
    height:          u64,
}

// Private witness (committed inside the proof):
struct UtxoTransitionWitness {
    txs:               Vec<Tx>,
    spent_proofs:      Vec<SmtInclusionProof>,  // proves inputs existed in prev_state
    created_outputs:   Vec<UtxoEntry>,
    nonce_invariants:  ValidatorRegistryDelta,
}
```

#### Dependencies

```toml
sp1-sdk = "3.0"  # or latest
sp1-zkvm = "3.0"
```

#### Tests

- `tests/sp1_real_smoke.rs` — `#[ignore]` test, generates real proof end-to-end (`cargo test -- --ignored`)
- `tests/sp1_proof_verifies_in_consensus.rs` — block N's proof, attached at N+K, validates on a fresh node
- Bench: proving time, proof size, verify time documented

#### Acceptance Criteria

- [ ] `cargo build --features sp1-real` succeeds and finds ELF
- [ ] Devnet produces blocks with real SP1 proofs (proof.scheme == "sp1-stark", proof.bytes > 1KB)
- [ ] Fresh node syncs and verifies all proofs
- [ ] `BENCHMARKS.md` includes: proving time per block, proof size, verifying time
- [ ] Documented in `docs/sprints/S2-sp1-real.md`

---

### **S3 — Plonky3 Migration + Recursive Aggregation**

> **Goal: Migrate proving backend to Plonky3 for 10x faster proving + native recursion.**

#### Motivation

SP1 is excellent but resource-heavy. Plonky3 (the Polygon Zero successor) offers:
- Faster proving (uses Mersenne31 / BabyBear fields with vectorization)
- Native recursion (proof-of-proofs without external glue)
- More flexible AIR (Algebraic Intermediate Representation)

Recursive proofs let us aggregate N block proofs into 1 epoch proof — critical for light clients and bridges.

#### Goals

1. Plonky3-backed prover/verifier
2. Recursive aggregator: 32 block proofs → 1 epoch proof
3. Light-client-friendly proof format
4. Proving time < 1s per block

#### Scope

| File | Change |
|------|--------|
| `crates/zekko-stark/src/plonky3_backend.rs` (new) | `Plonky3Prover`, `Plonky3Verifier`, `Plonky3Aggregator` |
| `crates/zekko-stark/Cargo.toml` | `plonky3 = "0.x"`, `plonky3-air`, `plonky3-stark` features |
| `programs/utxo-transition-air/` (new) | Plonky3 AIR for UTXO transition |
| `crates/zekko-stark/src/aggregator.rs` (new) | Recursive aggregation API |
| `crates/zekko-consensus/src/lib.rs` | Switch to Plonky3 by default behind `--features plonky3` |
| `crates/zekko-types/src/lib.rs` | `EpochProof { start_height, end_height, root, proof }` |
| `crates/zekko-rpc/src/lib.rs` | `epoch_proof(epoch_id)` RPC method |

#### Dependencies

```toml
plonky3-field = "0.x"
plonky3-air   = "0.x"
plonky3-uni-stark = "0.x"
plonky3-merkle-tree = "0.x"
```

#### Acceptance Criteria

- [ ] Plonky3 prover produces valid proofs for UTXO transition AIR
- [ ] Proving time < 1s per block on M3 Pro
- [ ] 32 block proofs aggregate into 1 epoch proof < 10s
- [ ] Verifier accepts both individual + aggregate proofs
- [ ] Scheme tag `plonky3-stark` distinct from sp1/mock
- [ ] Side-by-side benchmark (SP1 vs Plonky3) in `BENCHMARKS.md`

---

### **S4 — Post-Quantum Signatures (Phase 1: Hybrid)**

> **Goal: Every transaction signed with BOTH Ed25519 AND ML-DSA (Dilithium-3).**

#### Motivation

Going fully PQ in one shot risks ecosystem breakage. Hybrid scheme:
- Sign with Ed25519 (small, fast, current standard)
- Co-sign with Dilithium-3 (PQ-safe, larger but adequate)
- Verifier requires BOTH valid
- Hostile actor must break BOTH (one classical, one PQ)

This is the same approach NIST is recommending for TLS 1.3 hybrid handshakes.

#### Goals

1. Add Dilithium-3 to `zekko-crypto`
2. New `HybridSignature` type combining Ed25519 + Dilithium
3. Tx envelope supports v1 (Ed25519-only) and v2 (hybrid)
4. Network protocol negotiates highest mutually-supported version
5. Wallet UI shows "PQ-protected" badge

#### Scope

| File | Change |
|------|--------|
| `crates/zekko-crypto/Cargo.toml` | Add `pqcrypto-mldsa = "0.x"` or `pqcrypto-dilithium` |
| `crates/zekko-crypto/src/dilithium.rs` (new) | `DilithiumKeypair`, `DilithiumSignature` |
| `crates/zekko-crypto/src/hybrid.rs` (new) | `HybridKeypair`, `HybridSignature` (Ed25519 + Dilithium) |
| `crates/zekko-crypto/src/lib.rs` | Export new modules |
| `crates/zekko-types/src/lib.rs` | `Signature` enum: `Ed25519 | Hybrid | Dilithium` (versioned) |
| `crates/zekko-types/src/tx.rs` | `Tx.signature: Signature` (instead of bare bytes) |
| `crates/zekko-ledger/src/lib.rs` | `validate_and_delta` honors signature version |
| `crates/zekko-rpc/src/lib.rs` | `devnet_transfer` defaults to hybrid; `devnet_transfer_v1` for legacy |
| `wallets/browser-wallet/` | UI checkbox: "Use post-quantum signatures (hybrid)" |
| `docs/CRYPTO.md` (new) | Document signature scheme versions |

#### Algorithm

```
Sign:
  1. ed25519_sig = Ed25519(msg, ed_sk)
  2. dilithium_sig = Dilithium3(msg, dil_sk)
  3. signature = Hybrid { ed25519_sig, dilithium_sig, ed_pk, dil_pk }

Verify:
  1. Check ed25519_sig with ed_pk → must be valid
  2. Check dilithium_sig with dil_pk → must be valid
  3. Check ed_pk and dil_pk bind to the same address: addr = bech32m(BLAKE3(ed_pk || dil_pk))
  4. Both pass = signature valid
```

#### Address Derivation

```
Old:  addr = bech32m_zk(BLAKE3(ed25519_pk))           // 32-byte payload
New:  addr = bech32m_zk(BLAKE3(ed25519_pk || dil_pk)) // still 32-byte payload, same length
```

Migration: existing Ed25519-only addresses remain valid; new addresses are hybrid.

#### Dependencies

```toml
pqcrypto-mldsa  = "0.x"  # NIST-standardized ML-DSA (was Dilithium)
pqcrypto-traits = "0.x"
```

#### Tests

- `tests/hybrid_sign_verify.rs` — round-trip
- `tests/hybrid_rejects_classical_break.rs` — if Ed25519 part fails, full verify fails
- `tests/hybrid_rejects_pq_break.rs` — if Dilithium part fails, full verify fails
- `tests/address_binding.rs` — wrong key combo doesn't validate against address

#### Acceptance Criteria

- [ ] Hybrid signatures verify end-to-end on devnet
- [ ] Wallet can produce both v1 (Ed25519) and v2 (hybrid) transactions
- [ ] Validators accept both; v2 marked "PQ" in `recent_blocks` RPC
- [ ] Signature size budget: <4KB per tx (Dilithium-3 sig is ~3.3KB)
- [ ] TPS budget: degradation <30% vs S1 baseline
- [ ] Bench in `BENCHMARKS.md`

---

### **S5 — Post-Quantum Signatures (Phase 2: Native)**

> **Goal: Default to Dilithium-only for new accounts; deprecate Ed25519 over 6 months.**

#### Motivation

Hybrid is transitional. Long-term, the Ed25519 portion is dead weight (only protects until Shor-capable QC arrives). Native Dilithium = smaller verifier surface, smaller block sizes (no double-sigs).

#### Goals

1. New address format: `zk1` prefix preserved but version-byte indicates "Dilithium-only"
2. Default wallet generation uses Dilithium-only
3. Validator signature aggregation transitions to PQ scheme

#### Scope

| File | Change |
|------|--------|
| `crates/zekko-crypto/src/address.rs` | Version byte: `0x01 = Ed25519`, `0x02 = Hybrid`, `0x03 = Dilithium-only` |
| `crates/zekko-types/src/lib.rs` | Default `Signature::Dilithium` for new wallets |
| `crates/zekko-consensus/src/lib.rs` | Validator BLS aggregation: investigate **STARK-aggregated Dilithium** (research) or hash-based aggregate sigs (LMS-style); see S5.x research note below |
| `wallets/*` | Show address type to user |

#### Research Note S5.x

Aggregating Dilithium signatures is an open research area. Two paths:
- **Path A:** Use STARKs to prove "I have N valid Dilithium sigs over message M, aggregating to public_keys [...]" → one STARK ~50KB instead of N×3.3KB. Investigate via Plonky3 AIR for Dilithium verify.
- **Path B:** Use a hash-based aggregate signature scheme (e.g., LMS, XMSS-MT or research candidate). PQ-safe but stateful.

Decision deferred to S5 kickoff; spike (1 week) to compare.

#### Acceptance Criteria

- [ ] New wallets default to Dilithium-only
- [ ] All three signature types coexist on chain
- [ ] Validator aggregation working with chosen path (A or B)
- [ ] Per-block overhead from PQ aggregation < 100KB
- [ ] Documented migration path for users in `docs/MIGRATION_PQ.md`

---

### **S6 — Real Threshold Encryption (BLS-DKG)**

> **Goal: Replace `InMemoryCommittee` with a real Distributed Key Generation + threshold decryption scheme.**

#### Motivation

The current encrypted mempool is a non-secure stub. Real front-running resistance requires:
- Validators jointly hold the decryption key (no single party can decrypt)
- Threshold-of-N (e.g., 2f+1 of 3f+1) can decrypt
- A real DKG ceremony establishes shares without trusted dealer

#### Goals

1. BLS-DKG implementation (Pedersen-style)
2. Threshold ElGamal or BFV-based encryption
3. Encrypted txs ordered before decryption (front-running resistance)
4. Re-DKG on validator-set change

#### Scope

| File | Change |
|------|--------|
| `crates/zekko-crypto/src/dkg.rs` (new) | BLS-DKG protocol (Pedersen VSS variant) |
| `crates/zekko-crypto/src/threshold.rs` | Replace `InMemoryCommittee` with `BlsThresholdCommittee` |
| `crates/zekko-mempool/src/lib.rs` | Switch to real threshold path |
| `crates/zekko-consensus/src/lib.rs` | DKG epoch boundary; consensus event triggers re-DKG |
| `crates/zekko-p2p/src/lib.rs` | New gossip topics: `dkg-deals`, `dkg-responses`, `dkg-justifications` |
| `crates/zekko-types/src/lib.rs` | `DkgPhase`, `DkgDeal`, `DkgResponse` types |

#### Algorithm (Pedersen DKG sketch)

```
Phase 1 — Deal:    Each validator i broadcasts (n-1) encrypted shares of secret s_i to peers,
                   plus a polynomial commitment.
Phase 2 — Verify:  Each validator verifies their share against the commitment; broadcasts
                   complaint if invalid.
Phase 3 — Resolve: Complaints adjudicated; bad shares replaced or dealers disqualified.
Phase 4 — Finalize: Group public key = product of all valid dealers' commitment[0].
                    Each validator holds their private share for joint decryption.
```

#### Dependencies

```toml
blst = { workspace = true }  # already present
ark-bls12-381 = "0.x"        # for VSS polynomial arithmetic
```

#### Tests

- `tests/dkg_smoke.rs` — 4-of-7 DKG completes; all parties agree on group PK
- `tests/dkg_complaint.rs` — malicious dealer detected and excluded
- `tests/encrypted_mempool_real.rs` — submit ciphertext, order, threshold-decrypt
- `tests/dkg_redo_on_validator_change.rs` — adding new validator triggers re-DKG

#### Acceptance Criteria

- [ ] DKG completes in < 5s for 100-validator set
- [ ] Threshold decryption (2f+1 shares) succeeds
- [ ] Less than 1/3 validators offline still permits decryption
- [ ] Encrypted mempool flow: submit → propose order → commit order → reveal shares → decrypt → execute
- [ ] No single party can decrypt alone (verified in test)
- [ ] Documented in `docs/sprints/S6-dkg.md`

---

### **S7 — Shielded Transactions v1 (Better than Zcash)**

> **Goal: Private transactions where amounts and parties are hidden, with STARK proofs and NO trusted setup.**

#### Motivation

Zcash uses Sapling/Orchard (Groth16 → Halo2) which require either a multi-party trusted setup ceremony OR Halo2's "no trusted setup but slow." We use STARKs natively — no ceremony, transparent setup, PQ-safe (STARKs are PQ-resistant under quantum-random-oracle model).

#### Goals

1. Shielded UTXO model: notes are hidden until spent
2. Pedersen commitments for amounts (additively homomorphic)
3. STARK range proofs (no Bulletproofs / no Groth16)
4. STARK nullifier-set membership (zk-merkle inclusion)
5. Shielded → transparent atomic swaps
6. Faster proving than Zcash Sapling

#### Scope

| File | Change |
|------|--------|
| `crates/zekko-shielded/` (new crate) | Shielded primitives |
| `crates/zekko-shielded/src/note.rs` | `Note { amount_commitment, value_blinding, owner_addr, nullifier_seed }` |
| `crates/zekko-shielded/src/nullifier.rs` | Nullifier tree (binary Merkle, accumulator) |
| `crates/zekko-shielded/src/range_proof.rs` | STARK range proof (0 ≤ amount < 2^64) |
| `crates/zekko-shielded/src/spend_proof.rs` | STARK: "I know a note with valid Merkle path and nullifier matches" |
| `crates/zekko-shielded/src/output_proof.rs` | STARK: "Output commits to a value in valid range, blinding factors balance" |
| `crates/zekko-types/src/lib.rs` | `ShieldedTx { spends: Vec<SpendDescription>, outputs: Vec<OutputDescription>, value_balance: i128 }` |
| `crates/zekko-ledger/src/lib.rs` | Nullifier set; shielded tx validation |
| `crates/zekko-rpc/src/lib.rs` | `shielded_send`, `shielded_balance`, `shielded_history` |
| `wallets/browser-wallet/` | Shielded address support, send/receive UI |
| `docs/PRIVACY.md` (new) | Threat model, comparison vs Zcash/Tornado |

#### Cryptographic Primitives

```
Commitment:   C(v, r) = v·G + r·H   (Pedersen on Curve25519-ristretto or BLS12-381)
Nullifier:    nf = BLAKE3(note_secret || tree_position)
Membership:   STARK proof that nf was derived from a leaf in current state's nullifier tree
Range:        STARK proof that 0 ≤ v < 2^64 (binary decomposition AIR)
Balance:      Sum(input commitments) - Sum(output commitments) = v_balance·G + 0·H
              (publicly verifiable since blindings cancel)
```

#### Comparison vs Zcash

| Feature | Zcash Sapling/Orchard | Zekko Shielded v1 |
|---------|----------------------|-------------------|
| Trusted setup | Required (Powers of Tau ceremony) | **None (STARK)** |
| Proof system | Groth16 / Halo2 | **Plonky3 STARK** |
| PQ-safe under QROM | No (curve-based) | **Yes** |
| Proving time (typical) | ~1-5s | Target: <1s |
| Proof size | ~200 bytes (Groth16) / ~5KB (Halo2) | ~50KB STARK (acceptable tradeoff) |
| Recursive | Halo2 yes | **Plonky3 native recursion** |

#### Tests

- `tests/shielded_send_receive.rs` — Alice sends 5 ZK to Bob shielded, Bob receives
- `tests/shielded_range_violation.rs` — overflow amount rejected
- `tests/shielded_double_spend.rs` — reusing nullifier rejected
- `tests/shielded_to_transparent.rs` — atomic deshielding
- `tests/shielded_anonymity_set.rs` — observer can't link spend to specific note

#### Acceptance Criteria

- [ ] End-to-end shielded transfer on devnet
- [ ] Proving time < 1s per shielded tx on M3 Pro
- [ ] Anonymity set ≥ 2^20 (1M notes per epoch)
- [ ] Indistinguishability test passes (statistical)
- [ ] `docs/PRIVACY.md` published

---

### **S8 — Shielded Transactions v2 (Recursive + Anonymous Staking)**

> **Goal: Recursive shielded tx batches + private validator staking.**

#### Goals

1. Recursive: 1000 shielded txs → 1 aggregate proof (cheaper L1 cost)
2. Anonymous staking: validators can stake from shielded balance (private stake-weight)
3. Cross-shielded atomic swaps
4. Mobile-friendly proof verification (light client checks aggregate, not individual)

#### Scope (high level)

- `crates/zekko-shielded/src/recursive.rs` — proof aggregation
- `crates/zekko-consensus/src/lib.rs` — stake-weight proofs over commitments (not amounts)
- `crates/zekko-rpc/src/lib.rs` — `shielded_stake`, `shielded_unstake`

#### Acceptance Criteria

- [ ] 1000 shielded txs aggregate into single proof < 30s
- [ ] Anonymous staking validates in consensus
- [ ] Validator can stake shielded balance without revealing amount

---

### **S9 — zkVM Smart Contracts v1**

> **Goal: Rust-native smart contracts compiled to RISC-V, executed and proven in Plonky3 zkVM.**

#### Motivation

L1 without smart contracts = limited use cases. We build a Rust-native zkVM where developers write `#[contract]` Rust functions, compile to RISC-V, deploy as a single proof-carrying artifact.

#### Goals

1. `#[contract]` proc-macro for contract authoring
2. RISC-V compilation pipeline
3. Plonky3-based zkVM runtime
4. Storage model: per-contract `StorageMap<Key, Value>` rooted in SMT
5. Gas metering via zkVM cycle counts
6. Deploy + invoke RPC methods

#### Scope

| File | Change |
|------|--------|
| `crates/zekko-zkvm/src/lib.rs` | Replace scaffold with real VM dispatch |
| `crates/zekko-zkvm/src/runtime.rs` (new) | Plonky3 zkVM execution engine |
| `crates/zekko-zkvm/src/storage.rs` (new) | Contract storage as SMT subtree |
| `crates/zekko-contract-macro/` (new crate) | `#[contract]` proc-macro |
| `crates/zekko-contract-sdk/` (new crate) | User-facing SDK for contract devs |
| `examples/contracts/erc20-like/` (new) | Token contract example |
| `examples/contracts/voting/` (new) | Voting contract example |
| `crates/zekko-rpc/src/lib.rs` | `deploy_contract`, `call_contract`, `query_contract` |
| `crates/zekko-types/src/lib.rs` | `ContractTx`, `ContractCallTx` |
| `docs/CONTRACTS.md` (new) | Developer guide |

#### Contract Example

```rust
use zekko_contract_sdk::prelude::*;

#[contract]
mod token {
    use super::*;
    storage! {
        balances: Map<Address, u128>,
        total_supply: u128,
    }

    #[init]
    fn init(initial_supply: u128) {
        storage::balances.insert(msg_sender(), initial_supply);
        storage::total_supply.set(initial_supply);
    }

    #[call]
    fn transfer(to: Address, amount: u128) -> Result<()> {
        let sender = msg_sender();
        let from_bal = storage::balances.get(sender).unwrap_or(0);
        require!(from_bal >= amount, "insufficient balance");
        storage::balances.insert(sender, from_bal - amount);
        storage::balances.entry(to).or_insert(0) += amount;
        emit!(Transfer { from: sender, to, amount });
        Ok(())
    }

    #[view]
    fn balance_of(addr: Address) -> u128 {
        storage::balances.get(addr).unwrap_or(0)
    }
}
```

#### Acceptance Criteria

- [ ] `cargo zekko deploy` end-to-end with example contract
- [ ] Token contract works: init, transfer, balance query
- [ ] Gas metering correct (deterministic cycle count)
- [ ] Proof of contract execution verifiable
- [ ] Documented in `docs/CONTRACTS.md` with examples

---

### **S10 — Turbine-Style Block Propagation**

> **Goal: Solana-style erasure-coded block fanout for sub-second propagation to 1000+ validators.**

#### Motivation

GossipSub is fine for 7 validators. For 1000+, we need:
- Reed-Solomon erasure coding (block split into N shreds, K-of-N reconstruct)
- Tree-based fanout (leader → 256 first-level → ... → all)
- Bandwidth scales O(log N) per validator

#### Goals

1. Block sharding into "shreds" (Solana terminology)
2. Reed-Solomon FEC encoding (e.g., 32 data + 32 parity = 64 shreds)
3. Validator tree shuffled per slot (sybil resistance)
4. Reconstruction with any K shreds

#### Scope

| File | Change |
|------|--------|
| `crates/zekko-p2p/src/turbine.rs` (new) | Shred propagation, tree shuffling |
| `crates/zekko-p2p/src/fec.rs` (new) | Reed-Solomon encoder/decoder (use `reed-solomon-erasure` crate) |
| `crates/zekko-types/src/shred.rs` (new) | `Shred { block_hash, index, total, data, signature }` |
| `crates/zekko-consensus/src/lib.rs` | Replace `broadcast(block)` with `propagate_shreds(block)` |

#### Dependencies

```toml
reed-solomon-erasure = "6"
```

#### Acceptance Criteria

- [ ] 100-node devnet: block propagation < 400ms at p99
- [ ] 25% node loss tolerated (still reconstructs)
- [ ] Bandwidth per node grows O(log N) confirmed in load test

---

### **S11 — QUIC Transport**

> **Goal: Replace TCP+Noise with QUIC for faster handshakes, multiplexing, and connection migration.**

#### Goals

1. libp2p QUIC transport (or `quinn`-direct)
2. 0-RTT handshake for known peers
3. Stream multiplexing without head-of-line blocking

#### Scope

- `crates/zekko-p2p/src/libp2p_backend.rs` — add `tcp + quic` dual transport
- `crates/zekko-p2p/Cargo.toml` — `libp2p-quic = "0.x"` feature

#### Acceptance Criteria

- [ ] QUIC + TCP both work; nodes negotiate best
- [ ] Connection latency: p50 < 50ms inter-region (vs TCP+Noise p50 typical 200ms)

---

### **S12 — Performance Pass 2 (10K+ TPS)**

> **Goal: Hit Solana-grade throughput on real testnet.**

#### Goals

1. Gulf-Stream-style mempool: push txs to upcoming leaders, not random validators
2. Optimistic execution: validators speculatively execute while consensus runs
3. Account dependency graph for parallel execution at fine grain
4. Compiled hot paths (PGO + LTO)
5. Pipelined consensus stages

#### Scope (multiple files)

- `crates/zekko-mempool/src/gulf_stream.rs` (new)
- `crates/zekko-consensus/src/pipeline.rs` (new)
- `crates/zekko-consensus/src/optimistic.rs` (new)
- `Cargo.toml` — release profile: `lto = "fat"`, `codegen-units = 1`, PGO scripts

#### Acceptance Criteria

- [ ] 10K+ confirmed TPS on geo-distributed testnet (10 nodes, 4 regions)
- [ ] Block time stays ≤ 1s
- [ ] No regression in any test
- [ ] Bench in `BENCHMARKS.md`

---

### **S13 — Light Client + Cross-Chain Bridges**

> **Goal: Trust-minimized bridges to Ethereum, Bitcoin, Solana via STARK proof verification on each chain.**

#### Goals

1. Mobile light client: verifies epoch proofs, follows chain in < 10MB state
2. Ethereum bridge: Zekko STARK proof verified by an on-chain Solidity verifier
3. Bitcoin bridge: BitVM-style optimistic with STARK fraud proofs
4. Solana bridge: Zekko STARK proof verified by a Solana program

#### Scope (large; split into S13a/b/c if needed)

- `crates/zekko-light-client/` (new)
- `bridges/ethereum/` (Solidity STARK verifier)
- `bridges/bitcoin/` (BitVM scripts)
- `bridges/solana/` (Solana program for verification)

#### Acceptance Criteria

- [ ] Mobile light client app installable, follows chain
- [ ] Ethereum bridge: mint wrapped ZK on Ethereum, redeem back
- [ ] Documented in `docs/BRIDGES.md`

---

### **S14 — Mobile SDK + Hardware Wallets**

> **Goal: Real wallets on iOS/Android + Ledger Dilithium app.**

#### Scope

- `sdks/react-native/` — JS bindings via FFI
- `sdks/swift/` — iOS native
- `sdks/kotlin/` — Android native
- `hardware/ledger-app/` — Ledger BOLOS app with Dilithium

#### Acceptance Criteria

- [ ] iOS + Android apps in alpha
- [ ] Ledger Nano S+/X support
- [ ] Hardware wallet signs Dilithium transactions

---

### **S15 — Public Testnet (6-month soak)**

> **Goal: Run a public testnet with 100+ external validators for ≥6 months before mainnet.**

#### Scope

- `testnet/genesis.json`
- `testnet/validators-onboarding.md`
- `testnet/faucet/` (production-grade)
- Chaos engineering: planned outages, DDoS drills
- Bug bounty live ($25K – $250K range)

#### Acceptance Criteria

- [ ] 100+ external validators
- [ ] Zero consensus failures > 1 hour
- [ ] 6 months uptime ≥ 99.5%
- [ ] All critical bugs fixed before mainnet

---

### **S16 — Security Audit + Hardening** *(parallel to S15)*

> **Goal: Two independent professional audits + Immunefi bug bounty live.**

#### Scope

- Engage 2 of: Trail of Bits, Zellic, Spearbit, Halborn, Veridise
- Scope: consensus, ledger, crypto, zkVM, shielded
- Budget: $150K – $500K total
- Immunefi: $100K – $1M bounty

#### Acceptance Criteria

- [ ] Two clean audit reports
- [ ] All Critical/High findings closed
- [ ] All Medium findings closed or accepted-risk documented
- [ ] Immunefi live for 60+ days before mainnet
- [ ] Documented in `docs/AUDITS.md`

---

### **S17 — Mainnet Genesis**

> **Goal: Launch.**

#### Scope

- `mainnet/genesis.json`
- Token Generation Event (if applicable)
- Validator onboarding (initial set: ~50)
- Marketing campaign
- CEX listings prep

#### Acceptance Criteria

- [ ] Mainnet block 0 produced
- [ ] First user tx confirmed
- [ ] No critical incidents in first 30 days

---

## 4. Cross-Cutting Concerns (Every Sprint)

### 4.1 Code Quality Gate

Every PR must:
- Pass `cargo fmt --check`
- Pass `cargo clippy --all-targets -- -D warnings`
- Pass `cargo test --workspace`
- Pass `cargo doc --no-deps`
- Pass `cargo audit` (zero high/critical CVEs)
- Have ≥1 reviewer approval
- Update changelog if user-visible

### 4.2 Performance Regression Gate

Every sprint runs `scripts/devnet-tps-probe.py` and `cargo bench`; results stored in `BENCHMARKS.md`. Any >10% regression must be justified or reverted.

### 4.3 Documentation Gate

Each sprint produces:
- `docs/sprints/S{N}-{name}.md` — completion report
- Updates to relevant `docs/*.md` user-facing docs
- Updates to `CHANGELOG.md`

### 4.4 Security Gate

Every sprint includes:
- Threat-model paragraph in the completion report
- `cargo geiger` confirms 0 unsafe blocks (or documents new ones)
- `gitleaks` clean

### 4.5 Test Coverage Gate

- Unit tests: every public function
- Integration tests: every cross-crate interaction
- Property tests: every invariant (money conservation, signature soundness, etc.)
- Smoke tests: every CLI / RPC method
- Coverage target: ≥80% lines (via `cargo tarpaulin`)

---

## 5. Repository Conventions

### 5.1 Branching

- `main` — always green, deployable to devnet
- `develop` — integration branch (optional; only if team > 3)
- `feat/S{N}-{short-name}` — sprint feature branches
- `fix/{issue-id}` — bug fixes
- `chore/{topic}` — refactors, docs, infra

### 5.2 Commit Messages

```
<type>(<scope>): <short summary>

<body — what / why>

<footer — issue refs, breaking changes>
```

Types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`, `ci`.

### 5.3 PR Template

Every PR includes:
- Linked sprint number (e.g., "Part of S2")
- Acceptance criteria checklist
- Test plan
- Performance impact statement
- Documentation updates

### 5.4 File Layout Standard

```
crates/
  zekko-<name>/
    src/
      lib.rs        # public API + brief docs
      <topic>.rs    # one file per concept
    tests/          # integration tests
    benches/        # criterion benchmarks
    Cargo.toml
programs/             # SP1 / Plonky3 guest programs
  utxo-transition/
  shielded-spend/
  contract-vm/
docs/
  GRAND_PLAN.md     # this file
  sprints/
    S00-foundation.md
    S01-parallel-execution.md
    ...
  reports/          # validation reports per sprint
scripts/            # devnet, benchmark, build helpers
wallets/            # browser-wallet, faucet UI
explorer/           # block explorer
bridges/            # cross-chain bridges (S13+)
sdks/               # client SDKs (S14)
hardware/           # hardware wallet apps (S14)
testnet/            # public testnet config (S15)
mainnet/            # mainnet config (S17)
```

### 5.5 Crate Versioning

- All workspace crates share `workspace.package.version`
- Pre-1.0 (now): bump minor on every released sprint
- Each released sprint produces a git tag: `v0.<sprint_number>.0`

---

## 6. Anti-patterns (Reject in Review)

- ❌ `unwrap()` / `expect()` in production paths (tests OK)
- ❌ `unsafe` blocks without `// SAFETY:` justification
- ❌ Floating-point arithmetic in consensus / ledger
- ❌ Wall-clock timestamps without ordered monotonic fallback
- ❌ `println!` / `dbg!` in shipped code (use `tracing::*`)
- ❌ Hardcoded "TODO" / "FIXME" without linked issue
- ❌ Heap-only data structures in hot paths (prefer stack / arena)
- ❌ New panics introduced without explicit `Result` decision
- ❌ Marketing-language claims in code comments ("best", "fastest", "secure")
- ❌ Skipping benchmarks for performance-sensitive changes

---

## 7. Glossary (For New Engineers)

| Term | Definition |
|------|-----------|
| **AIR** | Algebraic Intermediate Representation — Plonky3 circuit definition |
| **BLS** | Boneh-Lynn-Shacham signature scheme (curve BLS12-381) |
| **DKG** | Distributed Key Generation — protocol for jointly creating keys without a trusted dealer |
| **Dilithium / ML-DSA** | NIST-standardized PQ-safe lattice signature scheme |
| **Halo2** | Recursive SNARK from Zcash team (used in Orchard) |
| **PQ** | Post-Quantum — resistant to Shor's algorithm on a sufficiently large QC |
| **Plonky3** | Polygon Zero's STARK/SNARK framework with native recursion |
| **Shred** | Solana terminology for an erasure-coded fragment of a block |
| **SMT** | Sparse Merkle Tree — key/value commitment with O(log n) inclusion proofs |
| **SP1** | Succinct Labs' RISC-V zkVM (STARK-based) |
| **STARK** | Scalable Transparent ARgument of Knowledge — no trusted setup, PQ-safe under QROM |
| **Turbine** | Solana's tree-based block propagation protocol |
| **UTXO** | Unspent Transaction Output — Bitcoin/Zcash-style ledger model |
| **zkVM** | Zero-Knowledge Virtual Machine — VM whose execution can be proven succinctly |

---

## 8. How To Use This Document

### For Core Engineers

1. Pick the *next* unstarted sprint
2. Read the entire sprint section + all linked references
3. Create branch `feat/S{N}-{short-name}`
4. Implement against the "Scope" table and "Acceptance Criteria"
5. Write tests *first* per "Tests" section
6. Open PR linked to this document's anchor
7. After merge, write `docs/sprints/S{N}-{name}.md` completion report

### For Dev Agents (AI assistants)

1. Read this entire document before any code generation
2. Follow the "Scope" table — every listed file must be touched
3. Use exact module names, crate names, and type names as specified
4. Generate tests per the "Tests" section before generating implementation
5. Run all "Cross-Cutting Concerns" gates after implementation
6. Report acceptance criteria status in the PR description

### For Grant Reviewers

- Section 0 is the vision
- Section 2 is the sprint map (timeline)
- Each sprint section is a fundable milestone
- Section 4 is the quality bar
- This document is updated quarterly

---

## 9. Risk Register (Top Risks)

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Plonky3 API churn (S3) | Medium | Medium | Pin version; mirror upstream changes monthly |
| Dilithium signature size kills mobile UX (S4-S5) | Medium | High | Aggressive STARK aggregation in S5.x |
| BLS-DKG complexity blows S6 timeline | High | Medium | Buy 2-week buffer; consider Aleo's DKG impl as reference |
| Shielded performance worse than Zcash (S7) | Medium | High | Use Plonky3 recursion; parallel proving |
| zkVM gas metering bugs (S9) | High | High | Two independent gas-counting tests; differential fuzzing |
| Auditor finds critical issue post-Mainnet (S17) | Low | Catastrophic | S15-S16 dual audits; 6-month testnet soak |
| Solo / small team burns out | High | High | Strict 18-month runway target; hire by S6 |

---

## 10. Sprint Status Tracker

| Sprint | Status | Branch | PRs | Owner | ETA |
|--------|--------|--------|-----|-------|-----|
| S0 — Foundation Honesty | 🟡 In progress | `feat/s0-foundation` | — | core | 2026-05-25 |
| S1 — Parallel Execution | ⚪ Not started | — | — | — | — |
| S2 — SP1 Real | ⚪ Not started | — | — | — | — |
| S3 — Plonky3 Migration | ⚪ Not started | — | — | — | — |
| S4 — PQ Hybrid Sigs | ⚪ Not started | — | — | — | — |
| S5 — PQ Native Sigs | ⚪ Not started | — | — | — | — |
| S6 — Real Threshold Enc | ⚪ Not started | — | — | — | — |
| S7 — Shielded v1 | ⚪ Not started | — | — | — | — |
| S8 — Shielded v2 | ⚪ Not started | — | — | — | — |
| S9 — zkVM Contracts | ⚪ Not started | — | — | — | — |
| S10 — Turbine | ⚪ Not started | — | — | — | — |
| S11 — QUIC | ⚪ Not started | — | — | — | — |
| S12 — Perf Pass 2 | ⚪ Not started | — | — | — | — |
| S13 — Light Client + Bridges | ⚪ Not started | — | — | — | — |
| S14 — Mobile + HW Wallets | ⚪ Not started | — | — | — | — |
| S15 — Public Testnet | ⚪ Not started | — | — | — | — |
| S16 — Audits | ⚪ Not started | — | — | — | — |
| S17 — Mainnet | ⚪ Not started | — | — | — | — |

Legend: ✅ Done · 🟢 Merged · 🟡 In progress · 🔴 Blocked · ⚪ Not started

---

## 11. References & Further Reading

- **Plonky3** — https://github.com/Plonky3/Plonky3
- **SP1** — https://github.com/succinctlabs/sp1
- **ML-DSA (NIST FIPS 204)** — https://csrc.nist.gov/pubs/fips/204/final
- **Tendermint BFT** — Buchman & Kwon 2018
- **Zcash Sapling spec** — https://zips.z.cash/protocol/sapling.pdf
- **Solana Turbine** — Anatoly Yakovenko blog series
- **BitVM** — Robin Linus 2023
- **NIST Post-Quantum Standardization** — https://csrc.nist.gov/projects/post-quantum-cryptography

---

*This is a living document. Edit via PR. Update the Status Tracker on every sprint kickoff and merge. Review the entire plan quarterly.*
