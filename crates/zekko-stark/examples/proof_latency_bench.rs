//! `proof_latency_bench` — CI gate for proof prove + verify latency.
//!
//! Runs `N` rounds of `Prover::prove` + `Verifier::verify` against the
//! [`MockProver`] (the always-on, fast back-end). Reports `mean / p50 /
//! p95 / max` for both phases and exits non-zero if any p95 budget is
//! exceeded.
//!
//! Why MockProver? It's the only prover that's guaranteed to be in every
//! CI runner without extra toolchains, and its latency is dominated by
//! BLAKE3 hashing — a regression there is what we want this gate to
//! catch. Real SP1 proving has its own (much larger) budget that lives
//! behind `--features sp1-real` and a separate manual job.
//!
//! # Usage
//!
//! ```sh
//! # Default budget (CI-friendly)
//! cargo run --release -p zekko-stark --example proof_latency_bench
//!
//! # Tune N or budgets via env vars
//! PROOF_BENCH_N=500 \
//! PROOF_BENCH_PROVE_P95_BUDGET_US=2000 \
//! PROOF_BENCH_VERIFY_P95_BUDGET_US=2000 \
//!     cargo run --release -p zekko-stark --example proof_latency_bench
//! ```
//!
//! All output goes to stdout as a single JSON object on success; failures
//! also write a one-line `[FAIL]` summary to stderr.

use std::time::Instant;

use zekko_stark::{MockProver, Prover, Statement, Verifier, Witness};

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct Cfg {
    /// Number of prove + verify rounds to run.
    rounds: usize,
    /// Number of warm-up rounds (timings discarded).
    warmup: usize,
    /// Size in bytes of the synthetic public-inputs payload (varied per round
    /// by index so each round hashes a distinct value).
    payload_bytes: usize,
    /// p95 budget for the prove phase, in microseconds.
    prove_p95_budget_us: u128,
    /// p95 budget for the verify phase, in microseconds.
    verify_p95_budget_us: u128,
    /// Max acceptable single-round prove latency, in microseconds.
    prove_max_budget_us: u128,
    /// Max acceptable single-round verify latency, in microseconds.
    verify_max_budget_us: u128,
}

impl Cfg {
    fn from_env() -> Self {
        fn env_or<T: std::str::FromStr>(key: &str, default: T) -> T {
            std::env::var(key)
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(default)
        }
        Self {
            rounds: env_or("PROOF_BENCH_N", 1_000usize),
            warmup: env_or("PROOF_BENCH_WARMUP", 50usize),
            payload_bytes: env_or("PROOF_BENCH_PAYLOAD_BYTES", 256usize),
            // 5 ms p95 — generous enough for noisy GitHub Actions runners.
            prove_p95_budget_us: env_or("PROOF_BENCH_PROVE_P95_BUDGET_US", 5_000u128),
            verify_p95_budget_us: env_or("PROOF_BENCH_VERIFY_P95_BUDGET_US", 5_000u128),
            // 50 ms ceiling on single-round outliers.
            prove_max_budget_us: env_or("PROOF_BENCH_PROVE_MAX_BUDGET_US", 50_000u128),
            verify_max_budget_us: env_or("PROOF_BENCH_VERIFY_MAX_BUDGET_US", 50_000u128),
        }
    }
}

// ---------------------------------------------------------------------------
// Stats helpers
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
struct Stats {
    mean_us: f64,
    p50_us: u128,
    p95_us: u128,
    max_us: u128,
}

fn percentile(sorted: &[u128], pct: f64) -> u128 {
    if sorted.is_empty() {
        return 0;
    }
    let idx = ((sorted.len() as f64 - 1.0) * pct).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

fn summarise(samples_us: &[u128]) -> Stats {
    let mut sorted = samples_us.to_vec();
    sorted.sort_unstable();
    let mean = sorted.iter().copied().sum::<u128>() as f64 / sorted.len() as f64;
    Stats {
        mean_us: mean,
        p50_us: percentile(&sorted, 0.50),
        p95_us: percentile(&sorted, 0.95),
        max_us: *sorted.last().unwrap_or(&0),
    }
}

// ---------------------------------------------------------------------------
// Bench loop
// ---------------------------------------------------------------------------

fn run(cfg: &Cfg) -> (Stats, Stats) {
    let prover = MockProver;
    let verifier = MockProver;
    let witness = Witness::default();

    // Build a unique payload per round so the hashing engine can't shortcut
    // anything. The first 8 bytes encode the round index; the rest is a
    // deterministic fill so two runs are bytewise reproducible.
    let mut prove_us = Vec::with_capacity(cfg.rounds);
    let mut verify_us = Vec::with_capacity(cfg.rounds);

    for i in 0..(cfg.warmup + cfg.rounds) {
        let mut payload = vec![0u8; cfg.payload_bytes];
        payload[..8].copy_from_slice(&(i as u64).to_le_bytes());
        for (j, b) in payload.iter_mut().enumerate().skip(8) {
            *b = ((j as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 56) as u8;
        }
        let stmt = Statement {
            kind: "bench.v1".into(),
            public_inputs: payload,
        };

        let t0 = Instant::now();
        let proof = prover.prove(&stmt, &witness).expect("prove must succeed");
        let prove_dt = t0.elapsed().as_micros();

        let t1 = Instant::now();
        verifier.verify(&stmt, &proof).expect("verify must succeed");
        let verify_dt = t1.elapsed().as_micros();

        if i >= cfg.warmup {
            prove_us.push(prove_dt);
            verify_us.push(verify_dt);
        }
    }

    (summarise(&prove_us), summarise(&verify_us))
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

fn fmt_us(v: f64) -> String {
    if v >= 1_000.0 {
        format!("{:.3} ms", v / 1_000.0)
    } else {
        format!("{:.1} \u{00b5}s", v)
    }
}

fn main() {
    let cfg = Cfg::from_env();
    eprintln!(
        "proof_latency_bench: rounds={} warmup={} payload_bytes={} \
         prove_p95_budget={}\u{00b5}s verify_p95_budget={}\u{00b5}s",
        cfg.rounds,
        cfg.warmup,
        cfg.payload_bytes,
        cfg.prove_p95_budget_us,
        cfg.verify_p95_budget_us,
    );

    let (prove, verify) = run(&cfg);

    eprintln!(
        "  prove : mean={} p50={} p95={} max={}",
        fmt_us(prove.mean_us),
        fmt_us(prove.p50_us as f64),
        fmt_us(prove.p95_us as f64),
        fmt_us(prove.max_us as f64),
    );
    eprintln!(
        "  verify: mean={} p50={} p95={} max={}",
        fmt_us(verify.mean_us),
        fmt_us(verify.p50_us as f64),
        fmt_us(verify.p95_us as f64),
        fmt_us(verify.max_us as f64),
    );

    let mut violations: Vec<String> = Vec::new();
    if prove.p95_us > cfg.prove_p95_budget_us {
        violations.push(format!(
            "prove.p95={}\u{00b5}s exceeds budget {}\u{00b5}s",
            prove.p95_us, cfg.prove_p95_budget_us
        ));
    }
    if verify.p95_us > cfg.verify_p95_budget_us {
        violations.push(format!(
            "verify.p95={}\u{00b5}s exceeds budget {}\u{00b5}s",
            verify.p95_us, cfg.verify_p95_budget_us
        ));
    }
    if prove.max_us > cfg.prove_max_budget_us {
        violations.push(format!(
            "prove.max={}\u{00b5}s exceeds budget {}\u{00b5}s",
            prove.max_us, cfg.prove_max_budget_us
        ));
    }
    if verify.max_us > cfg.verify_max_budget_us {
        violations.push(format!(
            "verify.max={}\u{00b5}s exceeds budget {}\u{00b5}s",
            verify.max_us, cfg.verify_max_budget_us
        ));
    }

    // JSON report on stdout — easy to parse from CI.
    println!(
        "{{\"scheme\":\"mock-blake3\",\
          \"rounds\":{rounds},\"warmup\":{warmup},\"payload_bytes\":{pb},\
          \"prove\":{{\"mean_us\":{pm},\"p50_us\":{p50},\"p95_us\":{p95},\"max_us\":{pmax}}},\
          \"verify\":{{\"mean_us\":{vm},\"p50_us\":{v50},\"p95_us\":{v95},\"max_us\":{vmax}}},\
          \"prove_p95_budget_us\":{pbg},\"verify_p95_budget_us\":{vbg},\
          \"prove_max_budget_us\":{pmaxbg},\"verify_max_budget_us\":{vmaxbg},\
          \"pass\":{pass}}}",
        rounds = cfg.rounds,
        warmup = cfg.warmup,
        pb = cfg.payload_bytes,
        pm = prove.mean_us,
        p50 = prove.p50_us,
        p95 = prove.p95_us,
        pmax = prove.max_us,
        vm = verify.mean_us,
        v50 = verify.p50_us,
        v95 = verify.p95_us,
        vmax = verify.max_us,
        pbg = cfg.prove_p95_budget_us,
        vbg = cfg.verify_p95_budget_us,
        pmaxbg = cfg.prove_max_budget_us,
        vmaxbg = cfg.verify_max_budget_us,
        pass = violations.is_empty(),
    );

    if !violations.is_empty() {
        eprintln!("[FAIL] {}", violations.join("; "));
        std::process::exit(1);
    }
    eprintln!("[OK] all proof-latency budgets satisfied");
}
