// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Droplets,
  ExternalLink,
  Layers,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  formatAssetAmount,
  normalizeRpcUrl,
  toWsUrl,
  useZekko,
  type AddressSummary,
  type AmmPoolState,
  type ChainInfo,
  type HealthResponse,
  type NodeMetrics,
  type TxsPage,
} from '@zekko/provider';
import { addGrouping, formatAssetSafe, formatTimestampUtc } from '@/components/explorer/format';
import {
  computeBlockRewardZek,
  GENESIS_REWARD_ZKO,
  HALVING_INTERVAL,
  MAX_HALVINGS,
  MAX_SUPPLY_ZEK,
  MAX_SUPPLY_ZKO,
  MonetaryChartSvg,
  ZEK_PER_ZKO,
} from './MonetaryChartSvg';

const POLL_INTERVAL_MS = 15_000;
const HTTP_TIMEOUT_MS = 8_000;
const WS_TIMEOUT_MS = 6_000;
const DEGRADED_RTT_MS = 1_500;
const LOCALHOST_RPC_URL = 'http://127.0.0.1:26657';

const GENESIS_FAUCET_ZKO_ZEK = 10_000_000_000n * ZEK_PER_ZKO;
const GENESIS_FAUCET_USDC_UNITS = 50_000_000n * 1_000_000n;
const FAUCET_DRIP_ZKO_ZEK = 1_000_000n * ZEK_PER_ZKO;
const FAUCET_DRIP_USDC_UNITS = 5_000n * 1_000_000n;

const GITHUB_REPO_URL = 'https://github.com/codebytelabs/Zekko';
const GITHUB_REPO_BASE = 'https://github.com/codebytelabs/Zekko/blob/main';
const SCANNER_RELEASE_TAG = 'v0.1.2-scanner';
const SCANNER_RELEASE_URL = `${GITHUB_REPO_URL}/releases/tag/${SCANNER_RELEASE_TAG}`;
const PQ_SDK_VERSION = 'v0.1.0';
const PQ_SDK_URL = `${GITHUB_REPO_URL}/tree/main/packages/pq-sdk`;
const TESTNET_NOTICE =
  'Public reference testnet · test assets have no monetary value · service may reset · independent audit pending';

type ServiceStatus = 'probing' | 'operational' | 'degraded' | 'unreachable';

interface ProbeResult<T> {
  status: ServiceStatus;
  latencyMs: number | null;
  detail: string;
  data: T | null;
}

interface EndpointSnapshot {
  rpcUrl: string;
  wsUrl: string;
  checkedAtUnix: number;
  health: ProbeResult<HealthResponse>;
  info: ProbeResult<ChainInfo>;
  metrics: ProbeResult<NodeMetrics>;
  pools: ProbeResult<AmmPoolState[]>;
  ws: ProbeResult<{ handshakeOk: boolean }>;
  faucetAddress: string | null;
  faucetAccount: AddressSummary | null;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function formatDurationSecs(totalSecs: number): string {
  if (!Number.isFinite(totalSecs) || totalSecs < 0) return '—';
  const secs = Math.floor(totalSecs);
  const days = Math.floor(secs / 86_400);
  const hours = Math.floor((secs % 86_400) / 3_600);
  const mins = Math.floor((secs % 3_600) / 60);
  const remSecs = secs % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m ${remSecs}s`;
  if (mins > 0) return `${mins}m ${remSecs}s`;
  return `${remSecs}s`;
}

function formatBigIntPercent(numerator: bigint, denominator: bigint, decimals = 4): string {
  if (denominator <= 0n) return '0.0000%';
  const scale = 10n ** BigInt(decimals);
  const scaled = (numerator * 100n * scale) / denominator;
  const whole = scaled / scale;
  const frac = (scaled % scale).toString().padStart(decimals, '0');
  return `${whole.toString()}.${frac}%`;
}

function computeBarPercent(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n || numerator <= 0n) return 0;
  const scaled = Number((numerator * 10_000n) / denominator) / 100;
  return Math.min(100, Math.max(0, scaled));
}

function formatInt(value: number | bigint | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number' && !Number.isFinite(value)) return '—';
  return addGrouping(value.toString());
}

function formatDecimalString(raw: string | undefined, maxDecimals = 6): string {
  if (!raw) return '—';
  const parts = raw.split('.');
  const whole = addGrouping(parts[0] ?? '0');
  const frac = parts[1];
  if (!frac) return whole;
  const trimmed = frac.slice(0, maxDecimals).replace(/0+$/, '');
  return trimmed.length > 0 ? `${whole}.${trimmed}` : whole;
}

function safeParseBigInt(raw: string | undefined): bigint | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  try {
    return BigInt(raw.trim());
  } catch {
    return null;
  }
}

function shortError(err: unknown): string {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return 'Request timed out';
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError') return 'Request timed out';
    return err.message;
  }
  return 'Network request failed';
}

async function fetchJsonWithTiming<T>(
  url: string,
  accept = 'application/json'
): Promise<{ data: T; latencyMs: number; httpStatus: number }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  const start = nowMs();
  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: accept },
    });
    const text = await response.text();
    const latencyMs = Math.max(0, Math.round(nowMs() - start));
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
    }
    const parsed = JSON.parse(text) as T;
    return { data: parsed, latencyMs, httpStatus: response.status };
  } finally {
    window.clearTimeout(timer);
  }
}

function probeWebSocketHandshake(wsUrl: string): Promise<ProbeResult<{ handshakeOk: boolean }>> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof window.WebSocket !== 'function') {
      resolve({
        status: 'unreachable',
        latencyMs: null,
        detail: 'WebSocket API unavailable in browser runtime',
        data: null,
      });
      return;
    }

    let settled = false;
    let socket: WebSocket | null = null;
    const start = nowMs();

    const finish = (result: ProbeResult<{ handshakeOk: boolean }>): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (socket) {
        socket.onopen = null;
        socket.onerror = null;
        socket.onclose = null;
        try {
          if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
            socket.close(1000, 'status-probe');
          }
        } catch {
          // Ignore close failures on aborted sockets
        }
        socket = null;
      }
      resolve(result);
    };

    const timer = window.setTimeout(() => {
      finish({
        status: 'unreachable',
        latencyMs: Math.max(0, Math.round(nowMs() - start)),
        detail: `WebSocket handshake timed out (${WS_TIMEOUT_MS} ms)`,
        data: null,
      });
    }, WS_TIMEOUT_MS);

    try {
      socket = new WebSocket(wsUrl);
    } catch (err) {
      finish({
        status: 'unreachable',
        latencyMs: Math.max(0, Math.round(nowMs() - start)),
        detail: shortError(err),
        data: null,
      });
      return;
    }

    socket.onopen = () => {
      const latencyMs = Math.max(0, Math.round(nowMs() - start));
      finish({
        status: latencyMs > DEGRADED_RTT_MS ? 'degraded' : 'operational',
        latencyMs,
        detail: `Handshake accepted (${wsUrl})`,
        data: { handshakeOk: true },
      });
    };

    socket.onerror = () => {
      const latencyMs = Math.max(0, Math.round(nowMs() - start));
      finish({
        status: 'unreachable',
        latencyMs,
        detail: 'WebSocket upgrade rejected or endpoint unreachable',
        data: null,
      });
    };

    socket.onclose = (ev: CloseEvent) => {
      const latencyMs = Math.max(0, Math.round(nowMs() - start));
      finish({
        status: 'unreachable',
        latencyMs,
        detail: `Socket closed before open (code ${ev.code})`,
        data: null,
      });
    };
  });
}

async function runFullEndpointProbe(rawRpcUrl: string): Promise<EndpointSnapshot> {
  const rpcUrl = normalizeRpcUrl(rawRpcUrl);
  const wsUrl = toWsUrl(rpcUrl);

  const [healthRes, infoRes, metricsRes, poolsRes, wsRes, txsRes] = await Promise.all([
    fetchJsonWithTiming<HealthResponse>(`${rpcUrl}/health`)
      .then((res): ProbeResult<HealthResponse> => {
        const okStatus = res.data.status?.toLowerCase() === 'ok';
        const status: ServiceStatus = !okStatus
          ? 'degraded'
          : res.latencyMs > DEGRADED_RTT_MS
            ? 'degraded'
            : 'operational';
        return {
          status,
          latencyMs: res.latencyMs,
          detail: `HTTP ${res.httpStatus} · status=${res.data.status} · zekko-testnet-node v${res.data.version}`,
          data: res.data,
        };
      })
      .catch((err): ProbeResult<HealthResponse> => ({
        status: 'unreachable',
        latencyMs: null,
        detail: shortError(err),
        data: null,
      })),

    fetchJsonWithTiming<ChainInfo>(`${rpcUrl}/v1/info`)
      .then((res): ProbeResult<ChainInfo> => ({
        status: res.latencyMs > DEGRADED_RTT_MS ? 'degraded' : 'operational',
        latencyMs: res.latencyMs,
        detail: `HTTP ${res.httpStatus} · height #${formatInt(res.data.height)} · mempool ${res.data.mempool_depth}`,
        data: res.data,
      }))
      .catch((err): ProbeResult<ChainInfo> => ({
        status: 'unreachable',
        latencyMs: null,
        detail: shortError(err),
        data: null,
      })),

    fetchJsonWithTiming<Partial<NodeMetrics>>(`${rpcUrl}/v1/metrics`)
      .then((res): ProbeResult<NodeMetrics> => {
        const uptime = res.data.uptime_seconds ?? res.data.uptime_secs ?? 0;
        const normalized: NodeMetrics = {
          height: res.data.height ?? 0,
          uptime_secs: uptime,
          uptime_seconds: uptime,
          mempool_depth: res.data.mempool_depth ?? 0,
          total_txs: res.data.total_txs ?? 0,
          pq_verified_txs: res.data.pq_verified_txs ?? 0,
          ...(res.data.avg_block_time_ms !== undefined
            ? { avg_block_time_ms: res.data.avg_block_time_ms }
            : {}),
          ...(res.data.total_issued_zek !== undefined
            ? { total_issued_zek: res.data.total_issued_zek }
            : {}),
          ...(res.data.max_supply_zek !== undefined
            ? { max_supply_zek: res.data.max_supply_zek }
            : {}),
          ...(res.data.faucet_treasury_zko !== undefined
            ? { faucet_treasury_zko: res.data.faucet_treasury_zko }
            : res.data.faucet_treasury_zek !== undefined
              ? { faucet_treasury_zek: res.data.faucet_treasury_zek }
              : {}),
          ...(res.data.pools !== undefined ? { pools: res.data.pools } : {}),
        };
        return {
          status: res.latencyMs > DEGRADED_RTT_MS ? 'degraded' : 'operational',
          latencyMs: res.latencyMs,
          detail: `HTTP ${res.httpStatus} · ${formatInt(normalized.total_txs)} txs · ${formatInt(normalized.pq_verified_txs)} PQ`,
          data: normalized,
        };
      })
      .catch((err): ProbeResult<NodeMetrics> => ({
        status: 'unreachable',
        latencyMs: null,
        detail: shortError(err),
        data: null,
      })),

    fetchJsonWithTiming<AmmPoolState[] | { pools: AmmPoolState[] }>(`${rpcUrl}/v1/pools`)
      .then((res): ProbeResult<AmmPoolState[]> => {
        const list = Array.isArray(res.data) ? res.data : res.data.pools;
        return {
          status: res.latencyMs > DEGRADED_RTT_MS ? 'degraded' : 'operational',
          latencyMs: res.latencyMs,
          detail: `HTTP ${res.httpStatus} · ${list.length} active pool${list.length === 1 ? '' : 's'}`,
          data: list,
        };
      })
      .catch((err): ProbeResult<AmmPoolState[]> => ({
        status: 'unreachable',
        latencyMs: null,
        detail: shortError(err),
        data: null,
      })),

    probeWebSocketHandshake(wsUrl),

    fetchJsonWithTiming<TxsPage>(`${rpcUrl}/v1/txs?limit=50`)
      .then((res) => res.data)
      .catch(() => null),
  ]);

  let faucetAddress: string | null = null;
  let faucetAccount: AddressSummary | null = null;

  if (txsRes && Array.isArray(txsRes.txs)) {
    const sampleFaucetTx = txsRes.txs.find(
      (tx) => tx.tx_type.toLowerCase() === 'faucet' && tx.from.startsWith('zk1')
    );
    if (sampleFaucetTx) {
      faucetAddress = sampleFaucetTx.from;
      try {
        const acctRes = await fetchJsonWithTiming<AddressSummary>(
          `${rpcUrl}/v1/address/${encodeURIComponent(sampleFaucetTx.from)}`
        );
        faucetAccount = acctRes.data;
      } catch {
        faucetAccount = null;
      }
    }
  }

  return {
    rpcUrl,
    wsUrl,
    checkedAtUnix: Math.floor(Date.now() / 1000),
    health: healthRes,
    info: infoRes,
    metrics: metricsRes,
    pools: poolsRes,
    ws: wsRes,
    faucetAddress,
    faucetAccount,
  };
}

function summarizeOverallStatus(snapshot: EndpointSnapshot | null): ServiceStatus {
  if (!snapshot) return 'probing';
  const statuses = [
    snapshot.health.status,
    snapshot.info.status,
    snapshot.metrics.status,
    snapshot.pools.status,
    snapshot.ws.status,
  ];
  const httpStatuses = statuses.slice(0, 4);
  if (httpStatuses.every((s) => s === 'unreachable')) {
    return 'unreachable';
  }
  if (statuses.every((s) => s === 'operational')) {
    return 'operational';
  }
  return 'degraded';
}

function StatusBadge({ status }: { status: ServiceStatus }): React.ReactElement {
  if (status === 'operational') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-semantic-ok/40 bg-semantic-ok-subtle px-2 py-0.5 font-mono text-xs font-medium text-semantic-ok">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Operational</span>
      </span>
    );
  }
  if (status === 'degraded') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-2 py-0.5 font-mono text-xs font-medium text-brand-signal">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Degraded</span>
      </span>
    );
  }
  if (status === 'probing') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-raised px-2 py-0.5 font-mono text-xs font-medium text-ink-secondary">
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <span>Probing</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle px-2 py-0.5 font-mono text-xs font-medium text-semantic-danger">
      <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Unreachable</span>
    </span>
  );
}

function OverallBanner({
  status,
  snapshot,
  rpcUrl,
}: {
  status: ServiceStatus;
  snapshot: EndpointSnapshot | null;
  rpcUrl: string;
}): React.ReactElement {
  if (status === 'operational') {
    return (
      <div
        role="status"
        className="flex flex-col gap-3 rounded-sm border border-semantic-ok/40 bg-semantic-ok-subtle px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-semantic-ok" aria-hidden="true" />
          <div>
            <p className="font-display text-sm font-semibold text-ink-primary">
              Operational — All 5 Telemetry Probes Healthy
            </p>
            <p className="mt-0.5 text-xs text-ink-secondary">
              REST endpoints, telemetry metrics, AMM pool state, and live WebSocket handshake are responding within threshold on{' '}
              <span className="font-mono text-ink-primary">{rpcUrl}</span>.
            </p>
          </div>
        </div>
        <span className="font-mono text-xs text-semantic-ok tabular-nums">
          Health RTT {snapshot?.health.latencyMs ?? '—'} ms
        </span>
      </div>
    );
  }

  if (status === 'degraded') {
    return (
      <div
        role="status"
        className="flex flex-col gap-3 rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-brand-signal" aria-hidden="true" />
          <div>
            <p className="font-display text-sm font-semibold text-ink-primary">
              Degraded — Partial Service Availability or Elevated Latency
            </p>
            <p className="mt-0.5 text-xs text-ink-secondary">
              One or more endpoints returned errors, timed out, or exceeded the {formatInt(DEGRADED_RTT_MS)} ms latency threshold. Unreachable metrics remain blank rather than estimated.
            </p>
          </div>
        </div>
        <StatusBadge status="degraded" />
      </div>
    );
  }

  if (status === 'probing') {
    return (
      <div
        role="status"
        className="flex items-center gap-3 rounded-sm border border-hairline bg-surface px-4 py-3.5"
      >
        <RefreshCw className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none text-brand-primary" aria-hidden="true" />
        <p className="text-sm text-ink-secondary">
          Running live browser probes against{' '}
          <span className="font-mono text-ink-primary">{rpcUrl}</span>...
        </p>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-sm border border-semantic-danger/40 bg-semantic-danger-subtle px-4 py-3.5"
    >
      <div className="flex items-start gap-3">
        <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-semantic-danger" aria-hidden="true" />
        <div>
          <p className="font-display text-sm font-semibold text-ink-primary">
            Unavailable — Live Node Telemetry Unreachable
          </p>
          <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
            Cannot reach <span className="font-mono text-ink-primary">{rpcUrl}</span> from this browser session. No fabricated, cached, or placeholder figures are substituted — all live readouts display{' '}
            <span className="font-mono">—</span> until a node responds. Verify CORS headers (
            <span className="font-mono">ZEKKO_CORS_ORIGINS</span>) or probe a local Docker node below.
          </p>
        </div>
      </div>
    </div>
  );
}

function ProbeTable({ snapshot }: { snapshot: EndpointSnapshot }): React.ReactElement {
  const rows: Array<{
    name: string;
    path: string;
    result: ProbeResult<unknown>;
  }> = [
    { name: 'Node Health', path: 'GET /health', result: snapshot.health },
    { name: 'Chain Info', path: 'GET /v1/info', result: snapshot.info },
    { name: 'Node Metrics', path: 'GET /v1/metrics', result: snapshot.metrics },
    { name: 'AMM Pools', path: 'GET /v1/pools', result: snapshot.pools },
    { name: 'Live Event Stream', path: 'WS /ws', result: snapshot.ws },
  ];

  return (
    <div className="overflow-x-auto rounded-sm border border-hairline bg-surface">
      <table className="w-full min-w-[640px] border-collapse text-left text-sm">
        <thead className="bg-raised text-xs text-ink-secondary">
          <tr>
            <th className="px-4 py-2.5 font-medium">Service</th>
            <th className="px-4 py-2.5 font-medium">Endpoint</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
            <th className="px-4 py-2.5 text-right font-medium">RTT Latency</th>
            <th className="px-4 py-2.5 font-medium">Probe Evidence</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.path} className="border-t border-hairline">
              <td className="px-4 py-3 font-medium text-ink-primary">{row.name}</td>
              <td className="px-4 py-3 font-mono text-xs text-ink-secondary">{row.path}</td>
              <td className="px-4 py-3">
                <StatusBadge status={row.result.status} />
              </td>
              <td className="px-4 py-3 text-right font-mono text-xs text-ink-primary tabular-nums">
                {row.result.latencyMs !== null ? `${formatInt(row.result.latencyMs)} ms` : '—'}
              </td>
              <td className="px-4 py-3 font-mono text-xs text-ink-secondary">
                {row.result.detail}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StatusClient(): React.ReactElement {
  const { rpcUrl, rpcReady, setRpcUrl } = useZekko();
  const [snapshot, setSnapshot] = useState<EndpointSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [autoPoll, setAutoPoll] = useState<boolean>(true);
  const activeRunId = useRef<number>(0);

  // Custom RPC probe form state
  const [customUrlInput, setCustomUrlInput] = useState<string>(LOCALHOST_RPC_URL);
  const [customProbeError, setCustomProbeError] = useState<string | null>(null);
  const [customProbing, setCustomProbing] = useState<boolean>(false);
  const [customSnapshot, setCustomSnapshot] = useState<EndpointSnapshot | null>(null);
  const [switchingActive, setSwitchingActive] = useState<boolean>(false);

  const pollActiveEndpoint = useCallback(async (isManual = false): Promise<void> => {
    const runId = ++activeRunId.current;
    if (isManual) setRefreshing(true);
    try {
      const next = await runFullEndpointProbe(rpcUrl);
      if (runId === activeRunId.current) {
        setSnapshot(next);
      }
    } finally {
      if (runId === activeRunId.current) {
        setRefreshing(false);
      }
    }
  }, [rpcUrl]);

  useEffect(() => {
    if (!rpcReady) return;
    setSnapshot(null);
    void pollActiveEndpoint(false);
  }, [pollActiveEndpoint, rpcReady]);

  useEffect(() => {
    if (!autoPoll || !rpcReady) return;
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void pollActiveEndpoint(false);
      }
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [autoPoll, pollActiveEndpoint, rpcReady]);

  const handleCustomProbeSubmit = useCallback(
    async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
      ev.preventDefault();
      setCustomProbeError(null);
      let normalized: string;
      try {
        normalized = normalizeRpcUrl(customUrlInput);
      } catch (err) {
        setCustomProbeError(err instanceof Error ? err.message : 'Enter a valid http:// or https:// RPC URL.');
        return;
      }

      setCustomProbing(true);
      try {
        const result = await runFullEndpointProbe(normalized);
        setCustomSnapshot(result);
      } finally {
        setCustomProbing(false);
      }
    },
    [customUrlInput]
  );

  const handleAdoptCustomRpc = useCallback(async (): Promise<void> => {
    if (!customSnapshot) return;
    setSwitchingActive(true);
    setCustomProbeError(null);
    try {
      await setRpcUrl(customSnapshot.rpcUrl);
    } catch (err) {
      setCustomProbeError(err instanceof Error ? err.message : 'Unable to switch active RPC endpoint.');
    } finally {
      setSwitchingActive(false);
    }
  }, [customSnapshot, setRpcUrl]);

  const overallStatus = useMemo(() => summarizeOverallStatus(snapshot), [snapshot]);
  const customStatus = useMemo(
    () => (customSnapshot ? summarizeOverallStatus(customSnapshot) : null),
    [customSnapshot]
  );

  const healthData = snapshot?.health.data ?? null;
  const infoData = snapshot?.info.data ?? null;
  const metricsData = snapshot?.metrics.data ?? null;
  const poolsData = snapshot?.pools.data ?? null;

  const liveHeight = infoData?.height ?? healthData?.height ?? metricsData?.height ?? null;
  const liveUptimeSecs = healthData?.uptime_secs ?? metricsData?.uptime_seconds ?? null;
  const liveChainId = infoData?.chain_id ?? healthData?.chain_id ?? null;
  const liveGenesisHash = infoData?.genesis_hash && infoData.genesis_hash.length > 0 ? infoData.genesis_hash : null;
  const liveNodeRole = infoData?.role ?? null;
  const liveFollowUrl = infoData?.follow_url ?? null;
  const liveMempoolDepth = infoData?.mempool_depth ?? metricsData?.mempool_depth ?? null;
  const liveTotalTxs = infoData?.total_txs ?? metricsData?.total_txs ?? null;
  const livePqTxs = infoData?.pq_verified_txs ?? metricsData?.pq_verified_txs ?? null;
  const liveBlockTimeMs = infoData?.avg_block_time_ms ?? metricsData?.avg_block_time_ms ?? null;

  const pqShareLabel = useMemo(() => {
    if (liveTotalTxs === null || livePqTxs === null) return '—';
    if (liveTotalTxs === 0) return '0.00%';
    return `${((livePqTxs / liveTotalTxs) * 100).toFixed(2)}%`;
  }, [livePqTxs, liveTotalTxs]);

  // Faucet treasury live reserves
  const treasuryZkoRaw =
    metricsData?.faucet_treasury_zko ??
    infoData?.faucet_treasury_zek ??
    snapshot?.faucetAccount?.balances.ZKO ??
    undefined;
  const treasuryZkoBig = safeParseBigInt(treasuryZkoRaw);
  const treasuryZkoDripsLeft =
    treasuryZkoBig !== null ? treasuryZkoBig / FAUCET_DRIP_ZKO_ZEK : null;

  const treasuryUsdcRaw = snapshot?.faucetAccount?.balances.USDC;
  const treasuryUsdcBig = safeParseBigInt(treasuryUsdcRaw);
  const treasuryUsdcDripsLeft =
    treasuryUsdcBig !== null ? treasuryUsdcBig / FAUCET_DRIP_USDC_UNITS : null;

  // Monetary supply issuance math (strict BigInt)
  const totalIssuedRaw = infoData?.total_issued_zek ?? metricsData?.total_issued_zek;
  const maxSupplyRaw = infoData?.max_supply_zek ?? metricsData?.max_supply_zek;
  const issuedZekBig = safeParseBigInt(totalIssuedRaw);
  const maxSupplyZekBig = safeParseBigInt(maxSupplyRaw) ?? MAX_SUPPLY_ZEK;
  const issuedPctText =
    issuedZekBig !== null ? formatBigIntPercent(issuedZekBig, maxSupplyZekBig, 6) : '—';
  const issuedBarPct =
    issuedZekBig !== null ? computeBarPercent(issuedZekBig, maxSupplyZekBig) : 0;

  const liveEpoch = liveHeight !== null ? Math.floor(liveHeight / HALVING_INTERVAL) : null;
  const liveBlockRewardZek = liveHeight !== null ? computeBlockRewardZek(liveHeight) : null;
  const blocksToNextHalving =
    liveHeight !== null ? HALVING_INTERVAL - (liveHeight % HALVING_INTERVAL) : null;

  const isNodeOnline =
    healthData !== null || infoData !== null || metricsData !== null || poolsData !== null;

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-10 sm:px-6">
      {/* Page Header */}
      <section className="flex flex-col gap-5 border-b border-hairline pb-8 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="font-mono text-xs text-brand-primary">
            Observed Availability &amp; Diagnostics
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-ink-primary sm:text-4xl">
            Testnet status
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-secondary">
            {TESTNET_NOTICE}. Browser-measured probes show observed availability,
            last sample time, block height, confirmed demo transactions, and
            source/deployment identity.
          </p>
          <p className="mt-3 max-w-2xl rounded-sm border border-brand-signal/40 bg-brand-signal-subtle px-3.5 py-2 text-xs leading-relaxed text-ink-primary">
            Single-operator block sealer on zekko-testnet-2 (no external validator set or decentralized consensus yet). Anyone can run a read-only verifying follower (<code className="font-mono">ZEKKO_FOLLOW_URL</code>) to independently check every block signature and state commitment.
          </p>
          <p className="mt-2 text-xs text-ink-secondary">
            Source &amp; deployment identity:{' '}
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-brand-primary hover:underline"
            >
              github.com/codebytelabs/Zekko
            </a>{' '}
            ·{' '}
            <Link
              href="/docs/tokenomics"
              prefetch={false}
              className="font-mono text-brand-primary hover:underline"
            >
              Testnet issuance (not a token plan)
            </Link>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setAutoPoll((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-2 font-mono text-xs text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary"
          >
            {autoPoll ? (
              <>
                <Pause className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
                <span>Auto-poll 15s</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Polling Paused</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void pollActiveEndpoint(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-sm border border-brand-primary/50 bg-brand-primary-subtle px-3 py-2 font-mono text-xs font-medium text-brand-primary transition-colors hover:bg-brand-primary/20 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh Probes</span>
          </button>
        </div>
      </section>

      {/* Overall Status Banner + Timestamp */}
      <section className="space-y-3">
        <OverallBanner status={overallStatus} snapshot={snapshot} rpcUrl={rpcUrl} />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
          <p className="min-w-0 break-all font-mono">
            Active Endpoint: <span className="text-ink-secondary">{rpcUrl}</span>
          </p>
          <p className="font-mono tabular-nums">
            Last Checked:{' '}
            <span className="text-ink-secondary">
              {snapshot ? formatTimestampUtc(snapshot.checkedAtUnix) : 'Probing...'}
            </span>
          </p>
        </div>
      </section>

      {/* Core Live Metrics Strip */}
      <section aria-labelledby="core-metrics-heading">
        <h2 id="core-metrics-heading" className="sr-only">
          Live Node Metrics Summary
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0 rounded-sm border border-hairline bg-surface px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-ink-muted">Chain ID</p>
              {liveNodeRole && (
                <span className="rounded-xs border border-hairline bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-ink-secondary">
                  {liveNodeRole}
                </span>
              )}
            </div>
            <p className="mt-1 font-mono text-lg font-medium text-ink-primary">
              {liveChainId ?? '—'}
            </p>
            <p
              className="mt-1 truncate font-mono text-xs text-ink-secondary"
              title={liveGenesisHash ?? undefined}
            >
              {liveGenesisHash
                ? `genesis ${liveGenesisHash.slice(0, 12)}…${liveGenesisHash.slice(-6)}`
                : `zekko-testnet-node ${healthData ? `v${healthData.version}` : '—'}`}
            </p>
          </div>

          <div className="rounded-sm border border-hairline bg-surface px-4 py-3.5">
            <p className="text-xs text-ink-muted">Block Height</p>
            <p className="mt-1 font-mono text-lg font-medium text-ink-primary tabular-nums">
              {liveHeight !== null ? `#${formatInt(liveHeight)}` : '—'}
            </p>
            <p className="mt-1 font-mono text-xs text-ink-secondary tabular-nums">
              Avg block: {liveBlockTimeMs !== null ? `${formatInt(liveBlockTimeMs)} ms` : '—'}
            </p>
          </div>

          <div className="rounded-sm border border-hairline bg-surface px-4 py-3.5">
            <p className="text-xs text-ink-muted">Mempool Pending</p>
            <p className="mt-1 font-mono text-lg font-medium text-ink-primary tabular-nums">
              {liveMempoolDepth !== null ? formatInt(liveMempoolDepth) : '—'}
            </p>
            <p className="mt-1 font-mono text-xs text-ink-secondary tabular-nums">
              Uptime: {liveUptimeSecs !== null ? formatDurationSecs(liveUptimeSecs) : '—'}
            </p>
          </div>

          <div className="rounded-sm border border-hairline bg-surface px-4 py-3.5">
            <p className="text-xs text-ink-muted">Confirmed Demo Transactions</p>
            <p className="mt-1 font-mono text-lg font-medium text-ink-primary tabular-nums">
              {liveTotalTxs !== null ? formatInt(liveTotalTxs) : '—'}
            </p>
            <p className="mt-1 font-mono text-xs text-ink-secondary tabular-nums">
              Sig-verified: {livePqTxs !== null ? formatInt(livePqTxs) : '—'} ({pqShareLabel})
            </p>
          </div>
        </div>

        {/* Component Versions (independently versioned per crate/release tag) */}
        <div className="mt-3 rounded-sm border border-hairline bg-surface px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="font-mono text-xs font-medium text-ink-primary">
              Component Versions
            </h3>
            <p className="text-xs text-ink-muted">
              Components are versioned independently; Git release tags advance per component.
            </p>
          </div>
          <dl className="mt-2.5 grid gap-3 border-t border-hairline pt-2.5 text-xs sm:grid-cols-3">
            <div className="flex flex-col gap-0.5 sm:col-span-3">
              <dt className="text-ink-muted">Genesis hash &amp; node role</dt>
              <dd className="break-all font-mono text-ink-primary">
                {liveGenesisHash ?? '—'}
                {liveNodeRole && (
                  <span className="ml-2 font-sans text-ink-muted">
                    role: {liveNodeRole}
                    {liveFollowUrl ? ` (following ${liveFollowUrl})` : ''}
                  </span>
                )}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-ink-muted">Testnet node (zekko-testnet-node)</dt>
              <dd className="font-mono text-ink-primary">
                {healthData ? `v${healthData.version}` : '—'}
                <span className="ml-2 font-sans text-ink-muted">
                  live /health · Cargo crate
                </span>
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-ink-muted">CLI scanner (zekko-scan)</dt>
              <dd className="font-mono text-ink-primary">
                <a
                  href={SCANNER_RELEASE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand-primary hover:underline"
                >
                  {SCANNER_RELEASE_TAG}
                </a>
                <span className="ml-2 font-sans text-ink-muted">
                  release tag · crate v0.1.2
                </span>
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-ink-muted">TS / WASM SDK (@zekko/pq-sdk)</dt>
              <dd className="font-mono text-ink-primary">
                <a
                  href={PQ_SDK_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand-primary hover:underline"
                >
                  {PQ_SDK_VERSION}
                </a>
                <span className="ml-2 font-sans text-ink-muted">
                  package.json · not yet on npm
                </span>
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Section 1: Live Service Health Matrix */}
      <section aria-labelledby="health-matrix-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-brand-primary" aria-hidden="true" />
            <h2
              id="health-matrix-heading"
              className="font-display text-xl font-semibold text-ink-primary"
            >
              Live Service Health Matrix
            </h2>
          </div>
          <a
            href={`${rpcUrl}/metrics`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-mono text-xs text-ink-secondary transition-colors hover:text-brand-primary"
          >
            <span>Raw Prometheus /metrics</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>

        {snapshot ? (
          <ProbeTable snapshot={snapshot} />
        ) : (
          <div className="rounded-sm border border-hairline bg-surface p-6 font-mono text-xs text-ink-secondary">
            Probing /health, /v1/info, /v1/metrics, /v1/pools, and /ws...
          </div>
        )}

        {/* Custom RPC Endpoint Probe Form */}
        <div className="rounded-sm border border-hairline bg-surface p-5">
          <div className="flex items-start gap-2.5">
            <Terminal className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary" aria-hidden="true" />
            <div className="min-w-0 w-full">
              <h3 className="font-display text-base font-semibold text-ink-primary">
                Test Custom RPC Endpoint
              </h3>
              <p className="mt-1 text-xs text-ink-secondary">
                Run an isolated 5-endpoint diagnostic probe against your own local Docker or self-hosted{' '}
                <span className="font-mono text-ink-primary">zekko-testnet-node</span> without changing the active global RPC.
              </p>

              <form
                onSubmit={(ev) => void handleCustomProbeSubmit(ev)}
                className="mt-4 flex flex-col gap-3 sm:flex-row"
              >
                <div className="flex-1">
                  <label htmlFor="custom-rpc-input" className="sr-only">
                    Custom RPC base URL
                  </label>
                  <input
                    id="custom-rpc-input"
                    type="url"
                    value={customUrlInput}
                    onChange={(ev) => setCustomUrlInput(ev.target.value)}
                    placeholder="http://127.0.0.1:26657"
                    className="w-full rounded-sm border border-hairline bg-void px-3 py-2 font-mono text-xs text-ink-primary placeholder:text-ink-muted focus:border-brand-primary"
                  />
                </div>
                <button
                  type="submit"
                  disabled={customProbing}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-sm bg-brand-primary px-4 py-2 font-mono text-xs font-semibold text-ink-on-brand transition-colors hover:bg-brand-primary-strong disabled:opacity-60"
                >
                  {customProbing ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      <span>Probing...</span>
                    </>
                  ) : (
                    <span>Probe Endpoint</span>
                  )}
                </button>
              </form>

              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                <span>Quick fill:</span>
                <button
                  type="button"
                  onClick={() => setCustomUrlInput(LOCALHOST_RPC_URL)}
                  className="rounded-xs border border-hairline bg-void px-2 py-0.5 font-mono text-xs text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary"
                >
                  127.0.0.1:26657
                </button>
                <button
                  type="button"
                  onClick={() => setCustomUrlInput(rpcUrl)}
                  className="rounded-xs border border-hairline bg-void px-2 py-0.5 font-mono text-xs text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary"
                >
                  Active RPC
                </button>
              </div>

              {customProbeError && (
                <p role="alert" className="mt-3 font-mono text-xs text-semantic-danger">
                  {customProbeError}
                </p>
              )}

              {customSnapshot && customStatus && (
                <div className="mt-4 space-y-3 border-t border-hairline pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={customStatus} />
                      <span className="font-mono text-xs text-ink-primary">
                        {customSnapshot.rpcUrl}
                      </span>
                      <span className="font-mono text-xs text-ink-muted tabular-nums">
                        {customSnapshot.health.data
                          ? `chain=${customSnapshot.health.data.chain_id}${customSnapshot.info.data?.role ? ` · role=${customSnapshot.info.data.role}` : ''}${customSnapshot.info.data?.genesis_hash ? ` · genesis=${customSnapshot.info.data.genesis_hash.slice(0, 12)}…` : ''} · #${formatInt(customSnapshot.health.data.height)} · zekko-testnet-node v${customSnapshot.health.data.version}`
                          : 'No chain metadata returned'}
                      </span>
                    </div>

                    {customStatus !== 'unreachable' && customSnapshot.rpcUrl !== rpcUrl && (
                      <button
                        type="button"
                        onClick={() => void handleAdoptCustomRpc()}
                        disabled={switchingActive}
                        className="inline-flex items-center gap-1.5 rounded-sm border border-brand-primary/50 bg-brand-primary-subtle px-3 py-1 font-mono text-xs text-brand-primary transition-colors hover:bg-brand-primary/20 disabled:opacity-60"
                      >
                        <span>{switchingActive ? 'Switching...' : 'Set as Active RPC'}</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <ProbeTable snapshot={customSnapshot} />
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Faucet Treasury & AMM Pool Monitor */}
      <section aria-labelledby="treasury-pools-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Droplets className="h-4 w-4 text-brand-primary" aria-hidden="true" />
            <h2
              id="treasury-pools-heading"
              className="font-display text-xl font-semibold text-ink-primary"
            >
              Faucet Treasury &amp; AMM Liquidity Reserves
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <Link
              href="/faucet"
              prefetch={false}
              className="inline-flex items-center gap-1 font-mono text-ink-secondary transition-colors hover:text-brand-primary"
            >
              <span>Open Faucet</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link
              href="/swap"
              prefetch={false}
              className="inline-flex items-center gap-1 font-mono text-ink-secondary transition-colors hover:text-brand-primary"
            >
              <span>Open Swap DEX</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-12">
          {/* Faucet Treasury Card */}
          <div className="flex min-w-0 flex-col justify-between rounded-sm border border-hairline bg-surface p-5 lg:col-span-5">
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-ink-primary">
                  Faucet Treasury Runway
                </h3>
                <StatusBadge status={isNodeOnline ? (treasuryZkoBig !== null ? 'operational' : 'degraded') : overallStatus} />
              </div>

              {/* ZKO reserve */}
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs text-ink-secondary">ZKO Reserve</span>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {treasuryZkoDripsLeft !== null
                      ? `~${formatInt(treasuryZkoDripsLeft)} drips left`
                      : '—'}
                  </span>
                </div>
                <p className="font-mono text-xl font-medium text-ink-primary tabular-nums">
                  {treasuryZkoRaw ? formatAssetSafe(treasuryZkoRaw, 'ZKO', 2) : '—'}
                </p>
                <div className="h-2 w-full overflow-hidden rounded-xs bg-raised">
                  <div
                    className="h-full bg-brand-primary transition-colors"
                    style={{
                      width: `${treasuryZkoBig !== null ? computeBarPercent(treasuryZkoBig, GENESIS_FAUCET_ZKO_ZEK) : 0}%`,
                    }}
                  />
                </div>
                <p className="font-mono text-xs text-ink-muted tabular-nums">
                  Genesis cap: 10,000,000,000 ZKO · Drip: 1,000,000 ZKO
                </p>
              </div>

              {/* USDC reserve */}
              <div className="space-y-1.5 border-t border-hairline pt-4">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs text-ink-secondary">USDC Reserve</span>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {treasuryUsdcDripsLeft !== null
                      ? `~${formatInt(treasuryUsdcDripsLeft)} drips left`
                      : isNodeOnline
                        ? 'Awaiting drip tx'
                        : '—'}
                  </span>
                </div>
                <p className="font-mono text-xl font-medium text-ink-primary tabular-nums">
                  {treasuryUsdcRaw ? formatAssetSafe(treasuryUsdcRaw, 'USDC', 2) : '—'}
                </p>
                <div className="h-2 w-full overflow-hidden rounded-xs bg-raised">
                  <div
                    className="h-full bg-brand-signal transition-colors"
                    style={{
                      width: `${treasuryUsdcBig !== null ? computeBarPercent(treasuryUsdcBig, GENESIS_FAUCET_USDC_UNITS) : 0}%`,
                    }}
                  />
                </div>
                <p className="font-mono text-xs text-ink-muted tabular-nums">
                  Genesis cap: 50,000,000 USDC · Drip: 5,000 USDC
                </p>
              </div>
            </div>

            <div className="mt-5 border-t border-hairline pt-3 text-xs text-ink-muted">
              {snapshot?.faucetAddress ? (
                <p className="truncate font-mono">
                  Treasury:{' '}
                  <Link
                    href={`/explorer/address/${encodeURIComponent(snapshot.faucetAddress)}`}
                    prefetch={false}
                    className="text-ink-secondary underline decoration-hairline underline-offset-2 hover:text-brand-primary"
                  >
                    {snapshot.faucetAddress}
                  </Link>
                </p>
              ) : isNodeOnline ? (
                <p>
                  Live USDC balance resolves from <span className="font-mono">/v1/address/:faucet</span> once a faucet transaction appears in recent <span className="font-mono">/v1/txs</span>.
                </p>
              ) : (
                <p>RPC unavailable — treasury balances are not shown until a sample resolves.</p>
              )}
            </div>
          </div>

          {/* AMM Pool Reserves Table */}
          <div className="flex min-w-0 flex-col rounded-sm border border-hairline bg-surface lg:col-span-7">
            <div className="flex items-center justify-between gap-2 border-b border-hairline px-5 py-4">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                <h3 className="font-display text-base font-semibold text-ink-primary">
                  AMM Pool Reserves (GET /v1/pools)
                </h3>
              </div>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {poolsData ? `${poolsData.length} pool${poolsData.length === 1 ? '' : 's'}` : '—'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                <thead className="bg-raised text-ink-secondary">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Pool Pair</th>
                    <th className="px-4 py-2.5 text-right font-medium">Reserve A</th>
                    <th className="px-4 py-2.5 text-right font-medium">Reserve B</th>
                    <th className="px-4 py-2.5 text-right font-medium">Spot (B/A)</th>
                    <th className="px-4 py-2.5 text-right font-medium">Fee</th>
                    <th className="px-4 py-2.5 text-right font-medium">Swaps</th>
                  </tr>
                </thead>
                <tbody>
                  {poolsData && poolsData.length > 0 ? (
                    poolsData.map((pool) => (
                      <tr key={pool.pool_id} className="border-t border-hairline">
                        <td className="px-4 py-3 font-mono font-medium text-ink-primary">
                          <div>{pool.pool_id}</div>
                          <div className="mt-0.5 text-xs font-normal text-ink-muted tabular-nums">
                            Vol: {formatAssetSafe(pool.volume_a, pool.token_a, 2)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-ink-primary tabular-nums">
                          {formatAssetSafe(pool.reserve_a, pool.token_a, 4)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-ink-primary tabular-nums">
                          {formatAssetSafe(pool.reserve_b, pool.token_b, 6)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-ink-secondary tabular-nums">
                          {formatDecimalString(pool.spot_price_b_per_a, 6)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-ink-secondary tabular-nums">
                          {(pool.fee_bps / 100).toFixed(2)}%
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-ink-primary tabular-nums">
                          {formatInt(pool.swap_count)}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr className="border-t border-hairline">
                      <td
                        colSpan={6}
                        className="px-4 py-8 text-center font-mono text-xs text-ink-muted"
                      >
                        {snapshot?.pools.status === 'unreachable'
                          ? 'Unreachable — connect to a live zekko-testnet-node to inspect ZKO-USDC and ZKO-WBTC pool reserves.'
                          : snapshot === null
                            ? 'Probing /v1/pools...'
                            : 'No AMM pools returned by node.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-auto border-t border-hairline bg-void px-5 py-3 text-xs text-ink-muted">
              Constant-product pools (<span className="font-mono">x &times; y = k</span>) executed with checked <span className="font-mono">u128</span> integer arithmetic and zero floating-point rounding.
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: Collapsed Diagnostics — Testnet Issuance (not a token plan) */}
      <section aria-labelledby="issuance-diagnostics-heading">
        <details className="rounded-sm border border-hairline bg-surface">
          <summary
            id="issuance-diagnostics-heading"
            className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-5 py-4 text-sm font-medium text-ink-primary hover:bg-raised/60"
          >
            <span className="inline-flex items-center gap-2 font-display">
              <ShieldCheck className="h-4 w-4 text-brand-primary" aria-hidden="true" />
              <span>Testnet issuance diagnostics (not a token plan)</span>
            </span>
            <span className="rounded-xs border border-brand-signal/40 bg-brand-signal-subtle px-2 py-0.5 font-mono text-xs text-brand-signal">
              Includes idle block issuance
            </span>
          </summary>

          <div className="space-y-6 border-t border-hairline p-5">
            <p className="max-w-3xl text-xs leading-relaxed text-ink-secondary">
              Includes idle block issuance: the reference node emits a heartbeat block every{' '}
              <span className="font-mono text-ink-primary">30 s</span> by default when idle (and uses the{' '}
              <span className="font-mono text-ink-primary">2 s</span> sealer when the mempool is non-empty).
              Raw counter values below are testnet diagnostics only — test assets have no monetary value and
              epoch math is arithmetic, not a calendar schedule. See{' '}
              <Link href="/docs/tokenomics" prefetch={false} className="font-mono text-brand-primary hover:underline">
                /docs/tokenomics
              </Link>
              .
            </p>

            {/* Live Issuance Progress Bar */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <p className="text-xs text-ink-muted">
                    Raw Testnet Counter (total_issued_zek / MAX_SUPPLY_ZEK — includes idle block issuance)
                  </p>
                  <p className="mt-1 font-mono text-lg font-medium text-ink-primary tabular-nums">
                    {issuedZekBig !== null
                      ? formatAssetSafe(issuedZekBig.toString(), 'ZKO', 2)
                      : '—'}{' '}
                    <span className="text-sm text-ink-secondary">
                      / {formatInt(MAX_SUPPLY_ZKO)} ZKO
                    </span>
                  </p>
                </div>
                <p className="font-mono text-sm font-medium text-brand-primary tabular-nums">
                  {issuedPctText}
                </p>
              </div>

              <div
                className="h-2.5 w-full overflow-hidden rounded-xs bg-raised"
                role="progressbar"
                aria-label="Raw testnet ZKO issuance counter percentage"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Number(issuedBarPct.toFixed(4))}
              >
                <div
                  className="h-full bg-brand-primary transition-colors"
                  style={{ width: `${issuedZekBig !== null && issuedZekBig > 0n ? Math.max(0.5, issuedBarPct) : 0}%` }}
                />
              </div>

              <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-sm border border-hairline bg-void px-3.5 py-2.5">
                  <p className="text-xs text-ink-muted">Genesis Block Reward</p>
                  <p className="mt-0.5 font-mono text-sm font-medium text-ink-primary tabular-nums">
                    {formatInt(GENESIS_REWARD_ZKO)} ZKO
                  </p>
                </div>
                <div className="rounded-sm border border-hairline bg-void px-3.5 py-2.5">
                  <p className="text-xs text-ink-muted">Halving Interval</p>
                  <p className="mt-0.5 font-mono text-sm font-medium text-ink-primary tabular-nums">
                    {formatInt(HALVING_INTERVAL)} blocks
                  </p>
                </div>
                <div className="rounded-sm border border-hairline bg-void px-3.5 py-2.5">
                  <p className="text-xs text-ink-muted">Current Epoch / Reward</p>
                  <p className="mt-0.5 font-mono text-sm font-medium text-ink-primary tabular-nums">
                    {liveEpoch !== null && liveBlockRewardZek !== null
                      ? `E${liveEpoch} · ${addGrouping(formatAssetAmount(liveBlockRewardZek, 18, 2))} ZKO`
                      : '—'}
                  </p>
                </div>
                <div className="rounded-sm border border-hairline bg-void px-3.5 py-2.5">
                  <p className="text-xs text-ink-muted">Blocks to Next Halving</p>
                  <p className="mt-0.5 font-mono text-sm font-medium text-ink-primary tabular-nums">
                    {blocksToNextHalving !== null
                      ? `${formatInt(blocksToNextHalving)} (max ${MAX_HALVINGS} halvings)`
                      : `— (max ${MAX_HALVINGS} halvings)`}
                  </p>
                </div>
              </div>
            </div>

            {/* Pure SVG Chart */}
            <MonetaryChartSvg liveHeight={liveHeight} />

            {/* Kani Bounded Model Checking Reference */}
            <div className="rounded-sm border border-hairline bg-void p-4">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-semantic-ok" aria-hidden="true" />
                    <h3 className="font-display text-sm font-semibold text-ink-primary">
                      Bounded Model Checking Harness (Supply-Cap Helper Only)
                    </h3>
                  </div>
                  <p className="max-w-3xl text-xs leading-relaxed text-ink-secondary">
                    <span className="font-mono text-ink-primary">crates/zekko-ledger/kani/supply_cap_kani.rs</span>{' '}
                    checks <span className="font-mono text-brand-primary">supply_cap_never_exceeded</span>{' '}
                    (<span className="font-mono">#[kani::unwind(65)]</span>) on the arithmetic helper only — it is not a protocol or security audit.
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap gap-2">
                  <a
                    href={`${GITHUB_REPO_BASE}/crates/zekko-ledger/kani/supply_cap_kani.rs`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary"
                  >
                    <span>supply_cap_kani.rs</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                  <a
                    href={`${GITHUB_REPO_BASE}/crates/zekko-ledger/src/monetary.rs`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary"
                  >
                    <span>monetary.rs</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                  <a
                    href={`${GITHUB_REPO_BASE}/crates/zekko-types/src/lib.rs`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-sm border border-hairline bg-surface px-3 py-1.5 font-mono text-xs text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary"
                  >
                    <span>zekko-types</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}
