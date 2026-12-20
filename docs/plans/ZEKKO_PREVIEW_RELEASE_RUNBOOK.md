# Zekko Scan Developer Preview — Release Runbook (L07 &amp; L08)

**Plan reference:** [`ZEKKO_DEVELOPER_PREVIEW_LAUNCH.md`](ZEKKO_DEVELOPER_PREVIEW_LAUNCH.md) · **Baseline SHA:** `5550879a` · **Status:** Ready for staging execution (no deploy, tag, or publish authorized by this file).

> **Rules:** Use immutable image digests and Vercel deployment IDs — never `:latest` or `/health` alone as version proof. Never mount production volumes into staging. Never run `scripts/qa/api-contract.mjs` against production (it exercises POST routes even without `--with-faucet`). Never disable CORS allowlists or faucet cooldown limits to make checks pass.

**Pre-merge trigger verification (2026-12-20):**
- **Vercel Git builds:** `vercel.json` sets `"git": { "deploymentEnabled": false }` across all branches (including `main`), preventing broken root-directory Git auto-deploys (`NEXT_NO_VERSION` where root `.` has no `next` dependency). Web deploys use explicit prebuilt CLI deploys from `apps/web` (`vercel build --prod && vercel deploy --prebuilt --prod`) after building `wasm-pack`, `@zekko/pq-sdk`, `@zekko/design-tokens`, and `@zekko/provider`.
- **Railway production node:** Verified live via Railway API (`zekko-testnet-node` `99891cff-5fa7-4a6c-bdc3-83ff2eeb7f4e`, deployment `32e8c0c3-e08f-49e8-a325-66f7aef1c3ba`): source image is pinned to immutable SHA tag `ghcr.io/codebytelabs/zekko-testnet-node:0d3f753bcb7d1b5bde27a2b7f41c5edaf74bcc69` (not `:latest`, no Git auto-redeploy).
- **GHCR publishing:** `.github/workflows/publish-testnet-node.yml` publishes only immutable commit-SHA tags (`ghcr.io/codebytelabs/zekko-testnet-node:${{ github.sha }}`) on `main` pushes — no mutable `:latest` tag overwrite.
- **RPC-switch signing guard:** `packages/zekko-provider` (`runGuardedSubmission` + pinned-URL `ZekkoRpcClient`) now verifies `(gen, rpcUrl, address)` both before signing and immediately before submission so mid-flight RPC/account switches cancel cleanly instead of posting to a newly selected endpoint.

---

## 1. Release Evidence Sheet (L07)

Fill every cell before requesting L08 sign-off.

| Field | Value (fill on release candidate) |
|---|---|
| Release tag (immutable) | `v0.1.0-scanner` *(pending maintainer creation)* |
| Source commit SHA (full) | `<TBD — baseline 5550879a>` |
| Web deploy ID (Vercel) | `<TBD>` |
| Web deploy URL | `<TBD — staging / prod>` |
| Node image digest (GHCR) | `ghcr.io/codebytelabs/zekko-testnet-node@sha256:<TBD>` |
| Node deploy ID (Railway) | `<TBD>` |
| Chain ID | `zekko-testnet-1` |
| Backup ref (isolated snapshot) | `<TBD — age, byte size, storage location>` |
| Named release owner | `<TBD>` |
| `rustc -Vv` | `rustc 1.100.1 (20ddd0171 2026-11-25)` *(re-capture on CI runner in L00)* |
| `cargo -V` | `cargo 1.100.1 (3acc79c0c 2026-11-05)` |
| `node -v` / `npm -v` | `v22.20.0` / `10.9.3` |
| `wasm-pack --version` | `0.15.1` |
| Staging allowed origin | `<TBD — exact origin, no wildcard>` |
| Faucet cooldown / IP limit | `ZEKKO_FAUCET_COOLDOWN_SECS=600` (non-zero verified) |
| TLS / WSS / proxy config | `<TBD — verified wss://, ZEKKO_TRUST_PROXY_HOPS>` |
| Restart policy verified | `ON_FAILURE` (max 10 retries per `railway.toml`) |

---

## 2. Staging Verification Commands (L07)

### 2.1 Local disposable suite (cooldown `0` and `600` phases)

Uses disposable `/tmp/zekko-qa-cd*` volumes only.

```bash
export PATH="/opt/homebrew/opt/rustup/bin:$PATH"
./scripts/qa/run-local.sh
```

Record pass/fail summary for `BUILD`, `BE`, `FE-U`, `API-CD0`, `FE-E-CD0`, `API-CD600`, and `FE-E-CD600`. Confirm **zero unexpected skips**.

### 2.2 Staging Playwright suite (`QA_MODE=live`)

```bash
cd apps/web
QA_MODE=live \
  PLAYWRIGHT_BASE_URL="$STAGING_WEB_URL" \
  ZEKKO_E2E_RPC_URL="$STAGING_RPC_URL" \
  npx playwright test
```

Record the exact Playwright projects executed (`desktop` 1280×800, `mobile` 390×844) and preserve HTML/trace artifacts.

### 2.3 Staging API contract suite (**STAGING ONLY**)

> **Warning:** `scripts/qa/api-contract.mjs` sends POST requests (including `/v1/faucet`, `/v1/tx/submit`, `/rpc`) even without `--with-faucet`. Run against **staging only** unless the maintainer approves a specific bounded production smoke.

```bash
QA_ALLOWED_ORIGIN="$STAGING_WEB_URL" \
ZEKKO_E2E_RPC_URL="$STAGING_RPC_URL" \
  node scripts/qa/api-contract.mjs
```

---

## 3. Manual Staging Replay Checklist (Disposable Vault Only)

Use a fresh test-only vault. **Never record seeds, mnemonics, or passphrases in logs, screenshots, or evidence files.**

- [ ] **Vault creation:** Verify 14-char passphrase rejected, 15-char accepted, spaces/paste preserved; warning `Testnet only. Do not use a wallet or seed that holds real assets.` visible before create/import.
- [ ] **Faucet (exact drip):** Claim `100 tZKO` + `500 tUSDC`; confirm receipt shows drip amounts, confirmation announcement fires once per tx ID without stale total, and polling completes if WebSocket is blocked.
- [ ] **Transfer:** Send test amount; record exact fee (`>= 0.001 tZKO`) and balance delta.
- [ ] **Swap (`tZKO/tUSDC` default):** Record separate pool fee, network fee, minimum received, price impact (`Under 0.01%` when bps = 0 for nonzero input), and verify late/offline quotes cannot sign.
- [ ] **Explorer browser re-verification:** Open the tx detail page and run local WASM signature verification (label as signature verification only).
- [ ] **Restart persistence:** Restart the staging node container; verify existing confirmed tx history and balances remain readable.
- [ ] **Cooldown &amp; recovery:** Verify 429 cooldown messaging (`scope=address` / `ip`), wallet lock/unlock, wrong passphrase (previous vault intact), and legacy encrypted backup import.
- [ ] **Diagnostics hygiene:** Inspect console logs, network traces, and node logs to confirm zero secret values leaked.
- [ ] **Responsive &amp; RPC failure UX:** Verify desktop (1280 px) and mobile (375 px), light/dark themes, cold navigation (no premature `Offline` flash), and slow/failed RPC handling. Verify `/docs/cbom-scanner` and `/playground` work with RPC unavailable.

---

## 4. Isolated `redb` Backup Restore Rehearsal

**Never overwrite the live `/data` volume.** Always restore onto a fresh disposable volume.

1. Record the source backup reference, creation timestamp (age), checksum (`sha256sum`), and known confirmed `tx_id` + block height at the snapshot boundary.
2. Create an isolated restore directory/volume:
   ```bash
   RESTORE_DIR="/tmp/zekko-restore-rehearsal-$(date +%Y%m%d%H%M%S)"
   mkdir -p "${RESTORE_DIR}"
   cp "<path-to-verified-testnet.redb>" "${RESTORE_DIR}/testnet.redb"
   ```
3. Start the **last known-good immutable node image digest** against `${RESTORE_DIR}` on an isolated local port:
   ```bash
   docker run --rm --name zekko-restore-check \
     -p 127.0.0.1:27657:26657 \
     -v "${RESTORE_DIR}:/data" \
     -e ZEKKO_LISTEN=0.0.0.0:26657 \
     -e ZEKKO_DATA_DIR=/data \
     "ghcr.io/codebytelabs/zekko-testnet-node@sha256:<LAST_KNOWN_GOOD_DIGEST>"
   ```
4. Measure restore time and verify:
   - `GET http://127.0.0.1:27657/health` returns `200` and `chain_id == "zekko-testnet-1"`.
   - `GET http://127.0.0.1:27657/v1/info` height is `&gt;=` snapshot boundary height.
   - `GET http://127.0.0.1:27657/v1/tx/<SAMPLED_TX_ID>` returns the confirmed transaction intact.
5. Stop container, restart it once against the same `${RESTORE_DIR}`, and re-verify the sampled tx persists across restart.
6. Remove `${RESTORE_DIR}` when complete and record backup age + restore elapsed seconds in the Evidence Sheet.
7. If a live production volume restore is ever required, **STOP** and obtain explicit maintainer authorization first. Never choose a chain reset as a rollback shortcut.

---

## 5. 24-Hour Read-Only Canary Plan

> Canary target is a **release gate**, not a public SLA.

Run read-only probes only against the public candidate for 24 hours continuously:

| Target | Interval | Checks |
|---|---|---|
| `GET $NODE_URL/health` | Every `60 s` | HTTP `200`, `status == "ok"`, `chain_id == "zekko-testnet-1"` |
| `GET $NODE_URL/v1/info` | Every `60 s` | HTTP `200`, `chain_id == "zekko-testnet-1"`, monotonic `height` (no unexplained regression), advance within `120 s` (default `30 s` idle heartbeat) |
| `GET $WEB_URL/` | Every `60 s` | HTTP `200`, expected title `Zekko Scan`, zero premature `Offline` text in SSR HTML |
| `GET $WEB_URL/docs/cbom-scanner` | Every `60 s` | HTTP `200` |
| `WSS $NODE_WS_URL/ws` handshake | Every `5 min` | Upgrade succeeds cleanly and closes with code `1000` |

- **Pass target:** `≥ 99%` expected samples succeed; `0` chain-ID mismatches; `0` unexplained height regressions; `0` continuous height stalls `&gt; 120 s`.
- **Alert triggers:** Page named release owner on **3 consecutive failures** OR **&gt; 120 s height stall**.
- **Independence check:** Confirm `/docs/cbom-scanner` and `/playground` continue working with RPC blocked/unavailable.

---

## 6. Rollback Procedure

1. **Halt announcements immediately** (social, issues, external links).
2. **Web rollback:** Revert Vercel production alias to the last known-safe deployment ID recorded prior to release, OR narrow navigation to docs/playground only. Mark live testnet demo unavailable with honest copy; do not re-enable superseded custody claims.
3. **Preserve state:** Do **not** delete, reset, or overwrite the live Railway `/data` volume.
4. **Node rollback (only if required):** Redeploy the recorded compatible immutable image digest **after** confirming it boots cleanly on an isolated staging restore copy.
5. **Incident record:** Log start/end timestamps, failing probes, affected commit/digest, and mitigation steps. Do not state a root cause from `/health` alone. Re-run affected L07 checks before reopening.

---

## 7. L08 Go/No-Go Matrix (Maintainer Sign-Off Only)

| Track | Decision | Required Evidence | Sign-Off |
|---|---|---|---|
| **Scanner GO** | `[ ] GO  [ ] NO-GO` | Unauthenticated install verified (`v0.1.0-scanner` tag or registry); L01 fixture CycloneDX 1.6 + SARIF 2.1.0 schema checks + real GitHub SARIF ingestion pass; fresh-repo quickstart works; zero open release-critical correctness/privacy issues; exact artifact + SHA recorded. | `<Maintainer / Date>` |
| **Live demo GO** | `[ ] GO  [ ] NO-GO` | Scanner GO **plus** L03–L07 pass, including legacy vault recovery and 24 h canary. If failed: ship scanner + standalone playground only, remove failing flows from nav, and label direct links honestly. | `<Maintainer / Date>` |
| **SDK distribution GO** | `[ ] GO  [ ] SOURCE PREVIEW` | Isolated TS + browser consumer smoke passed on both `wasm` and `wasm-node` payloads; published artifacts match docs. Otherwise label `Source preview` and link tested example. | `<Maintainer / Date>` |
| **Custody** | **`NO-GO`** | Remains evaluation-only. Separate future gates required: independent security audit scoped to implementation &amp; integration, reviewed key management/recovery, operational controls, explicit maintainer acceptance. No production assets or customer secrets. | Locked NO-GO |

### 7.1 Five-Developer Pilot Metrics (Post-GO)

Invite **5** relevant AppSec / platform engineers (Rust/TS). No forced telemetry; collect volunteered outcomes/issues only.

| Metric | Target | Observed |
|---|---|---|
| Independent clean installs/scans in own or approved example repo (within 2 weeks) | `3 / 5` | `<TBD>` |
| CI integrations kept active for ≥ 1 week | `2 / 5` | `<TBD>` |
| Independent review of scanner output or SDK integration | `1` | `<TBD>` |
| Time to first usable fixture report | `≤ 10 min` | `<TBD>` |
| False-positive themes &amp; setup friction notes | Logged | `<TBD>` |

### 7.2 Independent Review Log

| Reviewer (named) | Scope | Date | Findings | Disposition |
|---|---|---|---|---|
| `<TBD>` | Release evidence &amp; risk claims | `<TBD>` | `<TBD>` | `<TBD>` |

*Note: Even if external review has not occurred at preview launch, keep `Audit pending` prominent on every public surface.*
