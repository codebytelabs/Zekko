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

export async function getBalance(address: string, opts?: RpcOpts): Promise<string> {
  const result = await rpcCall<{ balance: string }>('get_balance', { address }, opts);
  return result.balance;
}

export async function getUtxos(address: string, opts?: RpcOpts): Promise<{
  utxos: Array<{ txid: string; idx: number; amount: string; owner: string }>;
}> {
  return rpcCall('address_utxos', { address }, opts);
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
