# T13: Technical SEO / GEO / AEO Optimization (`/seo-router`) & Launch Video (`/brag`)

**Wave:** 5 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T07`, `T08`, `T09`, `T10`, `T11`, `T12` (All web routes complete)

## What to Build
Make the entire Zekko web ecosystem discoverable by Google, AI search engines (ChatGPT, Claude, Perplexity — GEO/AEO), and social platforms, AND produce a sharp 20-second Hyperframes launch video (`/brag`) embedded on `/` and ready for Seed investor emails & X/LinkedIn launch posts.

## Exclusive File Ownership
- `apps/web/src/app/robots.ts` (NEW)
- `apps/web/src/app/sitemap.ts` (NEW)
- `apps/web/public/llms.txt` (NEW)
- `apps/web/src/components/seo/JsonLd.tsx` (NEW)
- `apps/web/src/app/**/page.tsx` (metadata & JSON-LD wiring ONLY)
- `brag-output/**` + `apps/web/public/media/zekko-launch.mp4` (NEW — Hyperframes rendered video + poster frame)

## Technical Specification
1. **Technical SEO, GEO & AEO (`seo-router` checklist):**
   - `robots.ts`: explicitly allows `Googlebot`, `Bingbot`, `GPTBot`, `ClaudeBot`, `PerplexityBot`, `OAI-SearchBot`; points to `/sitemap.xml`.
   - `sitemap.ts`: dynamically enumerates `/`, `/explorer`, `/faucet`, `/wallet`, `/swap`, `/playground`, `/docs`, all `/docs/[slug]`, `/contribute`, `/status` with accurate `<lastmod>`.
   - `public/llms.txt`: concise machine-readable summary of Zekko PQ architecture, FIPS 204 benchmarks, CBOM/SARIF scanner, and live Testnet RPC endpoints for AI assistants.
   - Unique `<title>` (50–60 chars), `<meta name="description">` (140–160 chars), canonical URL, OpenGraph + Twitter large-image card (`og-card-1200x630.png`) on every page.
   - Validated JSON-LD schemas via `JsonLd.tsx`: `Organization` + `SoftwareApplication` + `FAQPage` on `/`; `TechArticle` + `BreadcrumbList` on `/docs/[slug]`; `WebApplication` on `/explorer`, `/wallet`, `/swap`, `/playground`.
2. **Launch Video (`/brag` + Hyperframes CLI):**
   - Follow `~/skills/brag/SKILL.md`: inspect project -> write `brag-output/brag-plan.md` (20s storyboard: 0–4s Quantum Threat Hook → 4–10s Live Dual-Curve Hybrid Wallet & Swap on Testnet → 10–15s Cross-Leg PQ Attack Rejected in `0.5 ms` → 15–20s Offline CBOM/SARIF Scanner + Zekko Seal Outro) -> compose & validate with `hyperframes check` -> render `1920×1080` landscape (and `1080×1080` square social cut) -> place optimized `.mp4` + poster image in `apps/web/public/media/` and embed cleanly in Hero `LaunchVideoSection` (`preload="metadata"`, muted controls, `prefers-reduced-motion` safe).
3. **Run SEO Audit Loop:** Execute `python3 ~/skills/seo-router/scripts/seo_loop.py audit http://127.0.0.1:3000 --mode both` against running production build and fix all P0/P1 findings to `0`.

## Acceptance Criteria
- [ ] `robots.txt`, `sitemap.xml`, `llms.txt`, and JSON-LD validate cleanly with 0 P0/P1 SEO/GEO warnings.
- [ ] Hyperframes launch video renders cleanly (`1920×1080` + `1080×1080`), plays in Hero section without hurting LCP (`preload="metadata"`), and passes `hyperframes check`.
- [ ] `npm run build` passes cleanly.
