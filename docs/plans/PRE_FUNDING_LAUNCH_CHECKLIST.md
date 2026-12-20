# Zekko — Pre-Funding Launch Checklist

> **Last Updated:** 2026-12-20 · **Release Baseline:** `v1.0.1-testnet`  
> **Status:** Tracking the 4 pre-funding launch milestones in execution order.  
> **Live QA Baseline:** [`docs/QA_REPORT_LIVE.md`](../QA_REPORT_LIVE.md) (`10/10` API contract + `10/10` Playwright zero-skip live QA).

---

## 1. Domain Acquisition for Zekko

Authoritative RDAP clearance screened **2026-12-20** across Verisign, Google Registry, PIR, Identity Digital, and CentralNic RDAP endpoints.

> **Note:** RDAP responses are availability screening only; confirm final registration availability, premium-tier flags, and renewal pricing at registrar checkout (**Cloudflare Registrar** or **Porkbun**) before any public announcement.

### Primary Recommendation

| Domain | RDAP Status | Notes |
|---|---|---|
| **`zekko.network`** | **AVAILABLE** (RDAP 404) | Matches existing canonical `NEXT_PUBLIC_SITE_URL` / `robots.txt` / `sitemap.xml` / `llms.txt` across the repo; crypto-native TLD. |

### Companion / Defensive Available Domains (ALL RDAP 404)

| Domain | Strategic Purpose |
|---|---|
| `zekko.app` | Web Wallet / dApp companion |
| `zekkopq.com` | `.com` brand defense + PQ clarity |
| `zekkopq.io` | Developer / protocol defensive registration |
| `zekkopq.dev` | Engineering / SDK defensive registration |
| `zekkopq.xyz` | Web3 defensive registration |
| `zekko.sh` | CLI / developer `curl` install vanity domain |
| `zekko.security` | Institutional PQ custody / CBOM scanner positioning |
| `zekkolabs.com` | Company / foundation entity domain |
| `zekkolabs.io` | Company / foundation technical domain |
| `zekko.build` | Builder / ecosystem portal defense |
| `zekkochain.com` | Brand defense |
| `getzekko.com` | Marketing redirect defense |
| `usezekko.com` | Marketing redirect defense |

### Taken (Unavailable)

`zekko.com`, `zekko.io`, `zekko.dev`, `zekko.ai`, `zekko.xyz`, `zekko.org`.

### Action Items

- [ ] Register **`zekko.network`** (primary) at Cloudflare Registrar or Porkbun with DNSSEC + auto-renew enabled.
- [ ] Register defensive companions (`zekko.app`, `zekkopq.com`, `zekko.sh`, `zekko.security`, and entity domains `zekkolabs.com` / `zekkolabs.io` as budgeted).
- [ ] Point `zekko.network` nameservers to Cloudflare DNS for unified routing, TLS, email routing, and subdomain management.

---

## 2. Subdomain Ecosystem Architecture & Deployment

Once `zekko.network` is registered, deploy the full subdomain layout across Vercel and Railway:

| Hostname | Target / Hosting | Role & Routing |
|---|---|---|
| **`zekko.network`** (`www.zekko.network` 301 → apex) | Vercel | Hero Landing, PQ Narrative, Launch Video, SEO/GEO/AEO hub |
| **`wallet.zekko.network`** | Vercel custom domain + Next.js host middleware rewrite → `/wallet` | PQ Web Wallet, Vault, Faucet & MetaMask / Phantom / Zekko connectors |
| **`explorer.zekko.network`** | Vercel custom domain + Next.js host middleware rewrite → `/explorer` | Live PQ Block Explorer |
| **`app.zekko.network`** | Vercel custom domain + Next.js host middleware rewrite → `/swap` (or app hub) | Full Testnet Suite — Swap DEX, Faucet, PQ Attack Lab, Network Status |
| **`docs.zekko.network`** | Vercel custom domain + Next.js host middleware rewrite → `/docs` | Technical Docs, Testnet RPC Reference, Contribute Hub |
| **`rpc.zekko.network`** | Railway custom domain CNAME → `zekko-testnet-node` | Public RPC & WebSocket (`https://rpc.zekko.network`, `wss://rpc.zekko.network/ws`) |

### Required Cutover Config Updates

- [ ] Update Railway `ZEKKO_CORS_ORIGINS` to allowlist all `*.zekko.network` origins (`https://zekko.network`, `https://wallet.zekko.network`, `https://explorer.zekko.network`, `https://app.zekko.network`, `https://docs.zekko.network`).
- [ ] Update Vercel env vars:
  - `NEXT_PUBLIC_ZEKKO_RPC_URL=https://rpc.zekko.network`
  - `NEXT_PUBLIC_SITE_URL=https://zekko.network`
- [ ] Update `AddTestnetCard.tsx` RPC and explorer URLs to `https://rpc.zekko.network` and `https://explorer.zekko.network`.
- [ ] Add Next.js host-based middleware rewrites for `wallet.`, `explorer.`, `app.`, and `docs.` subdomains, and 301 redirect `www.zekko.network` → `https://zekko.network`.
- [ ] Re-run live QA (`QA_MODE=live`) against `https://zekko.network` and `https://rpc.zekko.network` (HTTP 200, CORS, WSS handshake, faucet drip, swap, transfer).

---

## 3. Custom Domain Email & Launch Social Channels

### Custom Domain Email (`zekko.network`)

- [ ] Configure **Cloudflare Email Routing** (free) or **Google Workspace** on `zekko.network`.
- [ ] Provision aliases forwarding to `codebyte.devs@gmail.com`:
  - `founders@zekko.network`
  - `grants@zekko.network`
  - `security@zekko.network`
  - `hello@zekko.network`
- [ ] Publish DNS authentication records: **SPF**, **DKIM**, and **DMARC** (`v=DMARC1; p=quarantine;` initially, tighten to `p=reject` after verification).
- [ ] Configure Gmail **"Send mail as"** alias for outbound replies from `@zekko.network` addresses.

### Launch Social Channels

- [ ] **X (Twitter):**
  - Reserve **`@zekkonetwork`** (fallback: **`@zekkopq`**).
  - Bio + links to `https://zekko.network` and GitHub (`https://github.com/codebytelabs/Zekko`).
  - Pin 20s launch video (`apps/web/public/media/zekko-launch.mp4`) + PQ Attack Lab thread.
- [ ] **Reddit:**
  - Create **`r/zekko`** community.
  - Prepare technical launch posts (pure-Rust FIPS 204 benchmarks + interactive browser WASM proof verifier) for:
    - `r/rust`
    - `r/cryptography`
    - `r/ethdev`
    - `r/solana`
    - `r/CryptoTechnology`

---

## 4. Grants & Seed Fundraising Execution

### Immediate Non-Dilutive Grants (Submit First)

| Program | Deadline / Cadence | Typical Range | Status |
|---|---|---|---|
| **NLnet NGI0 Core** | **Jan 3, 2027** | €5k–€50k+ | [ ] Prepare & submit |
| **Ethereum Foundation ESP** | Rolling | $25k–$150k+ | [ ] Prepare & submit |
| **Solana Foundation Grants** | Rolling | $25k–$250k | [ ] Prepare & submit |
| **OpenSats** | Rolling | $25k–$100k+ | [ ] Prepare & submit |
| **Binance $10M PQC Program** | Rolling | Program-dependent | [ ] Prepare & submit |

### Crypto Accelerators & Pre-Seed Pipeline

- [ ] **Alliance DAO**
- [ ] **Orange DAO**
- [ ] **a16z CSX**
- [ ] **Cyber Fund**
- [ ] **Robot Ventures**
- [ ] **Quantonation**
