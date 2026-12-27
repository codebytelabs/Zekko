// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Automated Kill-Switch Sovereignty Drill for Zekko (`zekko-testnet-2`).
 *
 * Proves end-to-end key and history survival WITHOUT `zekko.network` and AFTER
 * killing the sole block-sealing leader with SIGKILL:
 *
 *   1. Spawns a temporary leader node (`genesis/zekko-testnet-2.json`) and a
 *      verifying follower node (`ZEKKO_FOLLOW_URL=http://127.0.0.1:<leader>`).
 *   2. Creates a wallet from a fresh 24-word BIP-39 recovery phrase via
 *      `@zekko/provider` (`seedHexToMnemonic` + `mnemonicToSeedHex`), funds it
 *      via the local faucet, sends a hybrid ML-DSA-65 transfer, and waits until
 *      the follower matches the exact block height and `state_root` commitment.
 *   3. Kills the leader process with SIGKILL and asserts it is unreachable
 *      (ECONNREFUSED). No `zekko.network` endpoints are ever contacted.
 *   4. From a clean zero-state context (no cached keys or addresses), restores
 *      the wallet solely from the 24 recovery words and proves the derived
 *      `zk1...` address matches 100%.
 *   5. Reads `/v1/address/<addr>` and `/v1/tx/<tx_id>` from the surviving
 *      follower, verifies the balance and locally re-verifies the ML-DSA-65
 *      `HybridEnvelope` signature in WASM (`verifyEnvelope`).
 *   6. Confirms that write requests (`POST /v1/faucet`) to the follower are
 *      cleanly rejected with HTTP 409 (block production stops while the sole
 *      leader is offline until Wave 3 multi-sealer).
 *   7. Exports a full JSONL snapshot from the surviving follower's sync API
 *      (`GET /v1/genesis` + `GET /v1/sync/blocks`), runs `zekko-testnet-node
 *      import` into a brand-new 3rd `redb` data dir, and verifies identical
 *      `chain_id`, `genesis_hash`, `height`, `total_txs`, and `state_root`.
 *      Also probes `zekko-testnet-node export --data-dir <followerDir>` to
 *      honestly surface whether offline follower CLI export requires the
 *      leader's `sealer.key` (reported as a WARN finding if still present).
 *   8. Cleans up all temporary processes and directories and prints a PASS/FAIL
 *      scorecard.
 *
 * Usage:
 *   node scripts/drill/kill_switch_drill.mjs --bin /path/to/zekko-testnet-node
 */

import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  deriveKeypairFromSeed,
  generateKeypair,
  initPqSdk,
  signEnvelope,
  verifyEnvelope,
} from '../../packages/pq-sdk/dist/index.js';
import {
  isValidMnemonic,
  keyIdHexToZkAddress,
  mnemonicToSeedHex,
  seedHexToMnemonic,
} from '../../packages/zekko-provider/dist/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const SCHEME = 'hybrid-ed25519-mldsa65';
const TRANSFER_AMOUNT_ZEK = 12_345_000_000_000_000_000n; // 12.345 ZKO
const FEE_ZEK = 1_000_000_000_000_000n; // 0.001 ZKO

function printHelp() {
  console.log(`Usage: node scripts/drill/kill_switch_drill.mjs [options]

Options:
  --bin <path>         Path to zekko-testnet-node binary
  --genesis <path>     Path to genesis JSON (default: genesis/zekko-testnet-2.json)
  --keep-data          Keep temporary drill directories after completion
  --help               Show this help text
`);
}

function parseArgs(argv) {
  const opts = {
    bin: null,
    genesis: path.join(REPO_ROOT, 'genesis', 'zekko-testnet-2.json'),
    keepData: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--bin') {
      opts.bin = path.resolve(argv[++i]);
    } else if (arg === '--genesis') {
      opts.genesis = path.resolve(argv[++i]);
    } else if (arg === '--keep-data') {
      opts.keepData = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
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

function assertLoopbackOnly(url) {
  if (!url.startsWith('http://127.0.0.1:')) {
    throw new Error(`Drill refused non-loopback URL: ${url}`);
  }
  if (url.includes('zekko.network')) {
    throw new Error(`Drill refused zekko.network URL: ${url}`);
  }
}

async function fetchJson(url, init = {}, timeoutMs = 10_000) {
  assertLoopbackOnly(url);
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
  return { status: res.status, text, json };
}

async function waitForHealth(rpcUrl, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const { status, json } = await fetchJson(`${rpcUrl}/health`, {}, 2_000);
      if (status === 200 && json?.status === 'ok') {
        return;
      }
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for /health at ${rpcUrl}`);
}

function spawnNode(binPath, args, extraEnv = {}) {
  const child = spawn(binPath, args, {
    env: {
      ...process.env,
      RUST_LOG: 'warn',
      ZEKKO_CORS_ORIGINS: '*',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  const capture = (chunk) => {
    logs += chunk.toString();
    if (logs.length > 8192) logs = logs.slice(-8192);
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  return { child, getLogs: () => logs };
}

async function stopChild(child, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      resolve();
    }, 3_000);
    timer.unref();
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill(signal);
  });
}

function restoreAddressFromWordsOnly(mnemonicWords) {
  // Clean zero-state derivation: uses ONLY the 24 BIP-39 words
  if (!isValidMnemonic(mnemonicWords)) {
    throw new Error('24-word recovery phrase failed BIP-39 validation');
  }
  const recoveredSeedHex = mnemonicToSeedHex(mnemonicWords);
  const recoveredKp = deriveKeypairFromSeed(SCHEME, recoveredSeedHex);
  return {
    address: keyIdHexToZkAddress(recoveredKp.keyIdHex),
    keyIdHex: recoveredKp.keyIdHex,
  };
}

function parseKvLog(output, key) {
  const re = new RegExp(`(?:^|\\s)${key}=([^\\s]+)`);
  const match = output.match(re);
  return match ? match[1] : null;
}

function stripAnsi(str) {
  return str.replace(/\x1b\[[0-9;]*m/g, '');
}

function recordStep(results, id, name, passed, detail, durationMs, statusLabel = null) {
  const badge = statusLabel || (passed ? 'PASS' : 'FAIL');
  results.push({ id, name, passed, badge, detail, durationMs });
  console.log(`[${badge}] ${id} ${name} (${durationMs} ms) - ${detail}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const binPath = opts.bin || path.join(REPO_ROOT, 'target', 'release', 'zekko-testnet-node');
  if (!fs.existsSync(binPath)) {
    throw new Error(`zekko-testnet-node binary not found at ${binPath}. Pass --bin <path>.`);
  }
  if (!fs.existsSync(opts.genesis)) {
    throw new Error(`Genesis file not found at ${opts.genesis}`);
  }

  await initPqSdk();

  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zekko-killswitch-'));
  const leaderDir = path.join(rootDir, 'leader');
  const followerDir = path.join(rootDir, 'follower');
  const importedDir = path.join(rootDir, 'imported');
  const snapshotPath = path.join(rootDir, 'chain-snapshot.jsonl');
  fs.mkdirSync(leaderDir, { recursive: true });
  fs.mkdirSync(followerDir, { recursive: true });

  const results = [];
  let leader = null;
  let follower = null;
  const startedAt = new Date().toISOString();

  try {
    // Step 1: Boot leader + verifying follower on isolated loopback ports
    const t1 = Date.now();
    const leaderPort = await findFreePort();
    const followerPort = await findFreePort();
    const leaderUrl = `http://127.0.0.1:${leaderPort}`;
    const followerUrl = `http://127.0.0.1:${followerPort}`;

    leader = spawnNode(
      binPath,
      ['--listen', `127.0.0.1:${leaderPort}`, '--data-dir', leaderDir, '--genesis', opts.genesis],
      {
        ZEKKO_FAUCET_COOLDOWN_SECS: '0',
        ZEKKO_FAUCET_IP_MAX_PER_HOUR: '0',
        ZEKKO_HEARTBEAT_SECS: '30',
      }
    );
    await waitForHealth(leaderUrl);

    follower = spawnNode(binPath, [
      '--listen',
      `127.0.0.1:${followerPort}`,
      '--data-dir',
      followerDir,
      '--genesis',
      opts.genesis,
      '--follow-url',
      leaderUrl,
    ]);
    await waitForHealth(followerUrl);

    const leaderInfo0 = (await fetchJson(`${leaderUrl}/v1/info`)).json;
    const followerInfo0 = (await fetchJson(`${followerUrl}/v1/info`)).json;
    if (leaderInfo0.chain_id !== followerInfo0.chain_id) {
      throw new Error(`chain_id mismatch: ${leaderInfo0.chain_id} vs ${followerInfo0.chain_id}`);
    }
    if (leaderInfo0.genesis_hash !== followerInfo0.genesis_hash) {
      throw new Error('genesis_hash mismatch between leader and follower');
    }
    recordStep(
      results,
      'D1-01',
      'Boot leader + verifying follower (zekko.network unused)',
      true,
      `chain=${leaderInfo0.chain_id} genesis=${leaderInfo0.genesis_hash.slice(0, 16)}...`,
      Date.now() - t1
    );

    // Step 2: Create 24-word BIP-39 wallet, fund, send ML-DSA-65 transfer, confirm on both
    const t2 = Date.now();
    const seedHex = crypto.randomBytes(32).toString('hex');
    const recoveryWords = seedHexToMnemonic(seedHex);
    const wordCount = recoveryWords.split(' ').length;
    if (wordCount !== 24 || !isValidMnemonic(recoveryWords)) {
      throw new Error(`Expected valid 24-word BIP-39 mnemonic, got ${wordCount} words`);
    }
    const senderKp = deriveKeypairFromSeed(SCHEME, seedHex);
    const senderAddr = keyIdHexToZkAddress(senderKp.keyIdHex);
    const recipientKp = generateKeypair(SCHEME);
    const recipientAddr = keyIdHexToZkAddress(recipientKp.keyIdHex);

    // Fund sender via leader faucet
    const faucetRes = await fetchJson(`${leaderUrl}/v1/faucet`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ address: senderAddr }),
    });
    if (faucetRes.status !== 200 || !faucetRes.json?.tx_id) {
      throw new Error(`Faucet failed: HTTP ${faucetRes.status} ${faucetRes.text}`);
    }
    const faucetTxId = faucetRes.json.tx_id;

    // Wait until faucet tx is confirmed on leader
    const faucetDeadline = Date.now() + 20_000;
    let faucetConfirmed = false;
    while (Date.now() < faucetDeadline) {
      const txRes = await fetchJson(`${leaderUrl}/v1/tx/${faucetTxId}`);
      if (txRes.status === 200 && txRes.json?.status === 'confirmed') {
        faucetConfirmed = true;
        break;
      }
      await sleep(200);
    }
    if (!faucetConfirmed) {
      throw new Error('Faucet drip did not confirm in time');
    }

    // Submit hybrid ML-DSA-65 transfer
    const chainId = leaderInfo0.chain_id;
    const transferIntent = {
      chain_id: chainId,
      from: senderAddr,
      to: recipientAddr,
      asset: 'ZKO',
      amount: TRANSFER_AMOUNT_ZEK.toString(),
      fee_zek: FEE_ZEK.toString(),
      nonce: 0,
      expires_at_unix: Math.floor(Date.now() / 1000) + 600,
    };
    const transferEnv = signEnvelope(
      senderKp,
      `${chainId}:tx:v1`,
      JSON.stringify(transferIntent)
    );
    const submitRes = await fetchJson(`${leaderUrl}/v1/tx/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ envelope: transferEnv }),
    });
    if (submitRes.status !== 200 || !submitRes.json?.tx_id) {
      throw new Error(`Transfer submit failed: HTTP ${submitRes.status} ${submitRes.text}`);
    }
    const transferTxId = submitRes.json.tx_id;

    // Wait until leader confirms transfer and follower matches height & state_root
    const syncDeadline = Date.now() + 30_000;
    let matchedHeight = null;
    let matchedStateRoot = null;
    let matchedTotalTxs = null;
    let transferBlockHeight = null;

    while (Date.now() < syncDeadline) {
      const lTx = await fetchJson(`${leaderUrl}/v1/tx/${transferTxId}`);
      if (lTx.status === 200 && lTx.json?.status === 'confirmed') {
        transferBlockHeight = lTx.json.block_height;
        const lInfo = (await fetchJson(`${leaderUrl}/v1/info`)).json;
        const fInfo = (await fetchJson(`${followerUrl}/v1/info`)).json;
        if (
          fInfo.height >= lInfo.height &&
          fInfo.height === lInfo.height &&
          fInfo.state_root === lInfo.state_root
        ) {
          matchedHeight = fInfo.height;
          matchedStateRoot = fInfo.state_root;
          matchedTotalTxs = fInfo.total_txs;
          break;
        }
      }
      await sleep(250);
    }
    if (matchedHeight === null) {
      throw new Error('Follower did not converge to leader height and state_root in time');
    }

    const expectedSenderZko = (
      1_000_000n * 10n ** 18n - TRANSFER_AMOUNT_ZEK - FEE_ZEK
    ).toString();
    const expectedRecipientZko = TRANSFER_AMOUNT_ZEK.toString();

    recordStep(
      results,
      'D1-02',
      '24-word wallet funded, hybrid transfer confirmed & follower synced',
      true,
      `height=${matchedHeight} block=${transferBlockHeight} state_root=${matchedStateRoot.slice(0, 16)}... txs=${matchedTotalTxs}`,
      Date.now() - t2
    );

    // Step 3: PULL THE PLUG - SIGKILL the leader node
    const t3 = Date.now();
    await stopChild(leader.child, 'SIGKILL');
    let leaderReachable = true;
    let deadErrCode = 'none';
    try {
      await fetchJson(`${leaderUrl}/health`, {}, 2_000);
    } catch (err) {
      leaderReachable = false;
      deadErrCode = err?.cause?.code || err?.code || err?.name || 'unreachable';
    }
    if (leaderReachable) {
      throw new Error('Leader responded after SIGKILL');
    }
    recordStep(
      results,
      'D1-03',
      'Kill switch: leader terminated with SIGKILL and unreachable',
      true,
      `leader=${leaderUrl} error=${deadErrCode}`,
      Date.now() - t3
    );

    // Drop references to live sender keypair so recovery is strictly from 24 words
    const recoveryPhraseOnly = String(recoveryWords);
    const expectedAddrCopy = String(senderAddr);

    // Step 4: Restore wallet strictly from 24 BIP-39 words (zero cached state)
    const t4 = Date.now();
    const restored = restoreAddressFromWordsOnly(recoveryPhraseOnly);
    const addrMatch = restored.address === expectedAddrCopy;
    if (!addrMatch) {
      throw new Error(`Recovered address mismatch: ${restored.address} !== ${expectedAddrCopy}`);
    }
    recordStep(
      results,
      'D1-04',
      'Cold restore strictly from 24 recovery words',
      true,
      `address=${restored.address.slice(0, 18)}...${restored.address.slice(-8)} (exact match)`,
      Date.now() - t4
    );

    // Step 5: Read balance & signed tx from surviving follower + re-verify ML-DSA-65 locally in WASM
    const t5 = Date.now();
    const fSender = await fetchJson(`${followerUrl}/v1/address/${encodeURIComponent(restored.address)}`);
    if (fSender.status !== 200 || fSender.json?.balances?.ZKO !== expectedSenderZko) {
      throw new Error(
        `Follower sender balance mismatch: got ${fSender.json?.balances?.ZKO}, expected ${expectedSenderZko}`
      );
    }
    const fRecipient = await fetchJson(`${followerUrl}/v1/address/${encodeURIComponent(recipientAddr)}`);
    if (fRecipient.status !== 200 || fRecipient.json?.balances?.ZKO !== expectedRecipientZko) {
      throw new Error(
        `Follower recipient balance mismatch: got ${fRecipient.json?.balances?.ZKO}, expected ${expectedRecipientZko}`
      );
    }
    const fTx = await fetchJson(`${followerUrl}/v1/tx/${transferTxId}`);
    if (fTx.status !== 200 || !fTx.json?.envelope) {
      throw new Error(`Follower missing tx ${transferTxId}: HTTP ${fTx.status}`);
    }
    const sigOk = verifyEnvelope(fTx.json.envelope);
    if (!sigOk) {
      throw new Error('Local WASM ML-DSA-65 signature re-verification failed');
    }
    recordStep(
      results,
      'D1-05',
      'Follower serves intact balance + locally re-verified ML-DSA-65 envelope',
      true,
      `sender_zko=${fSender.json.balances.ZKO} recip_zko=${fRecipient.json.balances.ZKO} pq_sig_bytes=${fTx.json.pq_sig_bytes} wasm_verify=true`,
      Date.now() - t5
    );

    // Step 6: Verify honest liveness limit (follower refuses writes while sole leader is dead)
    const t6 = Date.now();
    const writeAttempt = await fetchJson(`${followerUrl}/v1/faucet`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ address: restored.address }),
    });
    if (writeAttempt.status !== 409) {
      throw new Error(`Expected HTTP 409 from read-only follower write, got ${writeAttempt.status}`);
    }
    recordStep(
      results,
      'D1-06',
      'Read-only follower rejects writes while sole leader is dead (expected until Wave 3)',
      true,
      `HTTP ${writeAttempt.status} (${writeAttempt.json?.error || 'conflict'})`,
      Date.now() - t6
    );

    // Step 7: Export JSONL snapshot from surviving follower -> Rust `import` into brand-new 3rd redb dir
    const t7 = Date.now();
    const genesisResp = (await fetchJson(`${followerUrl}/v1/genesis`)).json;
    if (!genesisResp?.genesis || !genesisResp?.genesis_hash) {
      throw new Error('Follower GET /v1/genesis returned invalid payload');
    }

    const lines = [
      JSON.stringify({
        type: 'genesis',
        genesis: genesisResp.genesis,
        genesis_hash: genesisResp.genesis_hash,
      }),
    ];

    let nextFrom = 0;
    let exportedBlocks = 0;
    while (true) {
      const pageRes = await fetchJson(`${followerUrl}/v1/sync/blocks?from=${nextFrom}&limit=100`);
      if (pageRes.status !== 200 || !Array.isArray(pageRes.json?.blocks)) {
        throw new Error(`Follower GET /v1/sync/blocks failed: HTTP ${pageRes.status}`);
      }
      const batch = pageRes.json.blocks;
      if (batch.length === 0) break;
      for (const block of batch) {
        lines.push(JSON.stringify({ type: 'block', block }));
        const h = typeof block?.height === 'number' ? block.height : block?.summary?.height;
        if (typeof h === 'number') nextFrom = h + 1;
        exportedBlocks += 1;
      }
      if (batch.length < 100 || nextFrom > pageRes.json.tip_height) break;
    }

    fs.writeFileSync(snapshotPath, `${lines.join('\n')}\n`, 'utf8');
    const snapshotBytes = fs.statSync(snapshotPath).size;
    const snapshotLines = lines.length;

    // Import into a brand-new 3rd redb directory using the Rust CLI verifier
    const importOutRaw = execFileSync(
      binPath,
      ['import', '--data-dir', importedDir, '--in', snapshotPath],
      {
        env: { ...process.env, RUST_LOG: 'info' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    const importLog = stripAnsi(importOutRaw);
    const impChainId = parseKvLog(importLog, 'chain_id');
    const impGenesisHash = parseKvLog(importLog, 'genesis_hash');
    const impHeight = Number.parseInt(parseKvLog(importLog, 'height') || '-1', 10);
    const impTotalTxs = Number.parseInt(parseKvLog(importLog, 'total_txs') || '-1', 10);
    const impStateRoot = parseKvLog(importLog, 'state_root');

    if (impChainId !== leaderInfo0.chain_id) {
      throw new Error(`Imported chain_id mismatch: ${impChainId} !== ${leaderInfo0.chain_id}`);
    }
    if (impGenesisHash !== leaderInfo0.genesis_hash) {
      throw new Error(`Imported genesis_hash mismatch: ${impGenesisHash} !== ${leaderInfo0.genesis_hash}`);
    }
    if (impHeight !== matchedHeight) {
      throw new Error(`Imported height mismatch: ${impHeight} !== ${matchedHeight}`);
    }
    if (impTotalTxs !== matchedTotalTxs) {
      throw new Error(`Imported total_txs mismatch: ${impTotalTxs} !== ${matchedTotalTxs}`);
    }
    if (impStateRoot !== matchedStateRoot) {
      throw new Error(`Imported state_root mismatch: ${impStateRoot} !== ${matchedStateRoot}`);
    }

    recordStep(
      results,
      'D1-07',
      'Snapshot export (from live follower) -> Rust verified import into fresh 3rd redb dir',
      true,
      `blocks=${exportedBlocks} bytes=${snapshotBytes} lines=${snapshotLines} height=${impHeight} state_root=${impStateRoot.slice(0, 16)}... total_txs=${impTotalTxs}`,
      Date.now() - t7
    );

    // Step 8: Offline CLI `export` on follower data dir (no leader sealer.key) -> verified `import`
    const t8 = Date.now();
    await stopChild(follower.child, 'SIGTERM');
    follower = null;
    const cliExportPath = path.join(rootDir, 'cli-follower-export.jsonl');
    const cliImportedDir = path.join(rootDir, 'imported-from-cli-follower');
    const sealerKeyPath = path.join(followerDir, 'sealer.key');
    if (fs.existsSync(sealerKeyPath)) {
      throw new Error(`Follower unexpectedly has sealer.key before offline export: ${sealerKeyPath}`);
    }
    execFileSync(
      binPath,
      ['export', '--data-dir', followerDir, '--genesis', opts.genesis, '--out', cliExportPath],
      {
        env: { ...process.env, RUST_LOG: 'info' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    if (fs.existsSync(sealerKeyPath)) {
      throw new Error(`Offline export created unexpected sealer.key in follower dir: ${sealerKeyPath}`);
    }
    const cliBytes = fs.statSync(cliExportPath).size;
    const cliImportOutRaw = execFileSync(
      binPath,
      ['import', '--data-dir', cliImportedDir, '--in', cliExportPath],
      {
        env: { ...process.env, RUST_LOG: 'info' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    const cliImportLog = stripAnsi(cliImportOutRaw);
    const cliImpChainId = parseKvLog(cliImportLog, 'chain_id');
    const cliImpGenesisHash = parseKvLog(cliImportLog, 'genesis_hash');
    const cliImpHeight = Number.parseInt(parseKvLog(cliImportLog, 'height') || '-1', 10);
    const cliImpTotalTxs = Number.parseInt(parseKvLog(cliImportLog, 'total_txs') || '-1', 10);
    const cliImpStateRoot = parseKvLog(cliImportLog, 'state_root');
    if (
      cliImpChainId !== leaderInfo0.chain_id ||
      cliImpGenesisHash !== leaderInfo0.genesis_hash ||
      cliImpHeight !== matchedHeight ||
      cliImpTotalTxs !== matchedTotalTxs ||
      cliImpStateRoot !== matchedStateRoot
    ) {
      throw new Error(
        `Offline follower CLI export->import mismatch: chain=${cliImpChainId} height=${cliImpHeight} total_txs=${cliImpTotalTxs} state_root=${cliImpStateRoot}`
      );
    }
    recordStep(
      results,
      'D1-08',
      'Offline CLI export on follower data dir (no sealer.key) -> verified import',
      true,
      `bytes=${cliBytes} sealer_key=absent height=${cliImpHeight} state_root=${cliImpStateRoot.slice(0, 16)}... total_txs=${cliImpTotalTxs}`,
      Date.now() - t8,
      'PASS'
    );

    printScorecard(results, startedAt, {
      chainId: leaderInfo0.chain_id,
      genesisHash: leaderInfo0.genesis_hash,
      height: matchedHeight,
      stateRoot: matchedStateRoot,
      totalTxs: matchedTotalTxs,
      snapshotBytes,
      snapshotLines,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recordStep(results, 'FAIL', 'Drill aborted', false, msg, 0);
    if (leader) {
      console.error('--- Leader logs ---\n', leader.getLogs());
    }
    if (follower) {
      console.error('--- Follower logs ---\n', follower.getLogs());
    }
    process.exitCode = 1;
  } finally {
    if (leader) await stopChild(leader.child, 'SIGKILL');
    if (follower) await stopChild(follower.child, 'SIGKILL');
    if (!opts.keepData) {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  }
}

function printScorecard(results, startedAt, summary) {
  const passed = results.filter((r) => r.badge === 'PASS').length;
  const warned = results.filter((r) => r.badge === 'WARN').length;
  const failed = results.filter((r) => r.badge === 'FAIL').length;
  const total = results.length;
  console.log('\n============================================================');
  console.log('Zekko Kill-Switch Sovereignty Drill Scorecard');
  console.log('============================================================');
  console.log(`Started (UTC)        : ${startedAt}`);
  console.log(`Chain ID             : ${summary.chainId}`);
  console.log(`Genesis hash         : ${summary.genesisHash}`);
  console.log(`Verified height      : ${summary.height} (total_txs=${summary.totalTxs})`);
  console.log(`Verified state_root  : ${summary.stateRoot}`);
  console.log(`Snapshot size        : ${summary.snapshotBytes} bytes (${summary.snapshotLines} JSONL lines)`);
  console.log(`External hosts used  : NONE (loopback only; zero zekko.network calls)`);
  console.log(`Result               : ${passed} PASS, ${warned} WARN, ${failed} FAIL (${total} checks)`);
  console.log('\nWhat survived: 24-word recovery keys, verified balances, signed PQ history, and portable snapshots.');
  console.log('What stops while sole leader is dead: new block production and write admission (HTTP 409) until Wave 3 multi-sealer.');
}

main().catch((err) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
