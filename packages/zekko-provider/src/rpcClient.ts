// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Typed HTTP REST, JSON-RPC 2.0, and WebSocket client for `zekko-testnet-node`.
 */

import {
  type AddressBalances,
  type AddressSummary,
  type AmmPoolState,
  type BlockDetail,
  type BlocksPage,
  type ChainInfo,
  type FaucetResponse,
  type HealthResponse,
  type HybridEnvelope,
  type NodeMetrics,
  type RateLimitScope,
  type RpcPingResult,
  type RpcPreset,
  type SubmitTxResponse,
  type SwapQuoteResponse,
  type TestnetAsset,
  type TxRecord,
  type TxsPage,
  type WsConnectionStatus,
  type WsEvent,
} from './types.js';

const LEGACY_ASSET_SYMBOL_MAP: Readonly<Record<string, TestnetAsset>> = {
  tZKO: 'ZKO',
  tUSDC: 'USDC',
  tWBTC: 'WBTC',
};

/** Normalize a canonical or legacy-prefixed asset symbol (`tZKO` -> `ZKO`, etc.). */
export function normalizeAssetSymbol(symbol: string): string {
  const trimmed = symbol.trim();
  return LEGACY_ASSET_SYMBOL_MAP[trimmed] ?? trimmed;
}

/** Normalize a canonical or legacy-prefixed AMM pool ID (`tZKO-tUSDC` -> `ZKO-USDC`, etc.). */
export function normalizePoolId(poolId: string): string {
  const trimmed = poolId.trim();
  if (!trimmed.includes('-')) {
    return normalizeAssetSymbol(trimmed);
  }
  return trimmed
    .split('-')
    .map((part) => normalizeAssetSymbol(part))
    .join('-');
}

/** Normalize account balance maps from either canonical (`ZKO`/`USDC`/`WBTC`) or legacy keys. */
export function normalizeBalances(
  raw: Partial<Record<string, string>> | null | undefined
): AddressBalances {
  return {
    ZKO: raw?.['ZKO'] ?? raw?.['tZKO'] ?? '0',
    USDC: raw?.['USDC'] ?? raw?.['tUSDC'] ?? '0',
    WBTC: raw?.['WBTC'] ?? raw?.['tWBTC'] ?? '0',
  };
}

/** Normalize faucet drip amounts from either canonical (`ZKO`/`USDC`) or legacy keys. */
export function normalizeFaucetAmounts(
  raw: Partial<Record<string, string>> | null | undefined
): FaucetResponse['amounts'] {
  return {
    ZKO: raw?.['ZKO'] ?? raw?.['tZKO'] ?? '0',
    USDC: raw?.['USDC'] ?? raw?.['tUSDC'] ?? '0',
  };
}

/** Normalize AMM pool state symbols and pool IDs to canonical names. */
export function normalizePoolState(pool: AmmPoolState): AmmPoolState {
  return {
    ...pool,
    pool_id: normalizePoolId(pool.pool_id),
    token_a: normalizeAssetSymbol(pool.token_a),
    token_b: normalizeAssetSymbol(pool.token_b),
  };
}

/** Normalize swap quote symbols and pool IDs to canonical names. */
export function normalizeSwapQuote(quote: SwapQuoteResponse): SwapQuoteResponse {
  return {
    ...quote,
    pool_id: normalizePoolId(quote.pool_id),
    token_in: normalizeAssetSymbol(quote.token_in),
    token_out: normalizeAssetSymbol(quote.token_out),
  };
}

/** Normalize transaction asset and optional swap details to canonical names. */
export function normalizeTxRecord(tx: TxRecord): TxRecord {
  return {
    ...tx,
    asset: normalizeAssetSymbol(tx.asset),
    swap_details: tx.swap_details
      ? {
          ...tx.swap_details,
          pool_id: normalizePoolId(tx.swap_details.pool_id),
          token_in: normalizeAssetSymbol(tx.swap_details.token_in),
          token_out: normalizeAssetSymbol(tx.swap_details.token_out),
        }
      : null,
  };
}

const FALLBACK_PUBLIC_RPC_URL = 'https://testnet-rpc.zekko.network';
const VM7_FOLLOWER_RPC_URL = 'https://vm7-rpc.zekko.network';
const LOCALHOST_RPC_URL = 'http://127.0.0.1:26657';
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

/** Read default RPC URL from `NEXT_PUBLIC_ZEKKO_RPC_URL` when available, otherwise use the public testnet endpoint. */
export function getDefaultRpcUrl(): string {
  if (typeof process !== 'undefined' && process.env && typeof process.env['NEXT_PUBLIC_ZEKKO_RPC_URL'] === 'string') {
    const candidate = process.env['NEXT_PUBLIC_ZEKKO_RPC_URL'].trim();
    if (candidate.length > 0) {
      return normalizeRpcUrl(candidate);
    }
  }
  return FALLBACK_PUBLIC_RPC_URL;
}

/** Normalize an HTTP/HTTPS RPC base URL (strips trailing slashes, validates scheme). */
export function normalizeRpcUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid RPC URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported RPC protocol "${parsed.protocol}": expected http: or https:`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

/** Convert an HTTP/HTTPS RPC URL into its corresponding `/ws` WebSocket URL. */
export function toWsUrl(rpcUrl: string): string {
  const normalized = normalizeRpcUrl(rpcUrl);
  const parsed = new URL(normalized);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const basePath = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = `${basePath}/ws`;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

/** Built-in RPC network presets. */
export const DEFAULT_RPC_PRESETS: readonly RpcPreset[] = [
  {
    id: 'zekko-public-testnet',
    name: 'Zekko Public Testnet',
    get rpcUrl(): string {
      return getDefaultRpcUrl();
    },
    get wsUrl(): string {
      return toWsUrl(getDefaultRpcUrl());
    },
    isDefault: true,
  },
  {
    id: 'zekko-vm7-follower',
    name: 'VM7 Verifying Follower (Read-Only)',
    rpcUrl: VM7_FOLLOWER_RPC_URL,
    wsUrl: toWsUrl(VM7_FOLLOWER_RPC_URL),
  },
  {
    id: 'zekko-localhost',
    name: 'Localhost Testnet',
    rpcUrl: LOCALHOST_RPC_URL,
    wsUrl: toWsUrl(LOCALHOST_RPC_URL),
  },
];

/** Typed error thrown when a `zekko-testnet-node` REST or JSON-RPC endpoint returns an error. */
export class ZekkoRpcError extends Error {
  readonly status: number;
  readonly retryAfterSecs?: number;
  readonly scope?: RateLimitScope;
  readonly code?: number;

  constructor(
    message: string,
    status: number,
    options?: { retryAfterSecs?: number; code?: number; scope?: RateLimitScope }
  ) {
    super(message);
    this.name = 'ZekkoRpcError';
    this.status = status;
    if (options?.retryAfterSecs !== undefined) {
      this.retryAfterSecs = options.retryAfterSecs;
    }
    if (options?.scope !== undefined) {
      this.scope = options.scope;
    }
    if (options?.code !== undefined) {
      this.code = options.code;
    }
  }
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}

export type WebSocketConstructor = new (url: string) => WebSocketLike;

export interface ZekkoRpcClientOptions {
  fetchImpl?: typeof fetch;
  webSocketImpl?: WebSocketConstructor;
  timeoutMs?: number;
}

interface RawErrorPayload {
  error?: string;
  message?: string;
  retry_after_secs?: number;
  scope?: string;
}

interface JsonRpcResponseEnvelope<T> {
  jsonrpc: string;
  id: number | string | null;
  result?: T;
  error?: {
    code: number;
    message: string;
  };
}

function parsePrometheusMetrics(text: string): NodeMetrics {
  const numMetric = (names: readonly string[]): number => {
    for (const name of names) {
      const match = text.match(
        new RegExp(`^${name}(?:\\{[^}]*\\})?\\s+([0-9]+(?:\\.[0-9]+)?)`, 'm')
      );
      if (match?.[1] !== undefined) {
        return Number(match[1]);
      }
    }
    return 0;
  };
  const uptime = numMetric(['zekko_uptime_seconds', 'zekko_uptime_secs']);
  return {
    height: numMetric(['zekko_chain_height', 'zekko_block_height']),
    uptime_secs: uptime,
    uptime_seconds: uptime,
    mempool_depth: numMetric(['zekko_mempool_depth']),
    total_txs: numMetric(['zekko_total_txs']),
    pq_verified_txs: numMetric(['zekko_pq_verified_txs']),
    raw: text,
  };
}

/**
 * Typed client for `crates/zekko-testnet-node` REST, JSON-RPC 2.0, and `/ws` live stream.
 */
export class ZekkoRpcClient {
  private rpcUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly webSocketImpl: WebSocketConstructor | undefined;
  private readonly timeoutMs: number;
  private rpcSeq = 1;

  constructor(rpcUrl?: string, options?: ZekkoRpcClientOptions) {
    this.rpcUrl = normalizeRpcUrl(rpcUrl ?? getDefaultRpcUrl());
    const resolvedFetch =
      options?.fetchImpl ??
      (typeof globalThis.fetch === 'function'
        ? globalThis.fetch.bind(globalThis)
        : undefined);
    if (typeof resolvedFetch !== 'function') {
      throw new Error('No fetch implementation available in this runtime');
    }
    this.fetchImpl = resolvedFetch;
    this.webSocketImpl =
      options?.webSocketImpl ??
      (typeof globalThis.WebSocket === 'function'
        ? (globalThis.WebSocket as unknown as WebSocketConstructor)
        : undefined);
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  /** Return the currently configured HTTP/HTTPS RPC base URL. */
  getRpcUrl(): string {
    return this.rpcUrl;
  }

  /** Update the active RPC base URL after validating its scheme. */
  setRpcUrl(rpcUrl: string): void {
    this.rpcUrl = normalizeRpcUrl(rpcUrl);
  }

  private async requestJson<T>(
    path: string,
    init?: RequestInit,
    baseUrlOverride?: string
  ): Promise<T> {
    const base = baseUrlOverride ? normalizeRpcUrl(baseUrlOverride) : this.rpcUrl;
    const url = `${base}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const fetchFn = this.fetchImpl;
      const response = await fetchFn(url, {
        ...init,
        signal: init?.signal ?? controller.signal,
        headers: {
          Accept: 'application/json',
          ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(init?.headers ?? {}),
        },
      });

      const text = await response.text();
      let parsed: unknown = null;
      if (text.length > 0) {
        try {
          parsed = JSON.parse(text) as unknown;
        } catch {
          parsed = null;
        }
      }

      if (!response.ok) {
        const errBody =
          parsed !== null && typeof parsed === 'object' ? (parsed as RawErrorPayload) : null;
        const message =
          errBody?.error ??
          errBody?.message ??
          (text.length > 0 ? text : `HTTP ${response.status} ${response.statusText}`);

        const retryAfterHeader = response.headers?.get?.('retry-after');
        const trimmedRetryHeader =
          typeof retryAfterHeader === 'string' ? retryAfterHeader.trim() : '';
        const parsedHeaderRetry = /^\d+$/.test(trimmedRetryHeader)
          ? Number.parseInt(trimmedRetryHeader, 10)
          : undefined;
        const bodyRetry =
          typeof errBody?.retry_after_secs === 'number' &&
          Number.isFinite(errBody.retry_after_secs) &&
          errBody.retry_after_secs >= 0
            ? Math.ceil(errBody.retry_after_secs)
            : undefined;
        const retryAfterSecs = bodyRetry ?? parsedHeaderRetry;

        const scope: RateLimitScope | undefined =
          errBody?.scope === 'address' || errBody?.scope === 'ip' ? errBody.scope : undefined;
        throw new ZekkoRpcError(message, response.status, {
          ...(retryAfterSecs !== undefined ? { retryAfterSecs } : {}),
          ...(scope !== undefined ? { scope } : {}),
        });
      }

      if (parsed === null) {
        throw new ZekkoRpcError('Empty or non-JSON response from node', response.status);
      }
      return parsed as T;
    } finally {
      clearTimeout(timer);
    }
  }

  /** `GET /health` */
  async getHealth(): Promise<HealthResponse> {
    return this.requestJson<HealthResponse>('/health');
  }

  /** `GET /v1/info` */
  async getInfo(): Promise<ChainInfo> {
    return this.requestJson<ChainInfo>('/v1/info');
  }

  /** `GET /v1/blocks?limit=&cursor=` */
  async getBlocks(limit = 20, cursor?: number): Promise<BlocksPage> {
    const params = new URLSearchParams();
    params.set('limit', String(limit));
    if (cursor !== undefined) {
      params.set('cursor', String(cursor));
    }
    return this.requestJson<BlocksPage>(`/v1/blocks?${params.toString()}`);
  }

  /** `GET /v1/blocks/:height` */
  async getBlock(height: number): Promise<BlockDetail> {
    if (!Number.isInteger(height) || height < 0) {
      throw new Error(`Invalid block height: ${height}`);
    }
    const block = await this.requestJson<BlockDetail>(`/v1/blocks/${height}`);
    return {
      ...block,
      txs: Array.isArray(block.txs) ? block.txs.map(normalizeTxRecord) : [],
    };
  }

  /** `GET /v1/txs?limit=` */
  async getTxs(limit = 20): Promise<TxsPage> {
    const params = new URLSearchParams({ limit: String(limit) });
    const page = await this.requestJson<TxsPage>(`/v1/txs?${params.toString()}`);
    return {
      ...page,
      txs: Array.isArray(page.txs) ? page.txs.map(normalizeTxRecord) : [],
    };
  }

  /** `GET /v1/tx/:txid` */
  async getTx(txid: string): Promise<TxRecord> {
    const clean = txid.trim();
    if (!clean) {
      throw new Error('Transaction ID cannot be empty');
    }
    const tx = await this.requestJson<TxRecord>(`/v1/tx/${encodeURIComponent(clean)}`);
    return normalizeTxRecord(tx);
  }

  /** `GET /v1/address/:addr` */
  async getAddress(addr: string): Promise<AddressSummary> {
    const clean = addr.trim();
    if (!clean) {
      throw new Error('Address cannot be empty');
    }
    const summary = await this.requestJson<
      Omit<AddressSummary, 'balances'> & { balances?: Partial<Record<string, string>> }
    >(`/v1/address/${encodeURIComponent(clean)}`);
    return {
      ...summary,
      balances: normalizeBalances(summary.balances),
      txs: Array.isArray(summary.txs) ? summary.txs.map(normalizeTxRecord) : [],
      ...(summary.pending_txs !== undefined
        ? { pending_txs: summary.pending_txs.map(normalizeTxRecord) }
        : {}),
    };
  }

  /** `POST /v1/faucet` */
  async requestFaucet(address: string): Promise<FaucetResponse> {
    const res = await this.requestJson<
      Omit<FaucetResponse, 'amounts'> & { amounts?: Partial<Record<string, string>> }
    >('/v1/faucet', {
      method: 'POST',
      body: JSON.stringify({ address: address.trim() }),
    });
    return {
      ...res,
      amounts: normalizeFaucetAmounts(res.amounts),
    };
  }

  /** `POST /v1/tx/submit` */
  async submitTransfer(envelope: HybridEnvelope): Promise<SubmitTxResponse> {
    return this.requestJson<SubmitTxResponse>('/v1/tx/submit', {
      method: 'POST',
      body: JSON.stringify({ envelope }),
    });
  }

  /** `GET /v1/pools` */
  async getPools(): Promise<AmmPoolState[]> {
    const res = await this.requestJson<AmmPoolState[] | { pools: AmmPoolState[] }>('/v1/pools');
    const list = Array.isArray(res) ? res : res.pools;
    return Array.isArray(list) ? list.map(normalizePoolState) : [];
  }

  /** `GET /v1/swap/quote?pool=&token_in=&amount_in=` */
  async quoteSwap(
    pool: string,
    tokenIn: TestnetAsset | string,
    amountIn: string | bigint
  ): Promise<SwapQuoteResponse> {
    const params = new URLSearchParams({
      pool: pool.trim(),
      token_in: tokenIn.trim(),
      amount_in: typeof amountIn === 'bigint' ? amountIn.toString() : amountIn.trim(),
    });
    const quote = await this.requestJson<SwapQuoteResponse>(`/v1/swap/quote?${params.toString()}`);
    return normalizeSwapQuote(quote);
  }

  /** `POST /v1/swap/submit` */
  async submitSwap(envelope: HybridEnvelope): Promise<SubmitTxResponse> {
    return this.requestJson<SubmitTxResponse>('/v1/swap/submit', {
      method: 'POST',
      body: JSON.stringify({ envelope }),
    });
  }

  /** `GET /metrics` (supports JSON telemetry or Prometheus text exposition fallback). */
  async getMetrics(): Promise<NodeMetrics> {
    const url = `${this.rpcUrl}/metrics`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const fetchFn = this.fetchImpl;
      const response = await fetchFn(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json, text/plain' },
      });
      const text = await response.text();
      if (!response.ok) {
        throw new ZekkoRpcError(
          text || `HTTP ${response.status}`,
          response.status
        );
      }
      try {
        const raw = JSON.parse(text) as Partial<NodeMetrics> & {
          faucet_treasury_tzko?: string;
        };
        const { faucet_treasury_tzko: legacyFaucetTreasury, ...rest } = raw;
        const faucetTreasuryZko = rest.faucet_treasury_zko ?? legacyFaucetTreasury;
        const normalizedUptime = rest.uptime_secs ?? rest.uptime_seconds ?? 0;
        return {
          ...rest,
          height: rest.height ?? 0,
          uptime_secs: normalizedUptime,
          mempool_depth: rest.mempool_depth ?? 0,
          total_txs: rest.total_txs ?? 0,
          pq_verified_txs: rest.pq_verified_txs ?? 0,
          ...(faucetTreasuryZko !== undefined
            ? { faucet_treasury_zko: faucetTreasuryZko }
            : {}),
          ...(Array.isArray(rest.pools) ? { pools: rest.pools.map(normalizePoolState) } : {}),
        };
      } catch {
        return parsePrometheusMetrics(text);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Execute a raw JSON-RPC 2.0 request against `POST /rpc`. */
  async rpcCall<T>(
    method: string,
    params: unknown[] | Record<string, unknown> = []
  ): Promise<T> {
    const id = this.rpcSeq++;
    const payload = await this.requestJson<JsonRpcResponseEnvelope<T>>('/rpc', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        params,
      }),
    });

    if (payload.error) {
      throw new ZekkoRpcError(payload.error.message, 200, { code: payload.error.code });
    }
    if (payload.result === undefined) {
      throw new ZekkoRpcError('Missing result in JSON-RPC response', 200);
    }
    return payload.result;
  }

  /** Measure round-trip latency and chain identity against `rpcUrl` (or active URL). */
  async pingRpc(rpcUrl?: string): Promise<RpcPingResult> {
    const targetUrl = normalizeRpcUrl(rpcUrl ?? this.rpcUrl);
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const health = await this.requestJson<HealthResponse>('/health', undefined, targetUrl);
      const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        rpcUrl: targetUrl,
        ok: health.status === 'ok',
        latencyMs: Math.max(0, Math.round(end - start)),
        chainId: health.chain_id,
        height: health.height,
      };
    } catch (err) {
      const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        rpcUrl: targetUrl,
        ok: false,
        latencyMs: Math.max(0, Math.round(end - start)),
        error: err instanceof Error ? err.message : 'RPC ping failed',
      };
    }
  }

  /**
   * Subscribe to live block and transaction events over WebSocket (`/ws`)
   * with exponential backoff auto-reconnect. Returns an `unsubscribe()` callback.
   */
  subscribeLiveEvents(
    onEvent: (event: WsEvent) => void,
    onStatus?: (status: WsConnectionStatus) => void
  ): () => void {
    const WsCtor = this.webSocketImpl;
    if (!WsCtor) {
      onStatus?.('disconnected');
      return () => undefined;
    }

    let closed = false;
    let attempt = 0;
    let socket: WebSocketLike | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = (): void => {
      if (closed) return;
      onStatus?.(attempt === 0 ? 'connecting' : 'reconnecting');

      const wsUrl = toWsUrl(this.rpcUrl);
      socket = new WsCtor(wsUrl);

      socket.onopen = () => {
        if (closed) {
          socket?.close(1000, 'unsubscribed');
          return;
        }
        attempt = 0;
        onStatus?.('connected');
      };

      socket.onmessage = (ev: { data: unknown }) => {
        if (closed || typeof ev.data !== 'string') return;
        try {
          const parsed = JSON.parse(ev.data) as Partial<WsEvent>;
          if (parsed.type === 'block' && parsed.data !== undefined) {
            onEvent({ type: 'block', data: parsed.data });
          } else if (parsed.type === 'tx' && parsed.data !== undefined) {
            onEvent({ type: 'tx', data: normalizeTxRecord(parsed.data) });
          }
        } catch {
          // Ignore malformed frames cleanly
        }
      };

      socket.onerror = () => {
        // Reconnection is handled cleanly in onclose
      };

      socket.onclose = () => {
        if (closed) {
          onStatus?.('disconnected');
          return;
        }
        attempt += 1;
        onStatus?.('reconnecting');
        const delayMs = Math.min(30_000, 1_000 * 2 ** Math.min(attempt - 1, 5));
        reconnectTimer = setTimeout(connect, delayMs);
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (socket !== null) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close(1000, 'unsubscribed');
        socket = null;
      }
      onStatus?.('disconnected');
    };
  }
}
