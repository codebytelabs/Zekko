When Can You Actually Launch Things?
Milestone	Sprint Needed	Rough Timeline*	What "Launch" Means
Devnet testing (internal team)	S3-S4	Now + 2-4 sprints	3-5 nodes on a laptop. Submit txs, restart nodes, check recovery.
Private beta (friends, developers)	S6	Now + 6-8 sprints	10-node persistent devnet. Others can run a node and connect. Real transactions, no money.
Public testnet (incentivized)	v0.4.0 (Phase 2 close)	Now + 12-16 sprints	Open to public. Token has test value (faucet). Bug bounties. EVM contracts work.
Production mainnet	v1.0.0	Now + 24-30 sprints	Real money. Immutable. 3 audits passed.
*Assuming 2-week sprints = ~36 months total from S0 to mainnet per the plan.




Here's your maturity roadmap mapped to sprints, with where you are today and what actually works right now.

---

## Where You Are Today: **S2 Complete → S3 In Progress**

You just closed **S2 (Mempool & Transaction Flow)**. The code compiles, 75+ tests pass, and a single-node devnet smoke test works end-to-end. But the network layer is still a local in-process stub — not real libp2p.

---

## Sprint → Maturity Mapping

| Sprint | Theme | Maturity Level | What It Means for You |
|--------|-------|---------------|----------------------|
| **S0** | Foundation | **Repo exists** | Code compiles. 14 crates. Monetary policy math is correct. You can run unit tests. Not a network. |
| **S1** | Persistence, RPC, Brand | **Single-node simulator** | You have a JSON-RPC API, a redb ledger, and CLI tools. You can query state locally. Still no real networking. |
| **S2** | Mempool & Transaction Flow | **Single-node devnet ready** ✅ | **YOU ARE HERE.** Real transactions flow: submit via RPC → mempool → block production → UTXO query. But P2P is a fake in-process channel. |
| **S3** | P2P Layer (real) | **Local multi-node devnet** | Replace fake network with libp2p gossipsub. 3+ nodes can talk on localhost. This is the "friends & family" stage. |
| **S4** | Consensus hardening | **Adversarial local net** | Fork choice, slashing, validator changes. You can test malicious nodes locally. |
| **S5** | STARK prover (SP1) | **Provable blocks** | Blocks generate STARK proofs. Verification < 100ms. Still local/testnet. |
| **S6** | Devnet bring-up | **Persistent 10-node devnet** | A real, always-on internal devnet with metrics and chaos testing. This is your first "always running" network. |
| **S7** | Encrypted mempool v0 | **Privacy alpha** | Transactions are encrypted in mempool. Threshold decryption works. |
| **S8** | Slashing + staking | **Economic security** | Validators can stake, get slashed for misbehavior. Real money-like incentives. |
| **S9** | Block proof aggregation | **Checkpointing** | Recursive proofs for periodic checkpoints. Light clients possible. |
| **S10** | Hardening & 50-node gate | **Phase 1 complete** | 72-hour stable run with 50 nodes, zero invalid blocks. Ready to open to wider testers. |

---

## Release Train → Product Milestones

| Version | Sprint Gate | What You Can Do |
|---------|-------------|-----------------|
| **v0.1.0** | S0 close | Download and compile. Run tests. Not a network. |
| **v0.2.0** | **Phase 1 close (S10)** | **Internal devnet** — 10-50 nodes, real transactions, CLI wallet, block explorer (basic). Invite-only. Developers can build on it. |
| **v0.3.0** | S7+ | **Privacy features** — encrypted mempool, zkVM contracts alpha. Audiences: privacy researchers, early DeFi builders. |
| **v0.4.0** | **Phase 2 close** | **Public testnet** — incentivized, open to anyone. EVM rollup works. You run a bug bounty. Token has no real value yet (or testnet-only). |
| **v0.9.0** | Post-audit | **Release candidate** — 3 security firms cleared, genesis simulated, external signoff. You announce a mainnet date. |
| **v1.0.0** | Mainnet | **Production** — Fair-launch genesis block. Real value at risk. Immutable monetary policy live. |

---

## What Works Right Now (S2 Snapshot)

**You can do this today:**
- Compile the full workspace (`cargo build --workspace`)
- Run 75+ passing tests including integration tests
- Start a single node with `zekko-node run --devnet`
- Submit a transaction via `zekko-cli send --rpc http://localhost:26657`
- Watch it get mined into a block
- Query the UTXO via RPC to confirm it exists

**What's still fake:**
- **Networking:** `InProcessNetwork` is just a Rust channel — not libp2p. Nodes can't discover each other on the internet.
- **Consensus:** Single validator only. Multi-round timeouts work in unit tests but not battle-tested with real latency.
- **Persistence:** In-memory by default. The redb backend exists but isn't wired to the node binary yet.
- **Security:** No slashing, no staking, no economic attack resistance.
- **Privacy:** Mempool is plaintext. No encryption yet.

---

## When Can You Actually Launch Things?

| Milestone | Sprint Needed | Rough Timeline* | What "Launch" Means |
|-----------|--------------|-----------------|---------------------|
| **Devnet testing** (internal team) | **S3-S4** | Now + 2-4 sprints | 3-5 nodes on a laptop. Submit txs, restart nodes, check recovery. |
| **Private beta** (friends, developers) | **S6** | Now + 6-8 sprints | 10-node persistent devnet. Others can run a node and connect. Real transactions, no money. |
| **Public testnet** (incentivized) | **v0.4.0 (Phase 2 close)** | Now + 12-16 sprints | Open to public. Token has test value (faucet). Bug bounties. EVM contracts work. |
| **Production mainnet** | **v1.0.0** | Now + 24-30 sprints | Real money. Immutable. 3 audits passed. |

*\*Assuming 2-week sprints = ~36 months total from S0 to mainnet per the plan.*

---

## The Punchline

Right now you have a **single-node blockchain that can process real transactions correctly**. That's genuinely impressive for S2 — most projects at this stage are still fighting compiler errors.

**S3 (what you're starting)** is the inflection point: you go from "works on my machine" to "works on three machines talking to each other." That's when you can start calling it a "devnet" instead of a "simulator."

Want me to start on S3 (real libp2p gossipsub) so you can run multi-node tests locally?