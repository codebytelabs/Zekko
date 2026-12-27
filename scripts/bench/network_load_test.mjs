// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Honest sustained network load test for `zekko-testnet-node`.
 *
 * Uses real hybrid Ed25519 + ML-DSA-65 wallets via `@zekko/pq-sdk` (WASM) and
 * canonical `zk1...` Bech32m addresses via `@zekko/provider`. Funds concurrent
 * sender wallets via `POST /v1/faucet`, then submits sustained concurrent
 * transfers (`POST /v1/tx/submit`) and AMM swaps (`POST /v1/swap/submit`).
 *
 * Measures:
 *   - Sustained confirmed tx/s (confirmed txs / wall-clock seconds from first
 *     HTTP submit to last observed block inclusion)
 *   - Submit throughput (req/s) and HTTP acceptance rate (2xx vs 4xx/5xx/errors)
 *   - End-to-end confirmation latency: p50, p95, p99, max (ms)
 *   - Node process RSS RAM (MiB) and CPU % sampled via `ps` during load
 *   - Hardware, OS, Node.js, chain, and sealer cadence metadata
 *
 * Note: single local node on loopback measures single-node execution and the
 * 2-second sealer cadence, NOT multi-validator WAN consensus throughput.
 *
 * Usage:
 *   node scripts/bench/network_load_test.mjs --bin /path/to/zekko-testnet-node
 *   node scripts/bench/network_load_test.mjs --rpc http://127.0.0.1:26657 [--pid <node_pid>]
 */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  generateKeypair,
  initPqSdk,
  signEnvelope,
  verifyEnvelope,
} from '../../packages/pq-sdk/dist/index.js';
import { keyIdHexToZkAddress } from '../../packages/zekko-provider/dist/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const SCHEME = 'hybrid-ed25519-mldsa65';
const MIN_FEE_ZEK = 1_000_000_000_000_000n; // 0.001 ZKO
const TRANSFER_AMOUNT_ZEK = 1_000_000_000_000_000_000n; // 1 ZKO
const SWAP_AMOUNT_ZKO = 10_000_000_000_000_000_000n; // 10 ZKO

function printHelp() {
  console.log(`Usage: node scripts/bench/network_load_test.mjs [options]

Options:
  --rpc <url>          Connect to an already-running node RPC URL
  --bin <path>         Path to zekko-testnet-node binary (used when --rpc is omitted)
  --genesis <path>     Genesis JSON path (default: genesis/zekko-testnet-2.json)
  --pid <pid>          Node PID for ps RSS/CPU sampling (external --rpc mode)
  --senders <n>        Concurrent hybrid ML-DSA-65 senders (default: 10)
  --transfers <n>      Total transfer txs across senders (default: 240)
  --swaps <n>          Total AMM swap txs across senders (default: 50)
  --chain-id <id>      Override chain_id (default: read from /v1/info)
  --poll-ms <ms>       Confirmation poll interval in ms (default: 150)
  --confirm-timeout <s> Max seconds to wait for confirmation (default: 120)
  --pre-sign           Pre-sign envelopes before starting the submit clock
  --json-out <path>    Write machine-readable JSON results to file
  --keep-data          Do not delete temporary node data directory
  --help               Show this help text
`);
}

function parseArgs(argv) {
  const opts = {
    rpc: null,
    bin: null,
    genesis: path.join(REPO_ROOT, 'genesis', 'zekko-testnet-2.json'),
    pid: null,
    senders: 10,
    transfers: 240,
    swaps: 50,
    chainId: null,
    pollMs: 150,
    confirmTimeoutSecs: 120,
    preSign: false,
    jsonOut: null,
    keepData: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for argument ${arg}`);
      }
      i += 1;
      return argv[i];
    };
    switch (arg) {
      case '--rpc':
        opts.rpc = next().replace(/\/+$/, '');
        break;
      case '--bin':
        opts.bin = path.resolve(next());
        break;
      case '--genesis':
        opts.genesis = path.resolve(next());
        break;
      case '--pid':
        opts.pid = Number.parseInt(next(), 10);
        break;
      case '--senders':
        opts.senders = Number.parseInt(next(), 10);
        break;
      case '--transfers':
        opts.transfers = Number.parseInt(next(), 10);
        break;
      case '--swaps':
        opts.swaps = Number.parseInt(next(), 10);
        break;
      case '--chain-id':
        opts.chainId = next();
        break;
      case '--poll-ms':
        opts.pollMs = Number.parseInt(next(), 10);
        break;
      case '--confirm-timeout':
        opts.confirmTimeoutSecs = Number.parseInt(next(), 10);
        break;
      case '--pre-sign':
        opts.preSign = true;
        break;
      case '--json-out':
        opts.jsonOut = path.resolve(next());
        break;
      case '--keep-data':
        opts.keepData = true;
        break;
      case '--help':
      case '-h':
        opts.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!opts.help) {
    if (!Number.isInteger(opts.senders) || opts.senders < 1) {
      throw new Error('--senders must be a positive integer');
    }
    if (!Number.isInteger(opts.transfers) || opts.transfers < 0) {
      throw new Error('--transfers must be a non-negative integer');
    }
    if (!Number.isInteger(opts.swaps) || opts.swaps < 0) {
      throw new Error('--swaps must be a non-negative integer');
    }
    if (!Number.isInteger(opts.pollMs) || opts.pollMs < 25) {
      throw new Error('--poll-ms must be >= 25');
    }
  }
  return opts;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to obtain ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, init = {}, timeoutMs = 15_000) {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON body
  }
  return { res, status: res.status, text, json };
}

async function waitForHealth(rpcUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const { status, json } = await fetchJson(`${rpcUrl}/health`, {}, 2_000);
      if (status === 200 && json?.status === 'ok') {
        return;
      }
    } catch {
      // retry until ready
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for node health at ${rpcUrl}`);
}

function sampleProcess(pid) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) {
    return null;
  }
  try {
    const out = execFileSync('ps', ['-o', 'rss=,pcpu=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!out) return null;
    const parts = out.split(/\s+/);
    const rssKiB = Number.parseFloat(parts[0]);
    const cpuPct = Number.parseFloat(parts[1]);
    if (!Number.isFinite(rssKiB) || !Number.isFinite(cpuPct)) return null;
    return {
      rssMiB: rssKiB / 1024,
      cpuPct,
    };
  } catch {
    return null;
  }
}

function startResourceSampler(pid, intervalMs = 250) {
  const samples = [];
  if (!pid || !Number.isInteger(pid) || pid <= 0) {
    return {
      stop: () => ({
        sampleCount: 0,
        rssMiBMin: null,
        rssMiBAvg: null,
        rssMiBMax: null,
        cpuPctAvg: null,
        cpuPctMax: null,
      }),
    };
  }

  const take = () => {
    const s = sampleProcess(pid);
    if (s) samples.push(s);
  };
  take();
  const timer = setInterval(take, intervalMs);
  timer.unref();

  return {
    stop: () => {
      clearInterval(timer);
      take();
      if (samples.length === 0) {
        return {
          sampleCount: 0,
          rssMiBMin: null,
          rssMiBAvg: null,
          rssMiBMax: null,
          cpuPctAvg: null,
          cpuPctMax: null,
        };
      }
      const rssVals = samples.map((s) => s.rssMiB);
      const cpuVals = samples.map((s) => s.cpuPct);
      const sum = (arr) => arr.reduce((a, b) => a + b, 0);
      return {
        sampleCount: samples.length,
        rssMiBMin: round2(Math.min(...rssVals)),
        rssMiBAvg: round2(sum(rssVals) / rssVals.length),
        rssMiBMax: round2(Math.max(...rssVals)),
        cpuPctAvg: round2(sum(cpuVals) / cpuVals.length),
        cpuPctMax: round2(Math.max(...cpuVals)),
      };
    },
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  const clamped = Math.max(0, Math.min(sorted.length - 1, idx));
  return round2(sorted[clamped]);
}

function summarizeLatencies(values) {
  if (values.length === 0) {
    return { count: 0, min: null, p50: null, p95: null, p99: null, max: null, avg: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    count: sorted.length,
    min: round2(sorted[0]),
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: round2(sorted[sorted.length - 1]),
    avg: round2(sum / sorted.length),
  };
}

function createWallet() {
  const kp = generateKeypair(SCHEME);
  const address = keyIdHexToZkAddress(kp.keyIdHex);
  return { kp, address };
}

function signTransfer(wallet, toAddress, chainId, nonce, expiresAtUnix) {
  const intent = {
    chain_id: chainId,
    from: wallet.address,
    to: toAddress,
    asset: 'ZKO',
    amount: TRANSFER_AMOUNT_ZEK.toString(),
    fee_zek: MIN_FEE_ZEK.toString(),
    nonce,
    expires_at_unix: expiresAtUnix,
  };
  return signEnvelope(wallet.kp, `${chainId}:tx:v1`, JSON.stringify(intent));
}

function signSwap(wallet, chainId, nonce, expiresAtUnix) {
  const intent = {
    chain_id: chainId,
    from: wallet.address,
    pool_id: 'ZKO-USDC',
    token_in: 'ZKO',
    amount_in: SWAP_AMOUNT_ZKO.toString(),
    min_amount_out: '1',
    fee_zek: MIN_FEE_ZEK.toString(),
    nonce,
    expires_at_unix: expiresAtUnix,
  };
  return signEnvelope(wallet.kp, `${chainId}:swap:v1`, JSON.stringify(intent));
}

function distributeCounts(total, buckets) {
  const base = Math.floor(total / buckets);
  const rem = total % buckets;
  return Array.from({ length: buckets }, (_, i) => base + (i < rem ? 1 : 0));
}

async function waitForAllConfirmed({
  rpcUrl,
  txRecords,
  pollMs,
  timeoutSecs,
  onConfirmed,
}) {
  const pending = new Map(txRecords.map((r) => [r.txId, r]));
  const deadline = Date.now() + timeoutSecs * 1000;
  const blockHeights = new Set();

  // First sweep checks already-sealed blocks via /v1/sync/blocks to avoid N*HTTP polling storms
  let nextHeight = 0;
  const initialInfo = await fetchJson(`${rpcUrl}/v1/info`);
  if (initialInfo.status === 200 && typeof initialInfo.json?.height === 'number') {
    nextHeight = Math.max(0, initialInfo.json.height - 2);
  }

  while (pending.size > 0 && Date.now() < deadline) {
    let madeProgress = false;
    try {
      const page = await fetchJson(
        `${rpcUrl}/v1/sync/blocks?from=${nextHeight}&limit=100`,
        {},
        10_000
      );
      if (page.status === 200 && Array.isArray(page.json?.blocks)) {
        const nowPerf = performance.now();
        for (const block of page.json.blocks) {
          const h = typeof block?.height === 'number' ? block.height : block?.summary?.height;
          if (typeof h === 'number' && h >= nextHeight) {
            nextHeight = h + 1;
            madeProgress = true;
          }
          if (Array.isArray(block?.txs)) {
            for (const tx of block.txs) {
              const rec = pending.get(tx.tx_id);
              if (rec) {
                rec.confirmedAtPerf = nowPerf;
                rec.blockHeight = h;
                rec.confirmLatencyMs = nowPerf - rec.submittedAtPerf;
                pending.delete(tx.tx_id);
                if (typeof h === 'number') blockHeights.add(h);
                if (onConfirmed) onConfirmed(rec);
              }
            }
          }
        }
        if (page.json.blocks.length === 100) {
          continue;
        }
      }
    } catch {
      // transient poll error; fall back to next tick
    }

    if (pending.size > 0 && !madeProgress) {
      await sleep(pollMs);
    }
  }

  return {
    confirmedCount: txRecords.length - pending.size,
    unconfirmedCount: pending.size,
    blockHeights: [...blockHeights].sort((a, b) => a - b),
  };
}

async function runPhase({
  label,
  endpoint,
  rpcUrl,
  wallets,
  recipient,
  totalTxs,
  chainId,
  buildEnvelope,
  nodePid,
  pollMs,
  confirmTimeoutSecs,
  preSign,
}) {
  if (totalTxs === 0) {
    return null;
  }

  const infoBefore = await fetchJson(`${rpcUrl}/v1/info`);
  const startHeight = infoBefore.json?.height ?? 0;

  // Query each sender's current on-chain nonce before starting the load clock
  const nonces = await Promise.all(
    wallets.map(async (w) => {
      const { status, json } = await fetchJson(`${rpcUrl}/v1/address/${encodeURIComponent(w.address)}`);
      if (status !== 200 || typeof json?.nonce !== 'number') {
        throw new Error(`Failed to fetch nonce for ${w.address}: HTTP ${status}`);
      }
      return json.nonce;
    })
  );

  const counts = distributeCounts(totalTxs, wallets.length);
  const expiresAtUnix = Math.floor(Date.now() / 1000) + 600;

  // Optionally pre-sign so measurements isolate node HTTP + verify + seal + storage
  const preSignedPerWallet = preSign
    ? wallets.map((w, idx) => {
        const list = [];
        for (let k = 0; k < counts[idx]; k += 1) {
          list.push(buildEnvelope(w, recipient, chainId, nonces[idx] + k, expiresAtUnix));
        }
        return list;
      })
    : null;

  const sampler = startResourceSampler(nodePid, 250);
  const accepted = [];
  const submitLatenciesMs = [];
  let http2xx = 0;
  let http4xx = 0;
  let http5xx = 0;
  let netErrors = 0;
  const errorSamples = [];
  const signLatenciesMs = [];

  const phaseStartPerf = performance.now();

  // Each sender submits strictly sequentially for its own nonce sequence,
  // while all senders run concurrently in parallel.
  await Promise.all(
    wallets.map(async (w, idx) => {
      const count = counts[idx];
      let nextNonce = nonces[idx];
      for (let k = 0; k < count; k += 1) {
        let envelope;
        if (preSignedPerWallet) {
          envelope = preSignedPerWallet[idx][k];
        } else {
          const signT0 = performance.now();
          envelope = buildEnvelope(w, recipient, chainId, nextNonce, expiresAtUnix);
          signLatenciesMs.push(performance.now() - signT0);
        }

        const submitT0 = performance.now();
        try {
          const { status, json, text } = await fetchJson(
            `${rpcUrl}${endpoint}`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ envelope }),
            },
            30_000
          );
          const submitDone = performance.now();
          submitLatenciesMs.push(submitDone - submitT0);

          if (status >= 200 && status < 300 && json?.tx_id) {
            http2xx += 1;
            accepted.push({
              txId: json.tx_id,
              sender: w.address,
              nonce: nextNonce,
              submittedAtPerf: submitT0,
              confirmedAtPerf: null,
              confirmLatencyMs: null,
              blockHeight: null,
            });
            nextNonce += 1;
          } else if (status >= 400 && status < 500) {
            http4xx += 1;
            if (errorSamples.length < 5) {
              errorSamples.push(`HTTP ${status}: ${text.slice(0, 160)}`);
            }
          } else if (status >= 500) {
            http5xx += 1;
            if (errorSamples.length < 5) {
              errorSamples.push(`HTTP ${status}: ${text.slice(0, 160)}`);
            }
          } else {
            netErrors += 1;
            if (errorSamples.length < 5) {
              errorSamples.push(`Unexpected HTTP ${status}: ${text.slice(0, 160)}`);
            }
          }
        } catch (err) {
          netErrors += 1;
          if (errorSamples.length < 5) {
            errorSamples.push(err instanceof Error ? err.message : String(err));
          }
        }
      }
    })
  );

  const submitEndPerf = performance.now();
  const submitWallSecs = (submitEndPerf - phaseStartPerf) / 1000;

  const confirmResult = await waitForAllConfirmed({
    rpcUrl,
    txRecords: accepted,
    pollMs,
    timeoutSecs: confirmTimeoutSecs,
  });

  const lastConfirmedPerf = accepted.reduce(
    (max, r) => (r.confirmedAtPerf !== null && r.confirmedAtPerf > max ? r.confirmedAtPerf : max),
    submitEndPerf
  );
  const confirmWallSecs = (lastConfirmedPerf - phaseStartPerf) / 1000;
  const resources = sampler.stop();

  const confirmLatencies = accepted
    .map((r) => r.confirmLatencyMs)
    .filter((v) => typeof v === 'number');

  const infoAfter = await fetchJson(`${rpcUrl}/v1/info`);
  const endHeight = infoAfter.json?.height ?? startHeight;

  return {
    label,
    endpoint,
    attempted: totalTxs,
    senders: wallets.length,
    signingMode: preSign ? 'pre-signed' : 'inline-wasm',
    http2xx,
    http4xx,
    http5xx,
    netErrors,
    acceptanceRatePct: round2((http2xx / totalTxs) * 100),
    confirmed: confirmResult.confirmedCount,
    unconfirmed: confirmResult.unconfirmedCount,
    blocksSpan: confirmResult.blockHeights.length,
    startHeight,
    endHeight,
    submitWallSecs: round2(submitWallSecs),
    confirmWallSecs: round2(confirmWallSecs),
    submitReqPerSec: round2(totalTxs / Math.max(submitWallSecs, 0.001)),
    sustainedConfirmedTxPerSec: round2(
      confirmResult.confirmedCount / Math.max(confirmWallSecs, 0.001)
    ),
    signLatencyMs: preSign ? null : summarizeLatencies(signLatenciesMs),
    submitHttpLatencyMs: summarizeLatencies(submitLatenciesMs),
    confirmLatencyMs: summarizeLatencies(confirmLatencies),
    resources,
    errorSamples,
  };
}

function getHardwareMetadata() {
  const cpus = os.cpus();
  let osPretty = `${os.type()} ${os.release()}`;
  if (process.platform === 'darwin') {
    try {
      const prod = execFileSync('sw_vers', ['-productName'], { encoding: 'utf8' }).trim();
      const ver = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
      const build = execFileSync('sw_vers', ['-buildVersion'], { encoding: 'utf8' }).trim();
      osPretty = `${prod} ${ver} (${build})`;
    } catch {
      // fallback to os.type/release
    }
  }
  return {
    cpuModel: cpus[0]?.model?.trim() || 'unknown',
    cpuCores: cpus.length,
    arch: os.arch(),
    totalMemoryGiB: round2(os.totalmem() / (1024 * 1024 * 1024)),
    os: osPretty,
    nodeVersion: process.version,
  };
}

function resolveDefaultBinary() {
  const candidate = path.join(REPO_ROOT, 'target', 'release', 'zekko-testnet-node');
  if (fs.existsSync(candidate)) return candidate;
  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  await initPqSdk();

  let child = null;
  let tempDir = null;
  let rpcUrl = opts.rpc;
  let nodePid = opts.pid;
  let spawnedLocal = false;

  try {
    if (!rpcUrl) {
      const binPath = opts.bin || resolveDefaultBinary();
      if (!binPath || !fs.existsSync(binPath)) {
        throw new Error(
          'No node RPC specified and no binary found. Pass --rpc <url> or --bin <path/to/zekko-testnet-node>.'
        );
      }
      if (!fs.existsSync(opts.genesis)) {
        throw new Error(`Genesis file not found: ${opts.genesis}`);
      }

      const port = await findFreePort();
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zekko-bench-'));
      rpcUrl = `http://127.0.0.1:${port}`;
      spawnedLocal = true;

      const nodeArgs = [
        '--listen',
        `127.0.0.1:${port}`,
        '--data-dir',
        tempDir,
        '--genesis',
        opts.genesis,
      ];
      child = spawn(binPath, nodeArgs, {
        env: {
          ...process.env,
          RUST_LOG: 'warn',
          ZEKKO_FAUCET_COOLDOWN_SECS: '0',
          ZEKKO_FAUCET_IP_MAX_PER_HOUR: '0',
          ZEKKO_CORS_ORIGINS: '*',
          ZEKKO_HEARTBEAT_SECS: '30',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      nodePid = child.pid;

      let stderrBuf = '';
      child.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString();
        if (stderrBuf.length > 8192) stderrBuf = stderrBuf.slice(-8192);
      });
      child.on('exit', (code, signal) => {
        if (code !== 0 && code !== null && signal !== 'SIGTERM' && signal !== 'SIGKILL') {
          console.error(`Node exited early (code=${code}, signal=${signal}): ${stderrBuf}`);
        }
      });

      await waitForHealth(rpcUrl, 25_000);
    } else {
      await waitForHealth(rpcUrl, 10_000);
    }

    const infoRes = await fetchJson(`${rpcUrl}/v1/info`);
    if (infoRes.status !== 200 || !infoRes.json) {
      throw new Error(`GET /v1/info failed with HTTP ${infoRes.status}`);
    }
    const chainId = opts.chainId || infoRes.json.chain_id;

    // Generate hybrid ML-DSA-65 wallets (senders + 1 recipient)
    const wallets = Array.from({ length: opts.senders }, () => createWallet());
    const recipient = createWallet();

    // Sanity check one local WASM verification before load starts
    const smokeEnv = signTransfer(
      wallets[0],
      recipient.address,
      chainId,
      0,
      Math.floor(Date.now() / 1000) + 60
    );
    if (!verifyEnvelope(smokeEnv)) {
      throw new Error('WASM self-verification of ML-DSA-65 hybrid envelope failed');
    }

    console.log(`Funding ${wallets.length} hybrid ML-DSA-65 wallets via ${rpcUrl}/v1/faucet ...`);
    const fundRecords = [];
    for (const w of wallets) {
      const { status, json, text } = await fetchJson(`${rpcUrl}/v1/faucet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address: w.address }),
      });
      if (status !== 200 || !json?.tx_id) {
        throw new Error(
          `Faucet failed for ${w.address}: HTTP ${status} ${text.slice(0, 200)} ` +
            `(ensure ZEKKO_FAUCET_COOLDOWN_SECS=0 ZEKKO_FAUCET_IP_MAX_PER_HOUR=0)`
        );
      }
      fundRecords.push({
        txId: json.tx_id,
        submittedAtPerf: performance.now(),
        confirmedAtPerf: null,
        confirmLatencyMs: null,
        blockHeight: null,
      });
    }

    const fundConfirm = await waitForAllConfirmed({
      rpcUrl,
      txRecords: fundRecords,
      pollMs: opts.pollMs,
      timeoutSecs: opts.confirmTimeoutSecs,
    });
    if (fundConfirm.unconfirmedCount > 0) {
      throw new Error(`Faucet funding timed out with ${fundConfirm.unconfirmedCount} unconfirmed`);
    }
    console.log(
      `Funded ${fundConfirm.confirmedCount}/${wallets.length} wallets (blocks: ${fundConfirm.blockHeights.join(', ')})`
    );

    const idleSample = sampleProcess(nodePid);

    console.log(
      `Running transfer load: ${opts.transfers} hybrid ML-DSA-65 transfers across ${wallets.length} concurrent senders ...`
    );
    const transfers = await runPhase({
      label: 'transfers',
      endpoint: '/v1/tx/submit',
      rpcUrl,
      wallets,
      recipient: recipient.address,
      totalTxs: opts.transfers,
      chainId,
      buildEnvelope: (w, to, cid, nonce, exp) => signTransfer(w, to, cid, nonce, exp),
      nodePid,
      pollMs: opts.pollMs,
      confirmTimeoutSecs: opts.confirmTimeoutSecs,
      preSign: opts.preSign,
    });

    console.log(
      `Running swap load: ${opts.swaps} hybrid ML-DSA-65 AMM swaps (ZKO -> USDC) across ${wallets.length} concurrent senders ...`
    );
    const swaps = await runPhase({
      label: 'swaps',
      endpoint: '/v1/swap/submit',
      rpcUrl,
      wallets,
      recipient: recipient.address,
      totalTxs: opts.swaps,
      chainId,
      buildEnvelope: (w, _to, cid, nonce, exp) => signSwap(w, cid, nonce, exp),
      nodePid,
      pollMs: opts.pollMs,
      confirmTimeoutSecs: opts.confirmTimeoutSecs,
      preSign: opts.preSign,
    });

    const finalInfo = await fetchJson(`${rpcUrl}/v1/info`);
    const report = {
      timestampUtc: new Date().toISOString(),
      environment: getHardwareMetadata(),
      target: {
        rpcUrl,
        spawnedLocal,
        loopbackOnly: rpcUrl.includes('127.0.0.1') || rpcUrl.includes('localhost'),
        chainId,
        genesisHash: infoRes.json.genesis_hash ?? null,
        scheme: SCHEME,
        sealerCadence: '2s active (non-empty mempool) / 30s idle heartbeat',
        caveat:
          'Single local node on loopback. Measures single-node HTTP, FIPS 204 verification, redb sealing, and 2s sealer cadence. NOT multi-validator WAN consensus TPS.',
      },
      idleProcess: idleSample
        ? { rssMiB: round2(idleSample.rssMiB), cpuPct: round2(idleSample.cpuPct) }
        : null,
      phases: { transfers, swaps },
      finalChain: {
        height: finalInfo.json?.height ?? null,
        totalTxs: finalInfo.json?.total_txs ?? null,
        pqVerifiedTxs: finalInfo.json?.pq_verified_txs ?? null,
        stateRoot: finalInfo.json?.state_root ?? null,
      },
    };

    printReport(report);

    if (opts.jsonOut) {
      fs.mkdirSync(path.dirname(opts.jsonOut), { recursive: true });
      fs.writeFileSync(opts.jsonOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      console.log(`\nWrote JSON report to ${opts.jsonOut}`);
    }

    const failedTransfers = transfers ? transfers.unconfirmed + transfers.http4xx + transfers.http5xx + transfers.netErrors : 0;
    const failedSwaps = swaps ? swaps.unconfirmed + swaps.http4xx + swaps.http5xx + swaps.netErrors : 0;
    if (failedTransfers > 0 || failedSwaps > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (child && !child.killed) {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (child && !child.killed) child.kill('SIGKILL');
          resolve();
        }, 3_000);
        timer.unref();
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (tempDir && !opts.keepData) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

function formatPhase(p) {
  if (!p) return;
  console.log(`\n--- Phase: ${p.label} (${p.endpoint}) ---`);
  console.log(`  Signing mode       : ${p.signingMode} (${SCHEME})`);
  console.log(`  Senders            : ${p.senders} concurrent wallets`);
  console.log(`  Attempted          : ${p.attempted}`);
  console.log(
    `  HTTP acceptance    : ${p.http2xx} 2xx / ${p.http4xx} 4xx / ${p.http5xx} 5xx / ${p.netErrors} net err (${p.acceptanceRatePct}%)`
  );
  console.log(`  Confirmed          : ${p.confirmed}/${p.attempted} across ${p.blocksSpan} block(s) (h ${p.startHeight} -> ${p.endHeight})`);
  console.log(`  Submit window      : ${p.submitWallSecs} s (${p.submitReqPerSec} req/s)`);
  console.log(`  Confirm window     : ${p.confirmWallSecs} s`);
  console.log(`  Sustained conf tx/s: ${p.sustainedConfirmedTxPerSec} tx/s`);
  if (p.signLatencyMs) {
    console.log(
      `  WASM sign (ms)     : p50=${p.signLatencyMs.p50} p95=${p.signLatencyMs.p95} p99=${p.signLatencyMs.p99} max=${p.signLatencyMs.max}`
    );
  }
  console.log(
    `  HTTP submit (ms)   : p50=${p.submitHttpLatencyMs.p50} p95=${p.submitHttpLatencyMs.p95} p99=${p.submitHttpLatencyMs.p99} max=${p.submitHttpLatencyMs.max}`
  );
  console.log(
    `  Confirm E2E (ms)   : p50=${p.confirmLatencyMs.p50} p95=${p.confirmLatencyMs.p95} p99=${p.confirmLatencyMs.p99} max=${p.confirmLatencyMs.max}`
  );
  if (p.resources.sampleCount > 0) {
    console.log(
      `  Node RSS (MiB)     : min=${p.resources.rssMiBMin} avg=${p.resources.rssMiBAvg} max=${p.resources.rssMiBMax} (${p.resources.sampleCount} samples)`
    );
    console.log(
      `  Node CPU (%)       : avg=${p.resources.cpuPctAvg}% max=${p.resources.cpuPctMax}%`
    );
  } else {
    console.log('  Node RSS/CPU       : not sampled (pass --pid <pid> in --rpc mode)');
  }
  if (p.errorSamples.length > 0) {
    console.log(`  Error samples      : ${p.errorSamples.join(' | ')}`);
  }
}

function printReport(report) {
  console.log('\n============================================================');
  console.log('Zekko Network Load Test Report (Honest Single-Node Run)');
  console.log('============================================================');
  console.log(`Timestamp (UTC)      : ${report.timestampUtc}`);
  console.log(`Chain ID             : ${report.target.chainId}`);
  console.log(`Genesis hash         : ${report.target.genesisHash || 'n/a'}`);
  console.log(`Target RPC           : ${report.target.rpcUrl} (local spawn: ${report.target.spawnedLocal})`);
  console.log(`Sealer cadence       : ${report.target.sealerCadence}`);
  console.log(
    `Hardware             : ${report.environment.cpuModel} (${report.environment.cpuCores} cores, ${report.environment.arch}, ${report.environment.totalMemoryGiB} GiB RAM)`
  );
  console.log(`OS / Runtime         : ${report.environment.os} / Node ${report.environment.nodeVersion}`);
  if (report.idleProcess) {
    console.log(`Idle node process    : RSS ${report.idleProcess.rssMiB} MiB, CPU ${report.idleProcess.cpuPct}%`);
  }
  formatPhase(report.phases.transfers);
  formatPhase(report.phases.swaps);
  console.log(
    `\nFinal chain state    : height=${report.finalChain.height} total_txs=${report.finalChain.totalTxs} pq_verified=${report.finalChain.pqVerifiedTxs}`
  );
  console.log(`Final state_root     : ${report.finalChain.stateRoot}`);
  console.log(`\nCaveat: ${report.target.caveat}`);
}

main().catch((err) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
