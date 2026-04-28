/**
 * Zekko JSON-RPC 2.0 client for use inside a MetaMask Snap.
 * Uses the global `fetch` API (available via `endowment:network-access`).
 */

const DEFAULT_RPC_URL = 'http://localhost:26657';

export interface RpcOpts {
  url?: string;
}

async function rpcCall<T = unknown>(method: string, params: unknown, opts: RpcOpts = {}): Promise<T> {
  const url = opts.url || DEFAULT_RPC_URL;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Number(crypto.getRandomValues(new Uint32Array(1))[0]),
      method,
      params,
    }),
  });

  if (!res.ok) {
    throw new Error(`RPC HTTP ${res.status}: ${res.statusText}`);
  }

  const json = await res.json();
  if (json.error) {
    throw new Error(`RPC error ${json.error.code}: ${json.error.message}`);
  }
  return json.result as T;
}

// ------------------------------------------------------------------
// High-level helpers
// ------------------------------------------------------------------

// Returns balance in zek (base units, 18-decimal). Caller is responsible for
// converting to ZKO for display.
export async function getBalanceZek(address: string, opts?: RpcOpts): Promise<string> {
  const result = await rpcCall<{ balance_zek: string }>('balance', { address }, opts);
  return result.balance_zek;
}

// Devnet helper: ask the node to build, sign, and submit a transfer using a
// 32-byte ed25519 seed (privkey_hex). Used by the Snap companion dApp.
export async function devnetTransfer(
  args: { from: string; to: string; amount_zek: string; fee_zek: string; privkey_hex: string },
  opts?: RpcOpts,
): Promise<{ tx_id: string; from: string; to: string; amount_zek: string }> {
  return rpcCall('devnet_transfer', args, opts);
}

export async function getTx(txid: string, opts?: RpcOpts): Promise<unknown> {
  return rpcCall('get_tx', { txid }, opts);
}

export async function getRecentBlocks(n: number, opts?: RpcOpts): Promise<{
  items: Array<{ height: number; hash: string; timestamp: number; tx_count: number }>;
}> {
  return rpcCall('recent_blocks', { n }, opts);
}

export async function submitTx(signedTxHex: string, opts?: RpcOpts): Promise<{ txid: string; status: string }> {
  return rpcCall('submit_tx', { tx_hex: signedTxHex }, opts);
}

export async function getStats(opts?: RpcOpts): Promise<{
  height: number;
  total_issued_zek: string;
  mempool_pending: number;
  block_time_seconds: number;
  avg_tx_per_block: number;
}> {
  return rpcCall('stats', {}, opts);
}
