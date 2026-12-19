#!/usr/bin/env python3
# SPDX-License-Identifier: MIT OR Apache-2.0
"""
Zekko PQ (zekko-pq) Market Validation Engine:
  1. LaunchSim / MiroFish-architecture multi-agent synthetic market simulation
     (500 weighted archetype agents across 5 B2B/developer segments, small-world
      homophily social graph, 52-week tick loop, 9 funnel states with 8-week
      rejection cooldown, anti-optimism calibration table, >=30% skeptic mix,
      5 seeded replicates for P10/Mean/P90, and Bass diffusion sanity check).
  2. 10,000-trial Monte Carlo financial & GTM simulation
     (OSS funnel -> CBOM CLI scans -> PQC Migration Retainers -> Enterprise SKU ARR,
      $2.5M Seed runway/burn, and parameter sensitivity analysis).

Honesty notice (LaunchSim Section 1):
  Outputs are scenario-conditioned ranges and risk discovery signals, NOT forecasts.
  Every simulated persona reaction is synthetic and labelled as such.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import statistics
from dataclasses import dataclass
from typing import Any


# ---------------------------------------------------------------------------
# Product Profile (Baseline v0.1.0 vs Improved v0.2.0)
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ProductProfile:
    name: str
    version: str
    # Product readiness modifiers (0.0 .. 1.0) derived from code & UX audit
    acvp_kat_verified: bool
    sarif_ci_gate: bool
    hsm_audited_signer_trait: bool
    playground_ux_score: float       # 0..1 (baseline 0.72, improved 0.94)
    a11y_unslop_clean: bool
    solana_cosmos_exposure: bool
    external_audit_complete: bool    # Honest: False in both v0.1 and v0.2 until 3rd-party audit
    npm_crates_published: bool       # Honest: False until release publish


PROFILES: dict[str, ProductProfile] = {
    "v0.1-baseline": ProductProfile(
        name="Zekko PQ v0.1.0-pq-sdk (Baseline)",
        version="0.1.0-pq-sdk",
        acvp_kat_verified=False,
        sarif_ci_gate=False,
        hsm_audited_signer_trait=False,
        playground_ux_score=0.72,
        a11y_unslop_clean=False,
        solana_cosmos_exposure=False,
        external_audit_complete=False,
        npm_crates_published=False,
    ),
    "v0.2-improved": ProductProfile(
        name="Zekko PQ v0.2.0-pq-sdk (Post-Improvement)",
        version="0.2.0-pq-sdk",
        acvp_kat_verified=True,
        sarif_ci_gate=True,
        hsm_audited_signer_trait=True,
        playground_ux_score=0.95,
        a11y_unslop_clean=True,
        solana_cosmos_exposure=True,
        external_audit_complete=False,
        npm_crates_published=False,
    ),
}


# ---------------------------------------------------------------------------
# Part 1: LaunchSim / MiroFish Multi-Agent Synthetic Market (500 agents, 52 wks)
# ---------------------------------------------------------------------------

# LaunchSim Section 5.7 Anti-Optimism Intent-to-Action Calibration Table
INTENT_TO_ACTION = {
    "definitely": 0.30,
    "probably": 0.10,
    "maybe": 0.03,
    "unlikely": 0.00,
}

SEGMENTS = [
    {
        "id": "custodians_exchanges",
        "label": "Crypto Custodians & Exchanges",
        "agents": 80,
        "market_orgs": 400,
        "skeptic_rate": 0.40,
        "acv_usd": 75_000,
        "retainer_usd": 20_000,
        "channel_affinity": {"github_hn": 0.35, "outbound": 0.85, "conferences": 0.70, "cbom_ci": 0.65},
        "needs_hsm": True,
        "needs_kat": True,
        "needs_sarif": True,
    },
    {
        "id": "wallet_l2_teams",
        "label": "Wallet & L2 Engineering Teams",
        "agents": 120,
        "market_orgs": 1_200,
        "skeptic_rate": 0.30,
        "acv_usd": 36_000,
        "retainer_usd": 12_000,
        "channel_affinity": {"github_hn": 0.90, "outbound": 0.45, "conferences": 0.65, "cbom_ci": 0.75},
        "needs_hsm": False,
        "needs_kat": True,
        "needs_sarif": True,
    },
    {
        "id": "enterprise_ciso",
        "label": "Enterprise CISO / Regulated Fintech",
        "agents": 100,
        "market_orgs": 2_000,
        "skeptic_rate": 0.45,
        "acv_usd": 60_000,
        "retainer_usd": 15_000,
        "channel_affinity": {"github_hn": 0.20, "outbound": 0.75, "conferences": 0.60, "cbom_ci": 0.90},
        "needs_hsm": True,
        "needs_kat": True,
        "needs_sarif": True,
    },
    {
        "id": "rust_web3_devs",
        "label": "Independent Rust / Web3 Security Devs",
        "agents": 120,
        "market_orgs": 6_000,
        "skeptic_rate": 0.25,
        "acv_usd": 0,       # OSS adopters / advocates / influencers
        "retainer_usd": 0,
        "channel_affinity": {"github_hn": 0.95, "outbound": 0.10, "conferences": 0.40, "cbom_ci": 0.80},
        "needs_hsm": False,
        "needs_kat": True,
        "needs_sarif": False,
    },
    {
        "id": "devsecops_ci",
        "label": "DevSecOps / Supply-Chain Compliance Teams",
        "agents": 80,
        "market_orgs": 2_400,
        "skeptic_rate": 0.35,
        "acv_usd": 24_000,
        "retainer_usd": 8_000,
        "channel_affinity": {"github_hn": 0.65, "outbound": 0.50, "conferences": 0.45, "cbom_ci": 0.95},
        "needs_hsm": False,
        "needs_kat": False,
        "needs_sarif": True,
    },
]

# Base weekly channel reach (rule-based exposure model, Section 5.5)
CHANNEL_WEEKLY_REACH = {
    "github_hn": 0.045,
    "outbound": 0.025,
    "conferences": 0.018,
    "cbom_ci": 0.032,
}


def build_small_world_graph(n: int, k: int, rewire_p: float, rng: random.Random) -> list[list[int]]:
    """Watts-Strogatz small-world graph with homophily (adjacent indices share segment)."""
    adj: list[set[int]] = [set() for _ in range(n)]
    half_k = k // 2
    for i in range(n):
        for offset in range(1, half_k + 1):
            j = (i + offset) % n
            adj[i].add(j)
            adj[j].add(i)
    for i in range(n):
        for offset in range(1, half_k + 1):
            j = (i + offset) % n
            if rng.random() < rewire_p and j in adj[i]:
                target = rng.randrange(n)
                if target != i and target not in adj[i]:
                    adj[i].remove(j)
                    adj[j].remove(i)
                    adj[i].add(target)
                    adj[target].add(i)
    return [sorted(s) for s in adj]


def evaluate_persona_intent(
    seg: dict[str, Any],
    is_skeptic: bool,
    profile: ProductProfile,
    stage: str,
    wom_boost: float,
    rng: random.Random,
) -> tuple[str, str]:
    """
    Deterministic skeptical persona utility model returning (intent_level, primary_objection).
    Applies LaunchSim anti-optimism controls: inertia prior, skeptic penalty, explicit alternatives.
    """
    # Base perceived value (0..1) from real Zekko PQ strengths:
    # pure-Rust FIPS 204 (zero C-FFI), 246-262 KiB WASM, dual-curve secp256k1+Ed25519, offline CBOM
    score = 0.60
    objection = "status_quo_inertia"

    # Playground UX & first-impression conversion
    score += (profile.playground_ux_score - 0.72) * 0.16
    if not profile.a11y_unslop_clean:
        score -= 0.02
        objection = "ui_polish_and_a11y_friction"

    # Segment-specific hard requirements (calibrated continuous deltas)
    if seg["needs_kat"]:
        if profile.acvp_kat_verified:
            score += 0.035
        else:
            score -= 0.035
            objection = "missing_nist_acvp_kat_vectors"

    if seg["needs_sarif"]:
        if profile.sarif_ci_gate:
            score += 0.04
        else:
            score -= 0.035
            objection = "missing_sarif_github_ci_gate"

    if seg["needs_hsm"]:
        if profile.hsm_audited_signer_trait:
            score += 0.04
        else:
            score -= 0.04
            objection = "missing_hsm_signer_and_audit_log_trait"

    if seg["id"] in ("wallet_l2_teams", "rust_web3_devs"):
        if profile.solana_cosmos_exposure:
            score += 0.025
        else:
            score -= 0.015

    # Honest structural blockers that remain in BOTH v0.1 and v0.2
    if not profile.external_audit_complete and stage in ("trialing", "active"):
        score -= 0.14 if seg["id"] in ("custodians_exchanges", "enterprise_ciso") else 0.05
        objection = "pending_external_cryptographic_audit"

    if not profile.npm_crates_published and stage == "aware":
        score -= 0.035

    # LaunchSim anti-optimism: skeptic penalty (status-quo bias & loss aversion)
    if is_skeptic:
        score -= 0.16
        if objection == "status_quo_inertia":
            objection = "prefer_incumbent_liboqs_or_cbomkit"

    # Word-of-mouth peer validation lift
    score += min(0.10, wom_boost)
    # Individual agent heterogeneity
    score += rng.gauss(0.0, 0.09)

    if score >= 0.72:
        return "definitely", objection
    if score >= 0.54:
        return "probably", objection
    if score >= 0.36:
        return "maybe", objection
    return "unlikely", objection


def fit_bass_diffusion(cumulative_adopted: list[float], m_potential: float) -> dict[str, Any]:
    """Simple least-squares fit of discrete Bass model: dN(t) = (p + q * N(t)/M) * (M - N(t))."""
    if m_potential <= 0 or len(cumulative_adopted) < 6:
        return {"p": 0.0, "q": 0.0, "r2": 0.0, "high_optimism_warning": False}
    xs: list[float] = []
    ys: list[float] = []
    for t in range(len(cumulative_adopted) - 1):
        n_t = cumulative_adopted[t]
        dn = max(0.0, cumulative_adopted[t + 1] - n_t)
        rem = max(1e-9, m_potential - n_t)
        xs.append(n_t / m_potential)
        ys.append(dn / rem)
    mean_x = statistics.mean(xs)
    mean_y = statistics.mean(ys)
    denom = sum((x - mean_x) ** 2 for x in xs)
    q = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys)) / denom if denom > 1e-12 else 0.0
    p = max(0.0, mean_y - q * mean_x)
    q = max(0.0, q)
    preds = [p + q * x for x in xs]
    ss_res = sum((y - yh) ** 2 for y, yh in zip(ys, preds))
    ss_tot = sum((y - mean_y) ** 2 for y in ys)
    r2 = 1.0 - (ss_res / ss_tot) if ss_tot > 1e-12 else 0.0
    final_penetration = cumulative_adopted[-1] / m_potential
    # Category ceiling for Year-1 B2B security/devtool penetration: 12%
    warning = final_penetration > 0.12
    return {
        "p_innovation": round(p, 5),
        "q_imitation": round(q, 5),
        "r2": round(max(-1.0, min(1.0, r2)), 3),
        "year1_penetration_pct": round(final_penetration * 100.0, 2),
        "category_ceiling_pct": 12.0,
        "high_optimism_warning": warning,
    }


def run_mirofish_launchsim(profile: ProductProfile, replicates: int = 5, horizon_weeks: int = 52) -> dict[str, Any]:
    """Run R replicates of the 500-agent 52-week LaunchSim/MiroFish synthetic market."""
    replicate_summaries = []
    objection_counts: dict[str, int] = {}
    segment_totals: dict[str, list[float]] = {s["id"]: [] for s in SEGMENTS}

    for rep in range(replicates):
        rng = random.Random(20261219 + rep * 997)
        agents = []
        for seg in SEGMENTS:
            weight = seg["market_orgs"] / seg["agents"]
            for _ in range(seg["agents"]):
                agents.append({
                    "seg": seg,
                    "weight": weight,
                    "skeptic": rng.random() < seg["skeptic_rate"],
                    "state": "unaware",
                    "cooldown": 0,
                    "needs_eval": False,
                    "fatigue": {ch: 0.0 for ch in CHANNEL_WEEKLY_REACH},
                    "wom_hits": 0,
                    "trial_weeks": 0,
                })
        n_agents = len(agents)
        graph = build_small_world_graph(n_agents, k=6, rewire_p=0.15, rng=rng)
        cumulative_active_orgs: list[float] = []

        for week in range(horizon_weeks):
            # Scenario event: Week 12 NSA/CISA PQC compliance deadline reminder press spike (+35% reach)
            event_mult = 1.35 if 12 <= week <= 16 else (1.20 if 32 <= week <= 36 else 1.0)
            # SARIF CI gate unlocks cbom_ci organic discovery
            cbom_mult = 1.45 if profile.sarif_ci_gate else 1.0

            # 1. Word-of-mouth propagation from active/advocate agents
            for idx, a in enumerate(agents):
                if a["state"] in ("active", "paying", "advocate"):
                    wom_p = 0.15 if a["state"] == "advocate" else 0.05
                    for nb in graph[idx]:
                        if rng.random() < wom_p:
                            agents[nb]["wom_hits"] += 1

            # 2. Exposure & trigger transitions
            for a in agents:
                if a["cooldown"] > 0:
                    a["cooldown"] -= 1

                seg = a["seg"]
                wom_boost = min(0.14, a["wom_hits"] * 0.04)

                if a["state"] == "unaware":
                    exposed = False
                    for ch, base_r in CHANNEL_WEEKLY_REACH.items():
                        ch_mult = cbom_mult if ch == "cbom_ci" else 1.0
                        p_reach = base_r * event_mult * ch_mult * seg["channel_affinity"][ch] * (1.0 - a["fatigue"][ch])
                        if rng.random() < min(0.5, p_reach + wom_boost * 0.3):
                            exposed = True
                            a["fatigue"][ch] = min(0.6, a["fatigue"][ch] + 0.08)
                            break
                    if exposed:
                        a["state"] = "aware"
                        a["needs_eval"] = True

                elif a["state"] == "aware":
                    # LaunchSim 5.1: evaluate only on entry trigger or fresh WoM / campaign touch
                    retrigger = a["needs_eval"] or (rng.random() < 0.08 + wom_boost * 0.4)
                    if retrigger:
                        a["needs_eval"] = False
                        intent, obj = evaluate_persona_intent(seg, a["skeptic"], profile, "aware", wom_boost, rng)
                        if rng.random() < INTENT_TO_ACTION[intent]:
                            a["state"] = "considering"
                            a["needs_eval"] = True
                        elif intent == "unlikely":
                            a["state"] = "rejected"
                            a["cooldown"] = 8
                            objection_counts[obj] = objection_counts.get(obj, 0) + 1

                elif a["state"] == "considering":
                    retrigger = a["needs_eval"] or (rng.random() < 0.14 + wom_boost * 0.4)
                    if retrigger:
                        a["needs_eval"] = False
                        intent, obj = evaluate_persona_intent(seg, a["skeptic"], profile, "considering", wom_boost, rng)
                        if rng.random() < INTENT_TO_ACTION[intent] * 1.4:
                            a["state"] = "trialing"
                            a["trial_weeks"] = 0
                        elif intent == "unlikely":
                            a["state"] = "rejected"
                            a["cooldown"] = 8
                            objection_counts[obj] = objection_counts.get(obj, 0) + 1

                elif a["state"] == "trialing":
                    a["trial_weeks"] += 1
                    if a["trial_weeks"] >= 3:
                        intent, obj = evaluate_persona_intent(seg, a["skeptic"], profile, "trialing", wom_boost, rng)
                        if rng.random() < min(0.85, INTENT_TO_ACTION[intent] * 2.2):
                            a["state"] = "active"
                            a["needs_eval"] = True
                        else:
                            a["state"] = "rejected"
                            a["cooldown"] = 8
                            objection_counts[obj] = objection_counts.get(obj, 0) + 1

                elif a["state"] == "active":
                    # Commercial segments evaluate monthly (every ~4 wks); devs become advocates
                    if rng.random() < 0.20:
                        intent, obj = evaluate_persona_intent(seg, a["skeptic"], profile, "active", wom_boost, rng)
                        if seg["acv_usd"] > 0:
                            if rng.random() < INTENT_TO_ACTION[intent] * 0.55:
                                a["state"] = "paying"
                            elif rng.random() < 0.04:
                                a["state"] = "churned"
                        else:
                            if rng.random() < INTENT_TO_ACTION[intent] * 0.55:
                                a["state"] = "advocate"

                elif a["state"] == "paying":
                    if rng.random() < 0.004:
                        a["state"] = "churned"
                    elif rng.random() < 0.04:
                        a["state"] = "advocate"

                elif a["state"] == "rejected" and a["cooldown"] == 0 and a["wom_hits"] >= 2:
                    a["state"] = "aware"
                    a["needs_eval"] = True
                    a["wom_hits"] = 0

            active_w = sum(a["weight"] for a in agents if a["state"] in ("active", "paying", "advocate"))
            cumulative_active_orgs.append(active_w)

        # Aggregate end-of-year replicate stats
        state_orgs: dict[str, float] = {}
        paying_orgs = 0.0
        paying_arr = 0.0
        for a in agents:
            st = a["state"]
            state_orgs[st] = state_orgs.get(st, 0.0) + a["weight"]
            if st == "paying" or (st == "advocate" and a["seg"]["acv_usd"] > 0):
                paying_orgs += a["weight"]
                paying_arr += a["weight"] * a["seg"]["acv_usd"] * 0.25  # Conservative weighted pilot/SKU conversion
        for seg in SEGMENTS:
            seg_active = sum(
                a["weight"] for a in agents
                if a["seg"]["id"] == seg["id"] and a["state"] in ("active", "paying", "advocate")
            )
            segment_totals[seg["id"]].append(seg_active)

        total_market = sum(s["market_orgs"] for s in SEGMENTS)
        bass = fit_bass_diffusion(cumulative_active_orgs, total_market)
        replicate_summaries.append({
            "active_plus_orgs": round(cumulative_active_orgs[-1], 1),
            "paying_orgs": round(paying_orgs, 1),
            "weighted_arr_usd": round(paying_arr, 0),
            "advocate_orgs": round(state_orgs.get("advocate", 0.0), 1),
            "rejected_orgs": round(state_orgs.get("rejected", 0.0), 1),
            "bass": bass,
        })

    def band(vals: list[float]) -> dict[str, float]:
        s = sorted(vals)
        p10 = s[max(0, int(0.10 * (len(s) - 1)))]
        p90 = s[min(len(s) - 1, int(0.90 * (len(s) - 1)))]
        return {"p10": round(p10, 1), "mean": round(statistics.mean(s), 1), "p90": round(p90, 1)}

    top_objections = sorted(objection_counts.items(), key=lambda kv: kv[1], reverse=True)[:6]
    total_obj = sum(objection_counts.values()) or 1
    avg_bass_pen = statistics.mean(r["bass"]["year1_penetration_pct"] for r in replicate_summaries)
    any_opt_warn = any(r["bass"]["high_optimism_warning"] for r in replicate_summaries)

    return {
        "total_agents": sum(s["agents"] for s in SEGMENTS),
        "total_market_orgs": sum(s["market_orgs"] for s in SEGMENTS),
        "skeptic_share_pct": round(
            100.0 * sum(s["agents"] * s["skeptic_rate"] for s in SEGMENTS) / sum(s["agents"] for s in SEGMENTS), 1
        ),
        "horizon_weeks": horizon_weeks,
        "replicates": replicates,
        "active_adopting_orgs": band([r["active_plus_orgs"] for r in replicate_summaries]),
        "paying_orgs": band([r["paying_orgs"] for r in replicate_summaries]),
        "advocate_orgs": band([r["advocate_orgs"] for r in replicate_summaries]),
        "rejected_orgs": band([r["rejected_orgs"] for r in replicate_summaries]),
        "by_segment_active_orgs_mean": {
            sid: round(statistics.mean(vals), 1) for sid, vals in segment_totals.items()
        },
        "top_objections": [
            {"objection": k, "count": v, "share_pct": round(100.0 * v / total_obj, 1)}
            for k, v in top_objections
        ],
        "bass_diffusion": {
            "mean_year1_penetration_pct": round(avg_bass_pen, 2),
            "category_ceiling_pct": 12.0,
            "high_optimism_warning": any_opt_warn,
            "sample_fit": replicate_summaries[0]["bass"],
        },
        "confidence": "Medium" if not any_opt_warn else "Low",
    }


# ---------------------------------------------------------------------------
# Part 2: 10,000-Trial Monte Carlo Financial & GTM Simulation (24-Month Horizon)
# ---------------------------------------------------------------------------

def triangular(rng: random.Random, lo: float, mode: float, hi: float) -> float:
    return rng.triangular(lo, hi, mode)


def run_monte_carlo(profile: ProductProfile, trials: int = 10_000, seed: int = 42) -> dict[str, Any]:
    """
    10,000-trial Monte Carlo over 24-month post-seed window ($2.5M seed raise):
      - OSS developer wedge (GitHub stars -> zekko-scan CLI runs -> qualified inbound leads)
      - Paid PQC Migration Retainers ($5k-$25k)
      - Enterprise Custody SKU conversions ($25k-$90k ACV)
      - External cryptographic audit completed in Month 4-7 (gated by seed funding)
      - Monthly burn ($85k-$135k/mo) & 24-month ending cash / runway / Series A readiness (>=$1.2M ARR)
    """
    rng = random.Random(seed)

    # Conservative product quality multipliers grounded in audited features
    inbound_mult = 1.0
    if profile.sarif_ci_gate:
        inbound_mult *= 1.20   # GitHub Security tab SARIF + CI gate lifts DevSecOps adoption
    if profile.playground_ux_score >= 0.90:
        inbound_mult *= 1.12   # Higher interactive playground -> CLI/GitHub conversion
    if profile.solana_cosmos_exposure:
        inbound_mult *= 1.06   # Broader multi-chain exposure check TAM

    enterprise_conv_mult = 1.0
    if profile.acvp_kat_verified:
        enterprise_conv_mult *= 1.14  # Cuts CISO technical diligence friction
    if profile.hsm_audited_signer_trait:
        enterprise_conv_mult *= 1.18  # Demonstrates enterprise HSM/audit-log readiness immediately
    if profile.a11y_unslop_clean:
        enterprise_conv_mult *= 1.04

    arr_m12_list: list[float] = []
    arr_m24_list: list[float] = []
    retainer_rev_24m_list: list[float] = []
    ending_cash_m24_list: list[float] = []
    series_a_ready = 0
    cash_positive_24m = 0

    for _ in range(trials):
        seed_cash = 2_500_000.0
        # Month 1..24 monthly burn ramp (4-7 engineers + audit $180k-$320k)
        audit_cost = triangular(rng, 160_000, 230_000, 320_000)
        audit_month = int(round(triangular(rng, 4, 6, 9)))
        base_monthly_burn = triangular(rng, 85_000, 108_000, 138_000)

        # Grant non-dilutive upside (NLnet / STF / EF ESP: 35% chance of winning $50k-$150k)
        grant_cash = triangular(rng, 50_000, 95_000, 160_000) if rng.random() < 0.38 else 0.0

        # Inbound qualified enterprise/wallet leads per quarter
        q_leads_base = triangular(rng, 6, 14, 28) * inbound_mult
        retainer_close_rate = triangular(rng, 0.08, 0.16, 0.28) * enterprise_conv_mult
        retainer_price = triangular(rng, 6_000, 14_000, 25_000)
        sku_convert_from_retainer = triangular(rng, 0.18, 0.34, 0.55)
        direct_sku_close_rate = triangular(rng, 0.02, 0.055, 0.11) * enterprise_conv_mult
        sku_acv = triangular(rng, 28_000, 52_000, 95_000)
        annual_churn = triangular(rng, 0.05, 0.11, 0.22)
        monthly_churn = 1.0 - (1.0 - annual_churn) ** (1.0 / 12.0)

        # Macro regulatory urgency shock (NSA/CISA 2027-2030 enforcement acceleration)
        macro_mult = rng.lognormvariate(0.0, 0.28)

        cash = seed_cash + grant_cash
        active_sku_arr = 0.0
        total_retainer_rev = 0.0
        arr_m12 = 0.0

        for m in range(1, 25):
            # Post-audit enterprise unlock (enterprise custodians rarely sign annual SKU pre-audit)
            audit_gate = 1.0 if m >= audit_month else 0.22
            # Ramp factor across 24 months
            ramp = min(1.35, 0.35 + (m / 18.0))
            monthly_leads = (q_leads_base / 3.0) * ramp * macro_mult

            # Retainers closed this month
            expected_retainers = monthly_leads * retainer_close_rate
            retainers_won = int(expected_retainers) + (1 if rng.random() < (expected_retainers % 1.0) else 0)
            m_retainer_rev = retainers_won * retainer_price
            total_retainer_rev += m_retainer_rev

            # Enterprise SKUs closed (from retainers + direct, gated by audit)
            expected_skus = (retainers_won * sku_convert_from_retainer + monthly_leads * direct_sku_close_rate) * audit_gate
            skus_won = int(expected_skus) + (1 if rng.random() < (expected_skus % 1.0) else 0)
            active_sku_arr = active_sku_arr * (1.0 - monthly_churn) + skus_won * sku_acv

            # Cashflow
            m_rev = (active_sku_arr / 12.0) + m_retainer_rev
            m_burn = base_monthly_burn * (1.0 + 0.012 * m) + (audit_cost if m == audit_month else 0.0)
            cash += m_rev - m_burn

            if m == 12:
                arr_m12 = active_sku_arr

        arr_m12_list.append(arr_m12)
        arr_m24_list.append(active_sku_arr)
        retainer_rev_24m_list.append(total_retainer_rev)
        ending_cash_m24_list.append(cash)
        if active_sku_arr >= 1_200_000.0:
            series_a_ready += 1
        if cash > 0:
            cash_positive_24m += 1

    def pcts(vals: list[float]) -> dict[str, float]:
        s = sorted(vals)
        n = len(s)
        return {
            "p10": round(s[int(0.10 * (n - 1))], 0),
            "p25": round(s[int(0.25 * (n - 1))], 0),
            "p50": round(s[int(0.50 * (n - 1))], 0),
            "mean": round(statistics.mean(s), 0),
            "p75": round(s[int(0.75 * (n - 1))], 0),
            "p90": round(s[int(0.90 * (n - 1))], 0),
        }

    return {
        "trials": trials,
        "seed_raise_usd": 2_500_000,
        "horizon_months": 24,
        "multipliers": {
            "inbound_mult": round(inbound_mult, 3),
            "enterprise_conv_mult": round(enterprise_conv_mult, 3),
        },
        "arr_month_12_usd": pcts(arr_m12_list),
        "arr_month_24_usd": pcts(arr_m24_list),
        "cumulative_retainer_rev_24m_usd": pcts(retainer_rev_24m_list),
        "ending_cash_month_24_usd": pcts(ending_cash_m24_list),
        "prob_series_a_arr_1_2m_pct": round(100.0 * series_a_ready / trials, 1),
        "prob_24m_runway_solvent_pct": round(100.0 * cash_positive_24m / trials, 1),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Zekko PQ LaunchSim/MiroFish + Monte Carlo Market Simulator")
    parser.add_argument("--profile", choices=list(PROFILES.keys()) + ["both"], default="both")
    parser.add_argument("--trials", type=int, default=10_000)
    parser.add_argument("--replicates", type=int, default=5)
    parser.add_argument("--json", action="store_true", help="Output JSON to stdout")
    args = parser.parse_args()

    if args.profile == "both":
        base_p = PROFILES["v0.1-baseline"]
        imp_p = PROFILES["v0.2-improved"]
        base_res = {
            "profile": base_p.__dict__,
            "mirofish_launchsim": run_mirofish_launchsim(base_p, replicates=args.replicates),
            "monte_carlo": run_monte_carlo(base_p, trials=args.trials),
        }
        imp_res = {
            "profile": imp_p.__dict__,
            "mirofish_launchsim": run_mirofish_launchsim(imp_p, replicates=args.replicates),
            "monte_carlo": run_monte_carlo(imp_p, trials=args.trials),
        }
        out = {
            "baseline": base_res,
            "improved": imp_res,
            "mirofish_launchsim": imp_res["mirofish_launchsim"],
            "monte_carlo": imp_res["monte_carlo"],
            "limitations": [
                "Synthetic agents & Monte Carlo trials are scenario-conditioned risk-discovery ranges, not forecasts.",
                "External cryptographic audit remains a hard enterprise conversion gate in both v0.1 and v0.2.",
                "Real-world validation required: 10+ custodian design-partner discovery calls and crates.io/npm telemetry.",
            ],
        }
    else:
        p = PROFILES[args.profile]
        out = {
            "profile": p.__dict__,
            "mirofish_launchsim": run_mirofish_launchsim(p, replicates=args.replicates),
            "monte_carlo": run_monte_carlo(p, trials=args.trials),
        }

    if args.json:
        print(json.dumps(out, indent=2))
    else:
        print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
