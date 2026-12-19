# Zekko — Full Ecosystem, Brand Revamp & Live Public PQ Testnet Master Plan

> **Status:** Spec Ready for Burst Dev Execution (`v1.0-testnet-beta`) · **Date:** 2026-12-19  
> **Target Audience:** Burst Dev Agents (`Gemini Hydrogen (High)` / parallel wave orchestration)  
> **Skills Integrated:** `/brandkit`, `brand-identity`, `premium-ui`, `/web-design-guidelines`, `/seo-router`, `/brag`, `/gstack`, `to-tickets`, `/ponytail`, `/unlazy`  
> **Companion Ticket Graph:** [`docs/plans/v1-tickets/`](v1-tickets/) (`T01` through `T14`, each a vertical tracer-bullet slice with explicit blocking edges and disjoint file ownership)

---

## 0. Executive Summary & Strategic Framing (Pre-Seed / Seed Alignment)

### Why Build This Before Seeding
Investors, design-partner CISOs, and everyday crypto users evaluate a post-quantum protocol in **60 seconds**:
1. **Does it look like a category-defining crypto giant** (Base / Sui / Fireblocks / Arbitrum caliber), or a raw hackathon prototype?
2. **Can I click a live URL and *use* a real post-quantum chain end-to-end** — create a wallet, claim testnet coins from a faucet, transfer `tZKO`, buy/sell on a swap pool, connect a browser wallet via RPC, and inspect the live **NIST FIPS 204 `ML-DSA-65` + Classical hybrid signature** in a block explorer?
3. **Does it preserve our commercial Seed wedge** (`zekko-crypto` SDK, `@zekko/pq-sdk` WASM, `zekko-scan` CBOM/SARIF)?

### Honest Positioning Rule (Zero Vaporware)
- **Zekko Public Testnet (`zekko-testnet-1`)** is framed honestly as a **Post-Quantum Reference Testnet** powered by our real Kani-verified `zekko-ledger` (persistent `redb` UTXO + 256-bit SMT + 21T ZKO supply cap) and real pure-Rust NIST FIPS 204 `HybridEnvelope` verification on every transfer and swap.
- **Ponytail YAGNI Rule:** We do **NOT** resurrect broken BFT consensus stubs, fake zkVM provers, or 5 separate Next.js/Flask repos from `archive/l1-prototype-2026`. Instead:
  - **One lean Rust testnet node binary** (`crates/zekko-testnet-node`, ~1,200 LOC) backed by our already-hardened `zekko-types`, `zekko-crypto`, and `zekko-ledger`.
  - **One unified Next.js 15 App Router web platform** (`apps/web`) serving Hero Landing (`/`), Block Explorer (`/explorer`), Faucet (`/faucet`), Web Wallet (`/wallet`), Testnet Swap DEX (`/swap`), Interactive PQ Attack Playground (`/playground`), Docs (`/docs`), GitHub Contribute Hub (`/contribute`), and Network Status (`/status`) under **one shared brand system, header, wallet-connect bar, and SEO architecture**.
  - **One upgraded Chrome MV3 Extension** (`apps/wallet-extension`) implementing the standard `window.zekko` RPC/signing provider (`@zekko/provider`).

---

## 1. Pillar 1 — Brand Research & Revamp Spec (`/brandkit` + `brand-identity` + `premium-ui`)

### 1.1 Competitor Landscape & Whitespace Audit (2025–2026 Crypto Giants)
| Benchmark | Visual Position | Palette | Typography | What Zekko Takes vs Rejects |
|---|---|---|---|---|
| **Base** | Radical utilitarian clarity | `#0052FF` Blue + B/W | Clean grotesque | **Take:** 1 ownable signature hue + bold restraint. **Reject:** corporate flat minimalism without crypto depth. |
| **Fireblocks** | Institutional custody trust | Deep Navy + Slate + Action Orange | IBM Plex / enterprise sans | **Take:** Zero-fluff operational control-room grids & trust cues. **Reject:** legacy enterprise stiffness. |
| **Arbitrum** | Developer infrastructure | Navy + Cyan | Technical sans + mono | **Take:** Docs & Explorer as first-class brand touchpoints. |
| **Monad / Starknet** | High-energy / ZK math | Electric Purple / Cosmic Neon | Geometric + Mono | **Reject:** Purple/indigo gradients (saturated AI/crypto cliché). |

### 1.2 Mandatory `premium-ui` Design Thesis (`DESIGN.md` Gate)
1. **Subject, Audience & Job:** Post-quantum hybrid custody & live PQ testnet ecosystem serving two audiences seamlessly: (a) everyday crypto users & seed investors on `/` needing instant plain-English comprehension + 60-second testnet trial, and (b) Rust/Web3 engineers & CISOs on `/explorer`, `/docs`, `/playground`, `/contribute` needing cryptographic proof & operational clarity.
2. **Register:** Dual-register token architecture — **Brand Register** on `/` (architectural dark vault canvas, monumental typographic hierarchy, live cryptographic ticker) and **Product Register** on `/explorer`, `/wallet`, `/swap`, `/faucet`, `/docs`, `/status` (high-density tabular-nums control room).
3. **Color Strategy (Restrained Institutional Sovereign Palette — Zero Purple, Zero Rainbow Neon):**
   - `--bg-void`: `#06080B` (Deep Obsidian Vault primary canvas)
   - `--bg-surface`: `#0D1117` (Elevated titanium panel)
   - `--bg-raised`: `#151B24` (Interactive input / card hover)
   - `--border-hairline`: `#212A36` (Crisp 1px architectural divider)
   - `--ink-primary`: `#F2F5F9` (High-contrast platinum white, >15:1 on void)
   - `--ink-secondary`: `#94A3B8` (Slate technical copy, >7:1 on void)
   - `--brand-primary`: `#10B981` / `#0EA5A4` (**Sovereign Lattice Teal** — Zekko's ownable post-quantum verification & active-state signature hue; WCAG AA checked against `#06080B` and `#021A17` button ink)
   - `--brand-signal`: `#D97706` (**Vault Gold / Amber** — reserved strictly for quantum-vulnerability warnings & pending states)
   - `--semantic-danger`: `#EF4444` (Tamper/attack rejection & critical exposure)
   - *Light mode (`[data-theme="light"]`)* supported for `/docs` & reading comfort: `#F8FAFC` alabaster ground, `#0B1220` ink, `#0D9488` deep teal accent.
4. **Typography Pairing (OFL Google Fonts, Tabular Numerals Enforced):**
   - **Display:** `Space Grotesk` (weights 500, 600, 700; tight `-0.03em` tracking for architectural authority)
   - **Body:** `IBM Plex Sans` (weights 400, 500, 600; institutional clarity & international glyph coverage)
   - **Technical / Hashes / Balances:** `IBM Plex Mono` (`font-variant-numeric: tabular-nums` mandatory on all balances, heights, gas, latencies, and addresses)
5. **Layout Concept:** Asymmetric editorial hero on `/` with a live **Cryptographic Verification Strip** (real block height + live WASM ML-DSA-65 proof toggle) rather than a 3-card SaaS template; persistent top navigation bar across the entire app with **Network Pill (`Testnet Live ●`) + One-Click Wallet Connect Drawer + Theme/RPC Selector**.
6. **Signature Element:** The **"Dual-Seal Verification Pill"** — wherever a block, transaction, wallet address, or swap appears, Zekko renders a compact dual-layer seal (`ECDSA/Ed25519 + ML-DSA-65 ✓`) that expands on click to show the exact byte lengths (`64 B + 3,309 B`), BLAKE3 signing preimage, and 1-click **Re-Verify Locally in Browser WASM** button!
7. **Anti-References (Hard Ban):**
   - No purple-to-indigo SaaS gradients or glowing orb blobs.
   - No generic Matrix acid-green hacker rain or cyberpunk clichés.
   - No fake vanity stats ("100,000+ users", "1,000,000 TPS") — every number on `/` MUST come from live testnet RPC or verified `docs/BENCHMARKS_PQ.md`.

### 1.3 Revamped Logo System (`brandkit` + `brand-identity`)
- **Metaphor:** **Interlocked Dual-Lattice Seal** — two parallel forged geometric bars (Classical Curve + Post-Quantum Lattice) joined by a sharp diagonal shear forming a crisp architectural **`Z`** framed inside a chamfered octagon vault boundary.
- **Asset Deliverables (`packages/design-tokens/assets/`):**
  - `zekko-mark.svg` (100×100 geometric grid, filled primitives, `currentColor` + dual-tone teal/platinum variants, tested crisp at `16px`, `32px`, `64px`, `512px`)
  - `zekko-wordmark.svg` (`ZEKKO` tracked geometric lockup)
  - `zekko-lockup-dark.svg` & `zekko-lockup-light.svg`
  - `favicon.svg`, `icon-16/48/128/192/512.png`, `og-card-1200x630.png`
  - `docs/brand/BRAND.md`, `docs/brand/DESIGN.md`, and a `3×3` `/brandkit` visual identity board (`docs/brand/zekko-brandkit-board.png`).

---

## 2. Pillar 2 — Complete End-to-End Matured Chain Checklist (Including What Was Missing!)

Every item needed so an investor, developer, or crypto user feels they are using a **complete, mature L1/PQ ecosystem** (items marked **`[NEW GAP FILLED]`** address Section 4 of the user's request — *"anything I miss"*):

| # | Component | Purpose & User Journey | Status / Target |
|---|---|---|---|
| 1 | **Revamped Brandkit & Design Tokens** | Cohesive institutional identity (`packages/design-tokens`) shared by Web, Extension, Docs, OG cards | Wave 0 (`T01`) |
| 2 | **Deployed Public PQ Testnet Node** | Real persistent `redb` UTXO ledger + FIPS 204 hybrid tx verification + JSON-RPC/REST/WSS + built-in AMM pools (`crates/zekko-testnet-node`) | Wave 1 (`T02`, `T03`) |
| 3 | **Standardized Wallet Connector (`@zekko/provider`)** | `window.zekko` EIP-1193/6963-style provider + React hooks + RPC switcher + dual-mode (Extension OR Zero-Install Web Vault) | Wave 2 (`T04`) |
| 4 | **Chrome MV3 Extension Wallet (Testnet-Wired)** | Connects to any dApp via `window.zekko`, local AES-GCM vault + WASM hybrid signing, live balance/faucet/transfer/swap approval popup | Wave 2 (`T05`) |
| 5 | **Hero Landing Website (`/`)** | Explains quantum risk & Zekko in plain crypto language for masses + live testnet stats + interactive proof demo + `/brag` launch video | Wave 3 (`T06`) |
| 6 | **Block Explorer (`/explorer`)** | Live WSS blocks/txs, universal search, address portfolio, **Dual-Seal FIPS 204 local WASM re-verification** on every tx | Wave 3 (`T07`) |
| 7 | **Testnet Faucet (`/faucet`)** | Anti-abuse rate-limited drip (`100 tZKO` + `500 tUSDC`), 1-click connected wallet fill, instant Explorer tx link | Wave 3 (`T08`) |
| 8 | **Interactive Web Wallet (`/wallet`)** | Create/import/export encrypted hybrid wallet in browser, send `tZKO`, manage RPC connectors, view signed history | Wave 3 (`T08`) |
| 9 | **Testnet Swap DEX (`/swap`)** | Buy/sell `tZKO ↔ tUSDC ↔ tWBTC` via on-chain constant-product AMM (`x*y=k`), slippage control, pool liquidity display, hybrid-signed swap txs | Wave 3 (`T09`) |
| 10 | **Embedded PQ Attack & Benchmark Lab (`/playground`)** | Our proven V0.2 6-scheme signer, live tamper/key-swap attacks, 7-scheme browser WASM benchmark, multi-chain exposure checker | Wave 3 (`T10`) |
| 11 | **Technical Docs Hub (`/docs`)** | Searchable MDX docs: Quickstart, Rust/TS SDK, `ZEKKO_ENV_V1` wire spec, RPC API reference, CBOM/SARIF CI, Security/Audit Scope | Wave 4 (`T11`) |
| 12 | **GitHub & Contributor Hub (`/contribute`)** | Crate matrix, architecture guide, good-first-issues, grant/bounty roadmap, security disclosure | Wave 4 (`T11`) |
| 13 | **`[NEW GAP FILLED]` Live Network Status & Tokenomics Page (`/status`)** | Real-time RPC/WSS health, block time, p50/p95 latency, mempool depth, 21T ZKO halving issuance curve & faucet treasury monitor | Wave 4 (`T12`) |
| 14 | **`[NEW GAP FILLED]` Guided "60-Second First PQ Tx" Onboarding Rail** | Interactive checklist drawer ("1. Create Wallet → 2. Claim Faucet → 3. Send Transfer → 4. Swap tZKO → 5. Verify ML-DSA-65 Proof") that tracks completion in localStorage | Wave 3 (`T08`/`T09`) |
| 15 | **`[NEW GAP FILLED]` One-Click "Add Zekko Testnet" RPC Copy & Developer Starter Kit** | Copyable `chainId`, HTTP RPC, WSS RPC, `curl` / `viem`-style `@zekko/provider` snippet, and `zekko-scan` GitHub Action copy card | Wave 4 (`T11`) |
| 16 | **`[NEW GAP FILLED]` SEO / GEO / AEO + Social OG + `/brag` Launch Video** | `robots.txt` (incl. AI bots), dynamic `sitemap.xml`, `llms.txt`, JSON-LD schemas, Hyperframes 20s launch video (`1920×1080` + `1080×1080`), Web Design Guidelines & `unslop-anything` 0-finding gate | Wave 5 (`T13`, `T14`) |

---

## 3. Architecture & Technical Contracts (Frozen Before Burst Dev Fan-Out)

### 3.1 System Architecture Diagram
```text
┌────────────────────────────────────────────────────────────────────────────┐
│  apps/web (Next.js 15 App Router — Deployed on Vercel / Cloudflare Pages)  │
│  / (Hero) · /explorer · /faucet · /wallet · /swap · /playground            │
│  /docs · /contribute · /status                                             │
│     │                                  │                                   │
│     ├─ @zekko/design-tokens (Brandkit) ├─ @zekko/pq-sdk (262 KiB WASM)     │
│     └─ @zekko/provider (window.zekko + Built-in Web Vault + RPC Switcher)  │
└──────────────┬────────────────────────────────────────┬────────────────────┘
               │ (Optional) window.zekko                │ HTTPS JSON-RPC / REST + WSS
               ▼                                        ▼
┌──────────────────────────────┐     ┌────────────────────────────────────────┐
│ apps/wallet-extension (MV3)  │     │ crates/zekko-testnet-node (Rust/Axum)  │
│ Local AES-GCM + FIPS 204     │     │ Deployed on Railway / Docker           │
│ WASM Signing (0 server keys) │     │  • PersistentLedger (redb) + SMT       │
└──────────────────────────────┘     │  • Real FIPS 204 HybridEnvelope verify │
                                     │  • Mempool + 2s Block Sealer           │
                                     │  • Rate-Limited Faucet Dispenser       │
                                     │  • Constant-Product AMM (tZKO/tUSDC/   │
                                     │    tWBTC)                              │
                                     │  • /rpc (JSON-RPC 2.0), /v1/*, /ws     │
                                     └────────────────────────────────────────┘
```

### 3.2 Canonical Testnet Wire & RPC Contract (`zekko-testnet-1`)
Every Burst Dev touching node, provider, extension, or web MUST conform to these exact contracts:

- **Network Constants:**
  - `chainId`: `"zekko-testnet-1"`
  - `chainName`: `"Zekko PQ Public Testnet"`
  - `nativeCurrency`: `{ name: "Testnet Zekko", symbol: "tZKO", decimals: 18 }` (display helper formats `1 ZKO = 10^18 zek`; testnet UX also supports `tUSDC` 6 decimals & `tWBTC` 8 decimals inside the AMM sandbox)
  - `defaultScheme`: `"hybrid-ed25519-mldsa65"` (also accepts `"hybrid-secp256k1-mldsa65"` for EVM-compatible keys)
  - `txDomain`: `"zekko-testnet-1:tx:v1"`
  - `swapDomain`: `"zekko-testnet-1:swap:v1"`

- **Signed Client Transaction Payload (`SignedTestnetTx`):**
  - Client constructs canonical JSON payload (`TransferIntent` or `SwapIntent`, containing `chain_id`, `from`, `nonce`, `fee_zek`, `expires_at_unix`, and action-specific fields `to`/`amount_zek` OR `pool_id`/`token_in`/`amount_in`/`min_amount_out`).
  - Client signs payload UTF-8 bytes locally in browser WASM via `signEnvelope(keypair, domain, payloadBytes)` → produces standard `HybridEnvelope` (`ZEKKO_ENV_V1`).
  - Client submits `{ envelope: HybridEnvelope }` to `POST /v1/tx/submit` or JSON-RPC `zekko_sendRawHybridTx`.
  - **Node verifies:** (1) `zekko_crypto::agility::verify_envelope(&envelope)` passes BOTH classical & FIPS 204 ML-DSA signatures, (2) `envelope.domain` matches `zekko-testnet-1:*`, (3) signer's derived `zk1...` address matches `intent.from`, (4) `nonce == expected_nonce(from)` (replay protection!), (5) `expires_at_unix >= now`, (6) sufficient balance + fee (`>= 0.001 tZKO`).
  - **Security invariant:** Private keys NEVER leave browser memory or encrypted vault; node never accepts raw private keys on any endpoint.

- **REST + JSON-RPC 2.0 Surface (`crates/zekko-testnet-node`):**
  | Endpoint / JSON-RPC Method | Method | Response |
  |---|---|---|
  | `GET /health` | REST | `{ status: "ok", chain_id, height, uptime_secs, version }` |
  | `GET /v1/info` / `zekko_chainInfo` | REST/RPC | `{ chain_id, height, state_root, total_issued_zek, max_supply_zek, total_txs, pq_verified_txs, avg_block_time_ms, faucet_treasury_zek }` |
  | `GET /v1/blocks?limit=20&cursor=` / `zekko_getLatestBlocks` | REST/RPC | Paginated `BlockSummary[]` (`height`, `hash`, `prev_hash`, `state_root`, `timestamp_unix`, `tx_count`, `pq_tx_count`, `block_reward_zek`) |
  | `GET /v1/blocks/:height` / `zekko_getBlockByHeight` | REST/RPC | Full `BlockDetail` with included `TxRecord[]` |
  | `GET /v1/txs?limit=20` / `zekko_getLatestTxs` | REST/RPC | Recent `TxRecord[]` |
  | `GET /v1/tx/:txid` / `zekko_getTx` | REST/RPC | Full `TxRecord` **including raw `HybridEnvelope`** so Explorer can re-verify locally in browser WASM! |
  | `GET /v1/address/:addr` / `zekko_getAddressSummary` | REST/RPC | `{ address, nonce, balances: { tZKO, tUSDC, tWBTC }, tx_count, txs: TxRecord[] }` |
  | `POST /v1/faucet` / `zekko_requestFaucet` | REST/RPC | Body `{ address }`; rate-limited 1 req / 10 min per IP & per address (`429` with `retry_after_secs`); dispenses `100 tZKO` + `500 tUSDC`; returns `{ tx_id, height_hint, amounts }` |
  | `POST /v1/tx/submit` / `zekko_sendRawHybridTx` | REST/RPC | Body `{ envelope }`; verifies hybrid sig + nonce + balance; admits to mempool; returns `{ tx_id, status: "pending" }` |
  | `GET /v1/pools` / `zekko_getPools` | REST/RPC | AMM pools (`tZKO-tUSDC`, `tZKO-tWBTC`) with reserves, spot price, 24h volume, fee bps (`30`) |
  | `GET /v1/swap/quote?pool=&token_in=&amount_in=` | REST | Deterministic constant-product quote (`amount_out`, `price_impact_bps`, `fee_amount`, `min_amount_out_1pct`) |
  | `POST /v1/swap/submit` / `zekko_sendRawSwapTx` | REST/RPC | Body `{ envelope }` wrapping `SwapIntent`; verifies hybrid sig; executes AMM swap on next block |
  | `GET /ws` | WebSocket | Live push stream of `{ type: "block", data }` and `{ type: "tx", data }` events |

- **`window.zekko` Wallet Connector API (`@zekko/provider`):**
  ```ts
  interface ZekkoProvider {
    readonly isZekko: true;
    readonly version: '1.0.0';
    request<T = unknown>(args: { method: ZekkoRpcMethod; params?: unknown[] | Record<string, unknown> }): Promise<T>;
    on(event: 'accountsChanged' | 'chainChanged' | 'disconnect', handler: (...args: unknown[]) => void): void;
    removeListener(event: string, handler: (...args: unknown[]) => void): void;
  }
  // Standard methods:
  // 'zekko_requestAccounts' -> Promise<{ address: string; scheme: string; keyIdHex: string; ethAddress?: string }[]>
  // 'zekko_accounts'        -> Promise<...>
  // 'zekko_chainId'         -> Promise<string>
  // 'zekko_signEnvelope'    -> Promise<HybridEnvelope>  (params: { domain: string; payloadUtf8: string })
  // 'zekko_switchRpc'       -> Promise<{ rpcUrl: string; chainId: string }>
  ```

---

## 4. Wave & Tracer-Bullet Ticket Graph (`to-tickets` Dependency DAG)

Every ticket below is a **vertical tracer-bullet slice** with disjoint file ownership and runnable acceptance gates, stored individually in [`docs/plans/v1-tickets/`](v1-tickets/).

```mermaid
flowchart TD
  T01["T01: Brandkit, Logo SVGs & Design Tokens"]
  T02["T02: Testnet Node Core (Ledger + Hybrid Verify + RPC/WSS)"]
  T03["T03: Testnet Faucet, AMM Swap Pools & Docker/Railway Deploy"]
  T04["T04: @zekko/provider Connector & Dual-Mode Web Vault"]
  T05["T05: Chrome MV3 Extension window.zekko Bridge & Testnet Sync"]
  T06["T06: Unified Web Shell + Hero Landing Page (/)"]
  T07["T07: Live Block Explorer (/explorer) + Local WASM Proof Verify"]
  T08["T08: Faucet (/faucet), Web Wallet (/wallet) & 60s Onboarding Rail"]
  T09["T09: Testnet DEX Swap Sandbox (/swap)"]
  T10["T10: Branded PQ Playground & Attack Lab (/playground)"]
  T11["T11: Technical Docs (/docs) & GitHub Contribute Hub (/contribute)"]
  T12["T12: Live Network Status & Tokenomics Page (/status)"]
  T13["T13: SEO/GEO/AEO Optimization + /brag Hyperframes Launch Video"]
  T14["T14: Full E2E Playwright QA, Unslop/Design Audit & Live Deployment"]

  T01 --> T06
  T01 --> T05
  T02 --> T03
  T02 --> T04
  T03 --> T07
  T03 --> T08
  T03 --> T09
  T03 --> T12
  T04 --> T05
  T04 --> T06
  T06 --> T07
  T06 --> T08
  T06 --> T09
  T06 --> T10
  T06 --> T11
  T06 --> T12
  T07 --> T13
  T08 --> T13
  T09 --> T13
  T10 --> T13
  T11 --> T13
  T12 --> T13
  T05 --> T14
  T13 --> T14
```

### Wave Execution Schedule (Parallel Burst Dev Dispatch Plan)

| Wave | Parallel Tickets | Burst Dev Count | Model Recommendation | What Is Demoable at Wave End |
|---|---|---:|---|---|
| **Wave 0** | `T01` (Brandkit + Tokens), `T02` (Testnet Node Core) | 2 | `Gemini Hydrogen (High)` | New SVG Logo/Brandkit Board + `zekko-testnet-node` producing blocks & verifying real FIPS 204 txs locally |
| **Wave 1** | `T03` (Faucet + AMM + Docker/Railway), `T04` (`@zekko/provider`) | 2 | `Gemini Hydrogen (High)` | Live deployed public HTTPS/WSS Testnet RPC with faucet & AMM pools + `@zekko/provider` SDK tested |
| **Wave 2** | `T05` (Chrome Extension `window.zekko`), `T06` (Unified Web Shell + Hero `/`) | 2 | `Gemini Hydrogen (High)` | Revamped Hero site live + Chrome Extension connecting & signing on testnet |
| **Wave 3** | `T07` (`/explorer`), `T08` (`/faucet` + `/wallet`), `T09` (`/swap`), `T10` (`/playground`) | 4 | `Gemini Hydrogen (High)` | **Full interactive testnet loop:** Create Wallet → Faucet → Transfer → Buy/Sell Swap → Inspect & Re-Verify FIPS 204 Proof on Explorer! |
| **Wave 4** | `T11` (`/docs` + `/contribute`), `T12` (`/status`) | 2 | `Gemini Hydrogen (High)` | Complete developer portal, contributor hub, and live network status/tokenomics dashboard |
| **Wave 5** | `T13` (SEO/GEO + `/brag` Video), `T14` (E2E Playwright + Unslop/A11y/Security + Production Deploy) | 2 | `Gemini Hydrogen (High)` | **Seed-ready public launch:** live domain, live testnet, 20s launch video, 0 unslop/a11y/CVE findings, green E2E suite |

---

## 5. Non-Negotiable Quality & Security Gates (Every Wave)

1. **Rust Workspace:** `export PATH="/opt/homebrew/opt/rustup/bin:$PATH"`; `#![deny(unsafe_code)]`; `unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"` in non-test code; `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`, `RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps`.
2. **Cryptographic Honesty:** ZERO private keys transmitted over HTTP/WSS/RPC; every transfer and swap on testnet MUST carry a verified `HybridEnvelope` signed in browser WASM or Chrome Extension; external 3rd-party audit status remains transparently disclosed.
3. **UI/UX & Accessibility:** `unslop-anything` `detect.js` = `0` findings; Vercel `/web-design-guidelines` audit = `0` P0/P1 findings; WCAG 2.1 AA contrast + `:focus-visible` + `prefers-reduced-motion`; `375px` mobile + `1280px` desktop zero horizontal overflow.
4. **Security & Supply Chain:** `trivy fs` = `0` MEDIUM/HIGH/CRITICAL CVEs/secrets/misconfigs; `gitleaks` = `0` leaks; strict CSP headers (`'wasm-unsafe-eval'`, zero unsafe inline scripts); faucet IP + address rate-limiting + max request body caps (`<= 256 KiB`) on `zekko-testnet-node`.
5. **SEO / GEO / AEO:** `seo_loop.py` audit P0/P1 warnings = `0`, validated JSON-LD schemas, `sitemap.xml`, `robots.txt`, `llms.txt`, OG social cards.
6. **SPDX & Clean Git:** Every `.rs`, `.ts`, `.tsx` file has `// SPDX-License-Identifier: MIT OR Apache-2.0`; `seed/` stays strictly local & gitignored.

---

## 6. Wave Execution Status Log
- **Wave 0 (`T01`, `T02`) — PASSED (2026-12-19):** `@zekko/design-tokens` built & 7/7 WCAG/SVG/PNG tests passed; `docs/brand/{BRAND.md,DESIGN.md,zekko-brandkit-board.png}` + `docs/assets/logo/*` updated; `zekko-testnet-node` compiled cleanly with `fmt`, `clippy -D warnings`, `cargo test` (2/2 e2e passed), `RUSTDOCFLAGS="-D warnings"`, `unslop` (0 findings), and SPDX check passed.
- **Wave 1 (`T03`, `T04`) — PASSED (2026-12-19):** `zekko-testnet-node` extended with rate-limited faucet, checked `u128` constant-product AMM (`tZKO-tUSDC`, `tZKO-tWBTC`), `/metrics` + `/v1/metrics`, 4/4 integration tests passed, `Dockerfile.testnet` (`trivy config`: 0 misconfigs) + `docker-compose.testnet.yml` + `railway.toml` created (native `--release --locked` build & HTTP smoke passed; Docker Desktop daemon not running on host); `@zekko/provider` built & 11/11 Vitest tests passed with strict TS, 0 `any` leaks, and full DTO parity.
- **Wave 2 (`T05`, `T06`) — PASSED (2026-12-19):** `apps/wallet-extension` brand revamp + least-privilege `window.zekko` bridge + live Testnet sync built & verified (37/37 Jest tests, `verify-extension` OK); `apps/web` unified Next.js 15 App Router shell + Hero `/` built cleanly with strict CSP & WASM bundling; `unslop-anything` `detect.js` = `0` findings across 43 files (`apps/web/src`, `apps/wallet-extension/src`); `./scripts/check_spdx_headers.sh` passed.
- **Wave 3 (`T07`, `T08`, `T09`, `T10`) — PASSED (2026-12-19):** `/explorer` (block/tx/address + browser WASM re-verification), `/faucet`, `/wallet`, `/swap` (checked BigInt AMM quote preview + WASM-signed swap), and `/playground` (PQ key-swap attack lab) all built, typechecked, and verified end-to-end against live `zekko-testnet-node`.
- **Wave 4 (`T11`, `T12`) — PASSED (2026-12-19):** `/docs` (8 static guides + search), `/contribute`, and `/status` (5 browser-measured HTTP/WSS probes + 21T ZKO halving curve SVG) built, typechecked, and verified.
- **Wave 5 (`T13`, `T14`) — PASSED (2026-12-19, ready for deploy):** SEO/GEO/AEO (`robots.ts`, `sitemap.ts`, `llms.txt`, JSON-LD across all routes), 20s Hyperframes launch video (`apps/web/public/media/zekko-launch.mp4`, `1.16 MiB` 1920×1080 + poster), `apps/web/e2e/testnet-journey.spec.ts` (**3 passed, 1 intentional skip, 0 failed in 9.3s** on desktop & mobile Chrome against live release node), `unslop-anything` `0` findings, `SPDX` OK, `postcss` bumped to `^8.5.23` (`trivy fs` **0 CVEs/secrets/misconfigs** on `apps/web/package-lock.json`), and full Rust workspace green (`fmt`, `clippy -D warnings`, `test --all-features`, `doc -D warnings`). Fixed unbound `this.fetchImpl` (`Illegal invocation`) in `ZekkoRpcClient`, SSR/client hydration mismatch (#418) + `rpcReady` gating across `ZekkoProvider` and 9 UI consumers, `/v1/tx/` E2E polling path, and wallet mount balance refresh.
