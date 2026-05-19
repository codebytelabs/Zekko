# Zekko Financial Model — R14

> **Version:** R14-v1.0 · **Date:** 2026-05-18 · **Next update:** After seed term sheet (Month 9)

---

## 1. Monthly Burn Rate

**Post-grant operating model (Months 1–18):**

| Line Item | Monthly | Annual | Notes |
|-----------|---------|--------|-------|
| Founder salary | $0 | $0 | Founder takes $0 until seed closes or mainnet revenue |
| STARK / ZK engineer | $20,000 | $240,000 | Hire Month 2; full-time Plonky3 specialist |
| Networking engineer | $18,000 | $216,000 | Hire Month 4; libp2p / QUIC / distributed systems |
| Apps / wallet engineer | $12,000 | $144,000 | Hire Month 6; contractor or FTE |
| Formal methods researcher | $10,000 | $120,000 | Part-time academic; $120K = 0.5 FTE at $240K |
| Infrastructure + CI | $2,000 | $24,000 | AWS, GitHub Actions, Docker Hub, monitoring |
| Dev-agent subscriptions | $3,000 | $36,000 | Cascade / Claude / Codex API + agent compute |
| Legal + compliance | $3,000 | $36,000 | Entity formation, grant compliance, IP review |
| Travel / conferences | $2,000 | $24,000 | 6 conferences/year × $4K average |
| **Total monthly burn** | **~$60,000** | **~$720,000** | |

**Hiring ramp (realistic):**
- Months 1–2: Founder + agent only → **~$10K/mo**
- Months 3–4: + STARK engineer → **~$35K/mo**
- Months 5–6: + networking engineer → **~$55K/mo**
- Months 7–12: + apps engineer + formal methods → **~$60K/mo**
- Months 13–18: Team stable at 3 FTE + 1 part-time + agent → **~$60K/mo**

---

## 2. Runway on $2M Grants

| Scenario | Avg Monthly Burn | Runway | End Date |
|----------|-----------------|--------|----------|
| Conservative (slow hire) | $45K | 44 months | Oct 2029 |
| Base case (ramp above) | $55K | 36 months | May 2029 |
| Aggressive (fast hire + bonuses) | $70K | 28 months | Sep 2028 |
| **Realistic target** | **$55–60K** | **33–36 months** | **Mid-2029** |

**Important:** The 18-month runway figure in the pitch deck assumes we *increase* burn as we scale, but also that we raise seed at Month 9. The $2M grants are bridge capital, not permanent funding.

---

## 3. Seed Round Timeline

| Event | Month | Trigger |
|-------|-------|---------|
| Seed outreach begins | Month 3 | R1 + R2 shipped (real STARK + wired DKG) |
| Seed data room ready | Month 6 | R4 shipped (shielded ZK proofs) + demo video |
| Seed term sheet target | Month 9 | Public testnet live with 30+ validators |
| Seed close target | Month 10 | Audit complete, no Critical/High findings |

**Seed terms:**
- **Amount:** $5–10M
- **Instrument:** Equity or SAFE (preferred: SAFE with cap to keep structure simple)
- **Valuation target:** $30–50M pre-money (based on technical milestones, not revenue)
- **Use of funds:** Extend runway to Month 24, security audit ($300K), testnet incentives ($200K), team expansion to 6 FTEs

---

## 4. Revenue Projections

Revenue begins at mainnet (Month 16). Three scenarios:

### Assumptions

| Parameter | Conservative | Base | Optimistic |
|-----------|--------------|------|------------|
| Mainnet launch | Month 18 | Month 16 | Month 14 |
| Avg TPS (steady state) | 500 | 2,000 | 8,000 |
| Avg fee/tx | $0.005 | $0.003 | $0.001 |
| Network utilization | 3% | 8% | 20% |
| Prover market fee | 0.05% | 0.10% | 0.15% |
| Enterprise contracts (annual) | $200K | $1M | $3M |

### Year 1 Revenue (Months 16–27)

| Stream | Conservative | Base | Optimistic |
|--------|--------------|------|------------|
| Gas fees | $237K | $1.26M | $5.05M |
| Prover market | $50K | $300K | $1.5M |
| Enterprise licensing | $200K | $1.0M | $3.0M |
| **Total Year 1** | **$487K** | **$2.56M** | **$9.55M** |

### Year 2 Revenue (Months 28–39)

| Stream | Conservative | Base | Optimistic |
|--------|--------------|------|------------|
| Gas fees | $950K | $5.05M | $20.2M |
| Prover market | $200K | $1.2M | $6.0M |
| Enterprise licensing | $500K | $2.5M | $7.5M |
| **Total Year 2** | **$1.65M** | **$8.75M** | **$33.7M** |

### Year 3 Revenue (Months 40–51)

| Stream | Conservative | Base | Optimistic |
|--------|--------------|------|------------|
| Gas fees | $2.85M | $15.1M | $60.5M |
| Prover market | $600K | $3.6M | $18.0M |
| Enterprise licensing | $1.0M | $5.0M | $15.0M |
| **Total Year 3** | **$4.45M** | **$23.7M** | **$93.5M** |

**Notes:**
- Gas fee revenue = TPS × fee/tx × 86,400 s/day × 365 days × utilization.
- Prover market revenue = estimated STARK proof generation volume × fee rate.
- Enterprise licensing is highly uncertain; base case assumes 2–3 pilot contracts.

---

## 5. Cash Flow Projection (Base Case)

| Quarter | Inflow | Outflow | Net | Cumulative |
|---------|--------|---------|-----|------------|
| Q1 2026 (M1–3) | $200K (first grant) | $30K | +$170K | $170K |
| Q2 2026 (M4–6) | $400K (grants) | $120K | +$280K | $450K |
| Q3 2026 (M7–9) | $600K (grants) | $180K | +$420K | $870K |
| Q4 2026 (M10–12) | $800K (grants) | $180K | +$620K | $1.49M |
| Q1 2027 (M13–15) | $0 | $180K | -$180K | $1.31M |
| Q2 2027 (M16–18) | $5M (seed) | $180K | +$4.82M | $6.13M |
| Q3 2027 (M19–21) | $200K (revenue) | $300K | -$100K | $6.03M |
| Q4 2027 (M22–24) | $500K (revenue) | $350K | +$150K | $6.18M |

**Key inflection:** Seed closes at Month 10, extending runway and funding mainnet launch.

---

## 6. Unit Economics

### Gas Fee Unit Economics (Mainnet Steady State)

| Metric | Value |
|--------|-------|
| Target block time | 500 ms |
| Target block size | 1,000 tx |
| Base fee per tx | $0.001–$0.005 |
| Revenue per block (base) | $1–$5 |
| Revenue per day (base, 100% load) | $172K–$864K |
| Revenue per day (8% load, base case) | $13.8K–$69K |

### Prover Market Unit Economics

| Metric | Value |
|--------|-------|
| Cost to generate 1 STARK proof (cloud) | ~$0.01–$0.05 |
| Market price per proof | ~$0.02–$0.10 |
| Chain fee (0.1%) | ~$0.00002–$0.00010 |
| Daily proof volume (10K TPS, 1K tx/block) | ~17K proofs/day |
| Chain revenue from prover market (base) | ~$1.7K–$8.5K/day |

---

## 7. Sensitivity Analysis

**What if seed is delayed by 3 months?**
- Burn continues at $60K/mo.
- Cumulative cash at Month 12: $1.49M.
- Runway to Month 36 without seed: feasible but tight. Mitigation: slow hiring, increase grant applications.

**What if grants total only $1M instead of $2M?**
- Monthly burn must drop to $40K (founder + 1 engineer + agent).
- Timeline extends by ~6 months. R6 (zkVM) and R8 (recursion) are delayed.
- Mitigation: prioritize NIST + EF (highest probability, highest amount).

**What if mainnet is delayed by 3 months?**
- Revenue start shifts to Month 19.
- Seed investors may require additional milestones. Mitigation: ship public testnet on time (Month 9) to maintain momentum.

---

## 8. Funding Milestones

| Milestone | Trigger | Capital Unlocked |
|-----------|---------|------------------|
| R1 + R2 complete | Real STARK + wired DKG | First grant tranches ($200–400K) |
| R4 complete | Shielded ZK proofs | EF ZK Grant ($250K), additional grants |
| Public testnet live (Month 9) | 30+ validators, 1M blocks | Seed round ($5–10M) |
| Mainnet launch (Month 16) | 67+ validators, 2 audits clean | Series A conversations ($15–30M) |
| 90 days post-mainnet | Zero safety failures, >$1M TVL | Governance token launch consideration |

---

## 9. Honest Caveats

1. **Revenue is speculative until mainnet.** All projections assume successful delivery of R1–R17.
2. **Enterprise licensing is unproven.** No LOIs exist today. First pilots target Month 12.
3. **Token revenue is excluded.** No ICO, no premine, no airdrop revenue is modeled.
4. **Grant timing is uncertain.** NIST and DARPA review cycles are 6–12 months. We lead with faster-moving sources (EF, Web3 Foundation) for early cash.

---

*Model prepared by Vishnuvardhan Medara, 2026-05-18. Updated monthly at `docs/updates/YYYY-Www.md`.*
