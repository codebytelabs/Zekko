# T10: Branded PQ Cryptographic Playground & Quantum Attack Lab (`/playground`)

**Wave:** 3 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T06` (Web Shell)

## What to Build
Port and unify our proven V0.2 `apps/pq-playground` experience directly into `apps/web/src/app/playground/page.tsx` under the new Sovereign Lattice Vault brand system, so visitors never jump to a disconnected domain/style when testing 6 PQ/hybrid schemes, simulating cryptographic attacks, benchmarking WASM, or running multi-chain quantum exposure checks.

## Exclusive File Ownership
- `apps/web/src/app/playground/page.tsx` (NEW)
- `apps/web/src/components/playground/**` (NEW — `HybridSignerLab.tsx`, `WasmBenchmarkLab.tsx`, `ExposureLab.tsx`, `quantumCheck.ts`)

## Technical Specification
1. **All V0.2 Features Preserved & Brand-Aligned:**
   - **Tab 1 — Dual-Curve Hybrid Signer & Attack Lab:** All 6 PQ/hybrid schemes (`hybrid-secp256k1-mldsa65`, `hybrid-ed25519-mldsa65`, `hybrid-secp256k1-mldsa87`, `hybrid-ed25519-mldsa87`, `mldsa-65`, `mldsa-87`), random & deterministic 32-byte seed derivation, live **Flip Classical Bit**, **Flip ML-DSA Bit**, **Attempt Downgrade**, and **Swap PQ Key (Cross-Leg)** attacks, **Copy Envelope JSON**, and **Verify Custom Envelope JSON** (works seamlessly with envelopes copied from `/explorer/tx/[txid]`!).
   - **Tab 2 — Live Browser WASM Benchmark:** Non-blocking sequential 7-scheme benchmark (`25×` per scheme) with live progress indicator, visual horizontal latency comparison bars, and **Export JSON**.
   - **Tab 3 — Multi-Chain Quantum Exposure Check:** 100% client-side classification for BTC (`1...`, `3...`, `bc1q...`, `bc1p...`), raw `secp256k1` hex, ETH (`0x...`), Solana (`32B Base58 Ed25519`), Cosmos (`cosmos1/osmo1/celestia1/inj1/sei1`), and Zekko (`zk1...`), plus **Export Assessment JSON** and copyable `zekko-scan` CLI commands (`--format cbom`, `--format sarif --fail-under 80`).
2. **State Preservation & Accessibility:** Full ARIA `tablist`/`tab`/`tabpanel`, `hidden` state preservation across tab switches, `0` `unslop-anything` findings, zero horizontal overflow at `375px`.
3. **Keep `apps/pq-playground` Standalone Option Intact:** Do not delete `apps/pq-playground` (remains lightweight Docker standalone demo in `Dockerfile`).

## Acceptance Criteria
- [ ] All 3 tabs work end-to-end with `@zekko/pq-sdk` WASM inside Next.js client boundary (proper dynamic/client WASM init with zero SSR crashes).
- [ ] Pasting a real `HybridEnvelope` JSON copied from `/explorer/tx/[txid]` verifies `VALID` in Tab 1!
- [ ] `npm run build` passes and `unslop-anything` `detect.js` reports `0` findings.
