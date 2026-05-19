# Zekko Sprint Index

This folder holds **completion reports** for each grand-plan sprint. The authoritative *specifications* live in [`../GRAND_PLAN.md`](../GRAND_PLAN.md).

## Lifecycle

1. Engineer reads sprint spec in `GRAND_PLAN.md` (e.g., section "S2 — Real SP1 STARK Integration")
2. Engineer creates branch `feat/s{N}-{name}`
3. Engineer implements against the spec's "Scope" + "Acceptance Criteria"
4. Engineer opens PR with the sprint completion report drafted as `docs/sprints/S{NN}-{name}.md`
5. On merge, this index is updated, status tracker in `GRAND_PLAN.md` flips to ✅, and a git tag `v0.{N}.0` is cut

## Sprint Status

| Sprint | Title | Spec | Report | Status |
|--------|-------|------|--------|--------|
| S0 | Foundation Honesty | [spec](../GRAND_PLAN.md#s0--foundation-honesty) | [report](S0-completion.md) | ✅ Merged |
| S1 | Parallel Transaction Execution | [spec](../GRAND_PLAN.md#s1--parallel-transaction-execution) | [report](S1-completion.md) | ✅ Merged |
| S2 | Real SP1 STARK Integration | [spec](../GRAND_PLAN.md#s2--real-sp1-stark-integration) | [report](S2-completion.md) | ✅ Merged |
| S3 | Plonky3 Migration + Recursive Aggregation | [spec](../GRAND_PLAN.md#s3--plonky3-migration--recursive-aggregation) | [report](S3-completion.md) | ✅ Merged |
| S4 | Post-Quantum Signatures (Phase 1: Hybrid) | [spec](../GRAND_PLAN.md#s4--post-quantum-signatures-phase-1-hybrid) | [report](S4-completion.md) | ✅ Merged |
| S5 | Post-Quantum Signatures (Phase 2: Native) | [spec](../GRAND_PLAN.md#s5--post-quantum-signatures-phase-2-native) | [report](S5-completion.md) | ✅ Merged |
| S6 | Real Threshold Encryption (BLS-DKG) | [spec](../GRAND_PLAN.md#s6--real-threshold-encryption-bls-dkg) | [report](S6-completion.md) | ✅ Merged |
| S7 | Shielded Transactions v1 | [spec](../GRAND_PLAN.md#s7--shielded-transactions-v1-better-than-zcash) | [report](S7-completion.md) | ✅ Merged |
| S8 | Shielded Transactions v2 | [spec](../GRAND_PLAN.md#s8--shielded-transactions-v2-recursive--anonymous-staking) | [report](S8-completion.md) | ✅ Merged |
| S9 | zkVM Smart Contracts v1 | [spec](../GRAND_PLAN.md#s9--zkvm-smart-contracts-v1) | [report](S9-completion.md) | ✅ Merged |
| S10 | Turbine-Style Block Propagation | [spec](../GRAND_PLAN.md#s10--turbine-style-block-propagation) | [report](S10-completion.md) | ✅ Merged |
| S11 | QUIC Transport | [spec](../GRAND_PLAN.md#s11--quic-transport) | [report](S11-completion.md) | ✅ Merged |
| S12 | Performance Pass 2 (10K+ TPS) | [spec](../GRAND_PLAN.md#s12--performance-pass-2-10k-tps) | [report](S12-completion.md) | ✅ Merged |
| S13 | Light Client + Cross-Chain Bridges | [spec](../GRAND_PLAN.md#s13--light-client--cross-chain-bridges) | [report](S13-completion.md) | ✅ Merged |
| S14 | Mobile SDK + Hardware Wallets | [spec](../GRAND_PLAN.md#s14--mobile-sdk--hardware-wallets) | [report](S14-completion.md) | ✅ Merged |
| S15 | Public Testnet (6-month soak) | [spec](../GRAND_PLAN.md#s15--public-testnet-6-month-soak) | [report](S15-completion.md) | ✅ Merged |
| S16 | Security Audit + Hardening | [spec](../GRAND_PLAN.md#s16--security-audit--hardening-parallel-to-s15) | [report](S16-completion.md) | ✅ Merged |
| S17 | Mainnet Genesis | [spec](../GRAND_PLAN.md#s17--mainnet-genesis) | [report](S17-completion.md) | ✅ Merged |

Legend: ✅ Merged · 🟡 In progress · 🔴 Blocked · ⚪ Not started

## Completion Report Template

When a sprint merges, fill in:

```markdown
# S{NN} — {Title} — Completion Report

> **Merged:** YYYY-MM-DD · **PRs:** #xxx, #yyy · **Lead:** @handle · **Reviewer(s):** @handle

## Goals Recap
(Paste the "Goals" section from `GRAND_PLAN.md` verbatim.)

## What Shipped
- Bullet list of merged changes with file references

## Acceptance Criteria — Final Status
- [x] Criterion 1 — evidence: …
- [x] Criterion 2 — evidence: …
- [ ] Criterion N — deferred to S{X} because …

## Benchmark Results
| Metric | Pre-sprint | Post-sprint | Delta |
|--------|-----------|-------------|-------|

## Threat-Model Notes
(One paragraph: what new attack surface was added? How is it mitigated?)

## Known Issues / Followups
- Issue #zzz — to be addressed in S{N+1}

## Doc / Spec Updates
- `docs/foo.md` updated
- `BENCHMARKS.md` appended
- `CHANGELOG.md` appended
```
