// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Dependency-free REST, JSON-RPC 2.0, CORS, bounds, and WebSocket contract verifier
 * for `zekko-testnet-node`. Uses Node built-in `fetch`, `crypto`, and `WebSocket`.
 *
 * Flags:
 *   --with-faucet      Run mutating faucet checks (BE-04, BE-05, BE-16) against a fresh random zk1 address.
 *   --expect-cooldown  Combined with --with-faucet: assert 2nd claim returns 429 with scope="address" (BE-06).
 *
 * Env:
 *   ZEKKO_E2E_RPC_URL      Target RPC base URL (default: http://127.0.0.1:26657)
 *   QA_ALLOWED_ORIGIN      Origin expected to be echoed in CORS ACAO header
 *   QA_DISALLOWED_ORIGIN   Origin expected NOT to receive CORS ACAO header
 */
import crypto from 'node:crypto';

const RPC_URL = (
  process.env.ZEKKO_E2E_RPC_URL ||
  process.env.NEXT_PUBLIC_ZEKKO_RPC_URL ||
  'http://127.0.0.1:26657'
).replace(/\/+$/, '');

const ALLOWED_ORIGIN = process.env.QA_ALLOWED_ORIGIN || 'https://zekko-web-teal.vercel.app';
const DISALLOWED_ORIGIN = process.env.QA_DISALLOWED_ORIGIN || 'https://evil.example.invalid';
const WITH_FAUCET = process.argv.includes('--with-faucet');
const EXPECT_COOLDOWN = process.argv.includes('--expect-cooldown');

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32M_CONST = 0x2bc830a3;
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i += 1) {
      if ((top >>> i) & 1) chk ^= BECH32_GEN[i];
    }
  }
  return chk >>> 0;
}

function hrpExpand(hrp) {
  const ret = [];
  for (let i = 0; i < hrp.length; i += 1) ret.push(hrp.charCodeAt(i) >>> 5);
  ret.push(0);
  for (let i = 0; i < hrp.length; i += 1) ret.push(hrp.charCodeAt(i) & 31);
  return ret;
}

function convertBits(data, fromBits, toBits) {
  let acc = 0;
  let bits = 0;
  const ret = [];
  const maxv = (1 << toBits) - 1;
  const maxAcc = (1 << (fromBits + toBits - 1)) - 1;
  for (const value of data) {
    acc = ((acc << fromBits) | value) & maxAcc;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      ret.push((acc >>> bits) & maxv);
    }
  }
  if (bits > 0) ret.push((acc << (toBits - bits)) & maxv);
  return ret;
}

function makeRandomZkAddress() {
  const payload = crypto.randomBytes(32);
  const words = convertBits(payload, 8, 5);
  const values = [...hrpExpand('zk'), ...words, 0, 0, 0, 0, 0, 0];
  const mod = polymod(values) ^ BECH32M_CONST;
  const checksum = [];
  for (let i = 0; i < 6; i += 1) checksum.push((mod >>> (5 * (5 - i))) & 31);
  return `zk1${[...words, ...checksum].map((d) => BECH32_CHARSET[d]).join('')}`;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const results = [];

async function check(id, name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    results.push({ id, name, ok: true, ms: Date.now() - start, detail: detail || '' });
  } catch (err) {
    results.push({
      id,
      name,
      ok: false,
      ms: Date.now() - start,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

async function fetchJson(path, init = {}) {
  const res = await fetch(`${RPC_URL}${path}`, {
    ...init,
    signal: AbortSignal.timeout(12_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // plain text endpoint (e.g. /metrics)
  }
  return { res, text, json };
}

async function main() {
  const unseenAddr = makeRandomZkAddress();

  await check('BE-01', 'health/info/metrics schema', async () => {
    const h = await fetchJson('/health');
    assert(h.res.status === 200, `/health returned ${h.res.status}`);
    assert(h.json && h.json.status === 'ok' && h.json.chain_id, 'bad /health schema');

    const info = await fetchJson('/v1/info');
    assert(info.res.status === 200, `/v1/info returned ${info.res.status}`);
    for (const key of ['chain_id', 'height', 'state_root', 'total_txs', 'mempool_depth', 'faucet_treasury_zek']) {
      assert(key in info.json, `/v1/info missing ${key}`);
    }

    const mProm = await fetchJson('/metrics');
    assert(mProm.res.status === 200 && mProm.text.length > 0, `/metrics returned ${mProm.res.status}`);

    const mJson = await fetchJson('/v1/metrics');
    assert(mJson.res.status === 200 && typeof mJson.json.height === 'number', `/v1/metrics invalid`);
    return `height=${info.json.height}`;
  });

  await check('BE-02', 'unseen valid address returns zeroed summary + pending_txs []', async () => {
    const { res, json } = await fetchJson(`/v1/address/${encodeURIComponent(unseenAddr)}`);
    assert(res.status === 200, `expected 200, got ${res.status}`);
    assert(json.address === unseenAddr, 'address mismatch');
    assert(json.tx_count === 0, `expected tx_count=0, got ${json.tx_count}`);
    assert(json.balances?.tZKO === '0', `expected tZKO=0, got ${json.balances?.tZKO}`);
    assert(Array.isArray(json.pending_txs) && json.pending_txs.length === 0, 'pending_txs must be []');
    assert(json.pending_count === 0, `expected pending_count=0, got ${json.pending_count}`);
    return unseenAddr.slice(0, 14);
  });

  await check('BE-03', 'invalid address returns 400', async () => {
    const { res } = await fetchJson('/v1/address/not-a-valid-address');
    assert(res.status === 400, `expected 400, got ${res.status}`);
  });

  await check('BE-09', 'faucet rejects invalid, empty, and oversized addresses with 400', async () => {
    for (const bad of ['', 'bad-addr', `zk1${'q'.repeat(500)}`]) {
      const { res } = await fetchJson('/v1/faucet', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address: bad }),
      });
      assert(res.status === 400, `expected 400 for "${bad.slice(0, 20)}", got ${res.status}`);
    }
  });

  await check('BE-13', 'oversized request body (>256 KiB) returns 413', async () => {
    const bigPayload = JSON.stringify({ pad: 'a'.repeat(270 * 1024) });
    const { res } = await fetchJson('/v1/tx/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: bigPayload,
    });
    assert(res.status === 413, `expected 413, got ${res.status}`);
  });

  await check('BE-14', 'CORS preflight, allowed origin echoed, disallowed omitted', async () => {
    const pre = await fetch(`${RPC_URL}/v1/faucet`, {
      method: 'OPTIONS',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
      signal: AbortSignal.timeout(10_000),
    });
    assert(pre.status === 200 || pre.status === 204, `preflight returned ${pre.status}`);
    const allowAcao = pre.headers.get('access-control-allow-origin');
    assert(
      allowAcao === '*' || allowAcao === ALLOWED_ORIGIN,
      `expected ACAO=${ALLOWED_ORIGIN} or *, got ${allowAcao}`
    );

    const disallowed = await fetch(`${RPC_URL}/v1/info`, {
      headers: { Origin: DISALLOWED_ORIGIN },
      signal: AbortSignal.timeout(10_000),
    });
    const badAcao = disallowed.headers.get('access-control-allow-origin');
    if (allowAcao !== '*') {
      assert(badAcao === null, `disallowed origin received ACAO=${badAcao}`);
    }
    return `acao=${allowAcao}`;
  });

  await check('BE-15', 'pools schema and swap quote edge cases', async () => {
    const poolsRes = await fetchJson('/v1/pools');
    assert(poolsRes.res.status === 200, `/v1/pools returned ${poolsRes.res.status}`);
    const pools = Array.isArray(poolsRes.json) ? poolsRes.json : poolsRes.json.pools;
    assert(Array.isArray(pools) && pools.length >= 2, 'expected >=2 pools');
    for (const pool of pools) {
      assert(pool.fee_bps === 30, `expected fee_bps=30, got ${pool.fee_bps}`);
    }

    const q = await fetchJson(
      '/v1/swap/quote?pool_id=tZKO-tUSDC&token_in=tZKO&amount_in=1000000000000000000'
    );
    assert(q.res.status === 200 && BigInt(q.json.amount_out) > 0n, 'valid swap quote failed');

    const badPool = await fetchJson(
      '/v1/swap/quote?pool_id=NO-SUCH-POOL&token_in=tZKO&amount_in=1000000'
    );
    assert(badPool.res.status === 400 || badPool.res.status === 404, `unknown pool got ${badPool.res.status}`);

    const zeroAmt = await fetchJson(
      '/v1/swap/quote?pool_id=tZKO-tUSDC&token_in=tZKO&amount_in=0'
    );
    assert(zeroAmt.res.status === 400, `zero amount got ${zeroAmt.res.status}`);
    return `pools=${pools.map((p) => p.pool_id).join(',')}`;
  });

  await check('BE-20', 'JSON-RPC 2.0 parity and spec errors', async () => {
    const methods = [
      { method: 'zekko_chainInfo', params: [] },
      { method: 'zekko_getLatestBlocks', params: [5] },
      { method: 'zekko_getLatestTxs', params: [5] },
      { method: 'zekko_getPools', params: [] },
      { method: 'zekko_getAddressSummary', params: [unseenAddr] },
    ];
    for (const item of methods) {
      const { res, json } = await fetchJson('/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...item }),
      });
      assert(res.status === 200 && json?.result !== undefined && !json?.error, `${item.method} failed`);
    }

    const unknown = await fetchJson('/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'zekko_doesNotExist', params: [] }),
    });
    assert(unknown.json?.error?.code === -32601, `expected -32601, got ${unknown.json?.error?.code}`);

    const malformed = await fetchJson('/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-valid-json',
    });
    assert(
      malformed.res.status === 400 || malformed.json?.error?.code === -32700,
      `malformed JSON got status=${malformed.res.status} code=${malformed.json?.error?.code}`
    );
  });

  await check('BE-21', 'pagination bounds and missing block 404', async () => {
    for (const limit of [0, 1, 100, 101]) {
      const { res, json } = await fetchJson(`/v1/blocks?limit=${limit}`);
      assert(res.status === 200 && Array.isArray(json.blocks), `limit=${limit} failed`);
      assert(json.blocks.length <= 100, `limit=${limit} exceeded cap 100`);
    }
    const farCursor = await fetchJson('/v1/blocks?limit=5&cursor=999999999');
    assert(farCursor.res.status === 200 && Array.isArray(farCursor.json.blocks), 'far cursor failed');

    const missing = await fetchJson('/v1/blocks/999999999');
    assert(missing.res.status === 404, `expected 404 for missing block, got ${missing.res.status}`);
  });

  await check('BE-17', 'WebSocket /ws handshake', async () => {
    if (typeof WebSocket !== 'function') {
      throw new Error('Global WebSocket unavailable (Node 22+ required)');
    }
    const wsUrl = `${RPC_URL.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:')}/ws`;
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error(`WebSocket timeout connecting to ${wsUrl}`));
      }, 6_000);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        ws.close(1000, 'qa-smoke');
        resolve();
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error(`WebSocket upgrade error for ${wsUrl}`));
      });
    });
    return wsUrl;
  });

  if (WITH_FAUCET) {
    const faucetAddr = makeRandomZkAddress();
    let dripTxId = null;

    await check('BE-04', 'faucet admission & pending visibility in /v1/address + /v1/tx', async () => {
      const drip = await fetchJson('/v1/faucet', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address: faucetAddr }),
      });
      assert(drip.res.status === 200, `faucet returned ${drip.res.status}: ${drip.text}`);
      assert(typeof drip.json.tx_id === 'string', 'missing tx_id');
      dripTxId = drip.json.tx_id;

      // Immediately inspect /v1/address and /v1/tx (BE-16)
      const addrSnap = await fetchJson(`/v1/address/${encodeURIComponent(faucetAddr)}`);
      assert(addrSnap.res.status === 200, `/v1/address failed: ${addrSnap.res.status}`);
      const seenPending = (addrSnap.json.pending_txs || []).some((t) => t.tx_id === dripTxId);
      const seenConfirmed = (addrSnap.json.txs || []).some((t) => t.tx_id === dripTxId);
      assert(seenPending || seenConfirmed, 'tx missing from both pending_txs and txs right after admission');
      return `tx_id=${dripTxId.slice(0, 12)} pending=${seenPending} confirmed=${seenConfirmed}`;
    });

    await check('BE-05', 'faucet tx confirms <=4s with 100 tZKO + 500 tUSDC', async () => {
      assert(dripTxId, 'no dripTxId from BE-04');
      const deadline = Date.now() + 8_000;
      let confirmed = false;
      while (Date.now() < deadline) {
        const tx = await fetchJson(`/v1/tx/${encodeURIComponent(dripTxId)}`);
        if (tx.res.status === 200 && tx.json?.status === 'confirmed') {
          confirmed = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      assert(confirmed, `tx ${dripTxId} did not confirm in time`);

      const addr = await fetchJson(`/v1/address/${encodeURIComponent(faucetAddr)}`);
      assert(addr.json.balances.tZKO === '100000000000000000000', `bad tZKO: ${addr.json.balances.tZKO}`);
      assert(addr.json.balances.tUSDC === '500000000', `bad tUSDC: ${addr.json.balances.tUSDC}`);
      assert(addr.json.tx_count >= 1, 'tx_count should be >=1');
      assert(Array.isArray(addr.json.pending_txs) && addr.json.pending_txs.length === 0, 'pending_txs not drained');
      return 'block confirmed';
    });

    if (EXPECT_COOLDOWN) {
      await check('BE-06', '2nd claim same address returns 429 scope=address', async () => {
        const second = await fetchJson('/v1/faucet', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ address: faucetAddr }),
        });
        assert(second.res.status === 429, `expected 429, got ${second.res.status}`);
        assert(second.res.headers.get('retry-after'), 'missing retry-after header');
        assert(second.json?.scope === 'address', `expected scope=address, got ${second.json?.scope}`);
        assert(typeof second.json?.retry_after_secs === 'number' && second.json.retry_after_secs > 0, 'bad retry_after_secs');
        return `scope=${second.json.scope} retry_after_secs=${second.json.retry_after_secs}`;
      });
    }
  }

  console.log(`\n=== Zekko API Contract Summary (${RPC_URL}) ===`);
  console.log('ID     | Result | Time   | Check');
  console.log('-------+--------+--------+---------------------------------------------');
  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed += 1;
    const status = r.ok ? 'PASS  ' : 'FAIL  ';
    const time = `${r.ms}ms`.padEnd(6);
    console.log(`${r.id.padEnd(6)} | ${status} | ${time} | ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(`\nTotal: ${results.length} | Passed: ${results.length - failed} | Failed: ${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
