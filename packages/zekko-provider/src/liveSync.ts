// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Live balance polling, WebSocket event handling, and pending transaction tracking
 * for `@zekko/provider`. Designed to be pure TypeScript with injectable runtime
 * hooks so React `<ZekkoProvider>` and Vitest share the exact same logic.
 */

import {
  type AddressSummary,
  type ChainInfo,
  type ConfirmedTxRecord,
  type PendingTxEntry,
  type PendingTxKind,
  type RpcEndpointState,
  type TxRecord,
  type TxTrackResult,
  type TxTrackStatus,
  type WsConnectionStatus,
  type WsEvent,
  ZEKKO_CHAIN_ID,
} from './types.js';

export const DEFAULT_BALANCE_POLL_MS = 4_000;
export const DEFAULT_TX_POLL_MS = 1_000;
export const DEFAULT_TX_TIMEOUT_MS = 60_000;
export const DEFAULT_RPC_PROBE_INTERVAL_MS = 5_000;
export const DEFAULT_RPC_PROBE_TIMEOUT_MS = 4_000;
export const DEFAULT_RPC_UNAVAILABLE_THRESHOLD = 2;

/** Format a deduplicated, balance-free confirmation announcement string. */
export function formatConfirmedTxAnnouncement(
  confirmed: Pick<ConfirmedTxRecord, 'blockHeight'> | null
): string {
  if (!confirmed) return '';
  return confirmed.blockHeight !== null
    ? `Testnet transaction confirmed in block #${confirmed.blockHeight}`
    : 'Testnet transaction confirmed';
}

/** Create the initial neutral `checking` endpoint state (used for SSR & endpoint switch). */
export function createInitialRpcEndpointState(rpcUrl: string): RpcEndpointState {
  return {
    rpcUrl,
    status: 'checking',
    info: null,
    latencyMs: null,
    lastCheckedAt: null,
    consecutiveFailures: 0,
    chainIdMismatch: false,
    error: null,
  };
}

/** Format an epoch-ms observation timestamp for `Stale · last checked <time>`. */
export function formatLastCheckedTime(lastCheckedAt: number | null): string {
  if (lastCheckedAt === null || !Number.isFinite(lastCheckedAt)) {
    return '—';
  }
  const date = new Date(lastCheckedAt);
  try {
    return date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return date.toISOString().slice(11, 19);
  }
}

/** Minimal `document` contract for visibility-aware polling. */
export interface VisibilityDocumentLike {
  readonly visibilityState: string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

/** Minimal `window` contract for focus-triggered refreshes. */
export interface FocusWindowLike {
  addEventListener(type: 'focus', listener: () => void): void;
  removeEventListener(type: 'focus', listener: () => void): void;
}

/** Minimal RPC surface required by live tracking controllers. */
export interface LiveSyncRpcLike {
  getAddress(address: string): Promise<AddressSummary>;
  getTx(txId: string): Promise<TxRecord>;
  subscribeLiveEvents(
    onEvent: (event: WsEvent) => void,
    onStatus?: (status: WsConnectionStatus) => void
  ): () => void;
}

/**
 * Compute the next outbound nonce for `address` using server nonce, outbound
 * mempool transactions (matching backend `pending_nonce_count`), and local hint.
 */
export function computeEffectiveNonce(
  summary: Pick<AddressSummary, 'nonce' | 'pending_txs' | 'pending_count'>,
  address: string,
  localHint: number
): number {
  const outboundPending = Array.isArray(summary.pending_txs)
    ? summary.pending_txs.filter((tx) => tx.from === address).length
    : (summary.pending_count ?? 0);
  return Math.max(summary.nonce + outboundPending, localHint);
}

/** Immutable snapshot emitted by `PendingTxTracker`. */
export interface PendingTrackerSnapshot {
  readonly pendingTxs: readonly PendingTxEntry[];
  readonly pendingTxIds: readonly string[];
  readonly statuses: Readonly<Record<string, TxTrackStatus>>;
  readonly lastConfirmed: ConfirmedTxRecord | null;
}

export interface PendingTxTrackerOptions {
  rpcClient: Pick<LiveSyncRpcLike, 'getTx'>;
  pollIntervalMs?: number;
  timeoutMs?: number;
  now?: () => number;
  onConfirmed?: (confirmed: ConfirmedTxRecord) => void;
  onUpdate?: (snapshot: PendingTrackerSnapshot) => void;
}

interface InternalTrackedTx {
  entry: PendingTxEntry;
  timer: ReturnType<typeof setTimeout> | null;
  inFlight: boolean;
  promise: Promise<TxTrackResult>;
  resolve: (result: TxTrackResult) => void;
}

/**
 * Polls `getTx(txId)` every 1 s up to 60 s until `confirmed` or marks `unknown`.
 * Also accepts instant confirmation notifications from WebSocket `tx` events.
 */
export class PendingTxTracker {
  private readonly rpcClient: Pick<LiveSyncRpcLike, 'getTx'>;
  private readonly pollIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly onConfirmed: ((confirmed: ConfirmedTxRecord) => void) | undefined;
  private readonly onUpdate: ((snapshot: PendingTrackerSnapshot) => void) | undefined;

  private readonly pending = new Map<string, InternalTrackedTx>();
  private readonly statuses = new Map<string, TxTrackStatus>();
  private readonly confirmedRecords = new Map<string, ConfirmedTxRecord>();
  private lastConfirmed: ConfirmedTxRecord | null = null;
  private generation = 0;

  constructor(options: PendingTxTrackerOptions) {
    this.rpcClient = options.rpcClient;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_TX_POLL_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TX_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
    this.onConfirmed = options.onConfirmed;
    this.onUpdate = options.onUpdate;
  }

  getSnapshot(): PendingTrackerSnapshot {
    const pendingTxs = Array.from(this.pending.values(), (item) => item.entry);
    const pendingTxIds = pendingTxs.map((item) => item.txId);
    const statusRecord: Record<string, TxTrackStatus> = {};
    for (const [id, st] of this.statuses.entries()) {
      statusRecord[id] = st;
    }
    return {
      pendingTxs,
      pendingTxIds,
      statuses: statusRecord,
      lastConfirmed: this.lastConfirmed,
    };
  }

  getPendingTxs(): readonly PendingTxEntry[] {
    return Array.from(this.pending.values(), (item) => item.entry);
  }

  getPendingTxIds(): readonly string[] {
    return Array.from(this.pending.keys());
  }

  getLastConfirmed(): ConfirmedTxRecord | null {
    return this.lastConfirmed;
  }

  getStatus(txId: string): TxTrackStatus | undefined {
    return this.statuses.get(txId.trim());
  }

  /**
   * Track a submitted transaction until confirmed on-chain or timeout (`unknown`).
   * Calling repeatedly with the same `txId` returns the existing tracking promise.
   */
  trackTx(txId: string, kind: PendingTxKind = 'other'): Promise<TxTrackResult> {
    const cleanId = txId.trim();
    if (!cleanId) {
      return Promise.resolve({
        txId: '',
        status: 'unknown',
        blockHeight: null,
      });
    }

    const existing = this.pending.get(cleanId);
    if (existing) {
      return existing.promise;
    }

    const alreadyConfirmed = this.confirmedRecords.get(cleanId);
    if (alreadyConfirmed) {
      return Promise.resolve({
        txId: cleanId,
        status: 'confirmed',
        blockHeight: alreadyConfirmed.blockHeight,
        ...(alreadyConfirmed.tx !== undefined ? { tx: alreadyConfirmed.tx } : {}),
      });
    }

    const gen = this.generation;
    let resolveFn: (result: TxTrackResult) => void = () => undefined;
    const promise = new Promise<TxTrackResult>((resolve) => {
      resolveFn = resolve;
    });

    const record: InternalTrackedTx = {
      entry: {
        txId: cleanId,
        kind,
        since: this.now(),
      },
      timer: null,
      inFlight: false,
      promise,
      resolve: resolveFn,
    };

    this.pending.set(cleanId, record);
    this.statuses.set(cleanId, 'pending');
    this.emitUpdate();
    this.schedulePoll(cleanId, gen, this.pollIntervalMs);

    return promise;
  }

  /**
   * Immediately check all currently pending transactions (e.g., after a `block` WS event).
   */
  checkPendingNow(): void {
    const gen = this.generation;
    for (const txId of Array.from(this.pending.keys())) {
      void this.pollOnce(txId, gen);
    }
  }

  /**
   * Feed a WebSocket `tx` event so pending transactions resolve immediately upon confirmation.
   */
  notifyWsTxEvent(tx: TxRecord): void {
    if (tx.status === 'confirmed' && this.pending.has(tx.tx_id)) {
      this.finalizeConfirmed(tx.tx_id, tx);
    }
  }

  /**
   * Cancel all pending timers, clear tracked state, and resolve in-flight waiters as `unknown`.
   */
  reset(): void {
    this.generation += 1;
    for (const record of this.pending.values()) {
      if (record.timer !== null) {
        clearTimeout(record.timer);
        record.timer = null;
      }
      record.resolve({
        txId: record.entry.txId,
        status: 'unknown',
        blockHeight: null,
      });
    }
    this.pending.clear();
    this.statuses.clear();
    this.confirmedRecords.clear();
    this.lastConfirmed = null;
    this.emitUpdate();
  }

  /** Stop all timers without clearing `lastConfirmed` (for unmount cleanup). */
  dispose(): void {
    this.generation += 1;
    for (const record of this.pending.values()) {
      if (record.timer !== null) {
        clearTimeout(record.timer);
        record.timer = null;
      }
    }
    this.pending.clear();
  }

  private schedulePoll(txId: string, gen: number, delayMs: number): void {
    const record = this.pending.get(txId);
    if (!record || gen !== this.generation) return;
    if (record.timer !== null) {
      clearTimeout(record.timer);
    }
    record.timer = setTimeout(() => {
      record.timer = null;
      void this.pollOnce(txId, gen);
    }, delayMs);
  }

  private async pollOnce(txId: string, gen: number): Promise<void> {
    if (gen !== this.generation) return;
    const record = this.pending.get(txId);
    if (!record || record.inFlight) return;

    const elapsed = this.now() - record.entry.since;
    if (elapsed >= this.timeoutMs) {
      this.finalizeUnknown(txId);
      return;
    }

    record.inFlight = true;
    try {
      const tx = await this.rpcClient.getTx(txId);
      if (gen !== this.generation || !this.pending.has(txId)) return;
      if (tx.status === 'confirmed') {
        this.finalizeConfirmed(txId, tx);
        return;
      }
    } catch {
      // Transient 404/network error: keep polling until timeout
    } finally {
      const current = this.pending.get(txId);
      if (current) {
        current.inFlight = false;
      }
    }

    if (gen !== this.generation || !this.pending.has(txId)) return;
    const afterElapsed = this.now() - record.entry.since;
    if (afterElapsed >= this.timeoutMs) {
      this.finalizeUnknown(txId);
      return;
    }
    const nextDelay = Math.min(this.pollIntervalMs, Math.max(0, this.timeoutMs - afterElapsed));
    this.schedulePoll(txId, gen, nextDelay);
  }

  private finalizeConfirmed(txId: string, tx: TxRecord): void {
    const record = this.pending.get(txId);
    if (!record) return;
    if (this.confirmedRecords.has(txId)) {
      if (record.timer !== null) {
        clearTimeout(record.timer);
        record.timer = null;
      }
      this.pending.delete(txId);
      const existing = this.confirmedRecords.get(txId);
      if (existing) {
        record.resolve({
          txId,
          status: 'confirmed',
          blockHeight: existing.blockHeight,
          ...(existing.tx !== undefined ? { tx: existing.tx } : {}),
        });
      }
      return;
    }
    if (record.timer !== null) {
      clearTimeout(record.timer);
      record.timer = null;
    }
    this.pending.delete(txId);
    this.statuses.set(txId, 'confirmed');

    const confirmed: ConfirmedTxRecord = {
      txId,
      kind: record.entry.kind,
      blockHeight: tx.block_height,
      confirmedAt: this.now(),
      tx,
    };
    this.confirmedRecords.set(txId, confirmed);
    this.lastConfirmed = confirmed;
    this.onConfirmed?.(confirmed);
    this.emitUpdate();
    record.resolve({
      txId,
      status: 'confirmed',
      blockHeight: tx.block_height,
      tx,
    });
  }

  private finalizeUnknown(txId: string): void {
    const record = this.pending.get(txId);
    if (!record) return;
    if (record.timer !== null) {
      clearTimeout(record.timer);
      record.timer = null;
    }
    this.pending.delete(txId);
    this.statuses.set(txId, 'unknown');
    this.emitUpdate();
    record.resolve({
      txId,
      status: 'unknown',
      blockHeight: null,
    });
  }

  private emitUpdate(): void {
    this.onUpdate?.(this.getSnapshot());
  }
}

export interface LiveBalanceControllerOptions {
  rpcClient: LiveSyncRpcLike;
  tracker: PendingTxTracker;
  onRefresh: (address: string) => void | Promise<unknown>;
  pollIntervalMs?: number;
  documentLike?: VisibilityDocumentLike | null;
  windowLike?: FocusWindowLike | null;
}

/**
 * Coordinates visibility-aware 4 s balance polling, `visibilitychange`/`focus`
 * refresh hooks, and WebSocket `tx`/`block` event refreshes for the active account.
 */
export class LiveBalanceController {
  private readonly rpcClient: LiveSyncRpcLike;
  private readonly tracker: PendingTxTracker;
  private readonly onRefresh: (address: string) => void | Promise<unknown>;
  private readonly pollIntervalMs: number;
  private readonly doc: VisibilityDocumentLike | null;
  private readonly win: FocusWindowLike | null;

  private activeAddress: string | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeWs: (() => void) | null = null;
  private listenersAttached = false;

  private readonly handleVisibilityChange = (): void => {
    if (!this.activeAddress) return;
    if (this.isVisible()) {
      void this.onRefresh(this.activeAddress);
      this.startPollingTimer();
    } else {
      this.stopPollingTimer();
    }
  };

  private readonly handleFocus = (): void => {
    if (!this.activeAddress) return;
    if (this.isVisible()) {
      void this.onRefresh(this.activeAddress);
    }
  };

  constructor(options: LiveBalanceControllerOptions) {
    this.rpcClient = options.rpcClient;
    this.tracker = options.tracker;
    this.onRefresh = options.onRefresh;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_BALANCE_POLL_MS;
    this.doc =
      options.documentLike !== undefined
        ? options.documentLike
        : typeof globalThis.document !== 'undefined'
          ? (globalThis.document as unknown as VisibilityDocumentLike)
          : null;
    this.win =
      options.windowLike !== undefined
        ? options.windowLike
        : typeof globalThis.window !== 'undefined'
          ? (globalThis.window as unknown as FocusWindowLike)
          : null;
  }

  /**
   * Activate live syncing for `address` (or stop cleanly when `address` is `null`).
   * Always tears down any prior WS subscription & timer before re-subscribing.
   */
  start(address: string | null): void {
    this.stop();
    if (!address) {
      return;
    }
    this.activeAddress = address;
    this.attachDomListeners();

    if (this.isVisible()) {
      this.startPollingTimer();
    }

    this.unsubscribeWs = this.rpcClient.subscribeLiveEvents((event: WsEvent) => {
      const currentAddr = this.activeAddress;
      if (!currentAddr) return;

      if (event.type === 'tx') {
        this.tracker.notifyWsTxEvent(event.data);
        if (event.data.from === currentAddr || event.data.to === currentAddr) {
          void this.onRefresh(currentAddr);
        }
      } else if (event.type === 'block') {
        const hasPending = this.tracker.getPendingTxIds().length > 0;
        if (hasPending) {
          this.tracker.checkPendingNow();
        }
        if (hasPending || event.data.tx_count > 0) {
          void this.onRefresh(currentAddr);
        }
      }
    });
  }

  /**
   * Stop polling, detach listeners, and unsubscribe from WebSocket events.
   */
  stop(): void {
    this.activeAddress = null;
    this.stopPollingTimer();
    this.detachDomListeners();
    if (this.unsubscribeWs) {
      this.unsubscribeWs();
      this.unsubscribeWs = null;
    }
  }

  /**
   * Handle an RPC URL switch: stop current subscriptions, reset pending tracker,
   * and re-subscribe on the new RPC endpoint if an account is active.
   */
  handleRpcSwitch(nextAddress: string | null): void {
    this.stop();
    this.tracker.reset();
    if (nextAddress) {
      this.start(nextAddress);
      void this.onRefresh(nextAddress);
    }
  }

  isPolling(): boolean {
    return this.pollTimer !== null;
  }

  private isVisible(): boolean {
    if (!this.doc) return true;
    return this.doc.visibilityState === 'visible';
  }

  private startPollingTimer(): void {
    if (this.pollTimer !== null) return;
    this.pollTimer = setInterval(() => {
      if (!this.activeAddress || !this.isVisible()) return;
      void this.onRefresh(this.activeAddress);
    }, this.pollIntervalMs);
  }

  private stopPollingTimer(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private attachDomListeners(): void {
    if (this.listenersAttached) return;
    this.doc?.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.win?.addEventListener('focus', this.handleFocus);
    this.listenersAttached = true;
  }

  private detachDomListeners(): void {
    if (!this.listenersAttached) return;
    this.doc?.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.win?.removeEventListener('focus', this.handleFocus);
    this.listenersAttached = false;
  }
}

export interface RpcHealthMonitorOptions {
  /** Probe `/v1/info` for the given normalized RPC URL using the provided abort signal. */
  probeInfo: (rpcUrl: string, signal: AbortSignal) => Promise<ChainInfo>;
  /** Expected `chain_id` returned by `/v1/info` (defaults to `zekko-testnet-1`). */
  expectedChainId?: string;
  /** Retry interval after each probe finishes (defaults to `5_000 ms`). */
  intervalMs?: number;
  /** Per-attempt deadline before aborting (defaults to `4_000 ms`). */
  timeoutMs?: number;
  /** Consecutive failures required to transition to `unavailable` (defaults to `2`). */
  unavailableThreshold?: number;
  /** Injectable clock for observation timestamps & latency measurement. */
  now?: () => number;
  /** Callback invoked on every state transition. */
  onStateChange?: (state: RpcEndpointState) => void;
}

function isValidChainInfoPayload(value: unknown): value is ChainInfo {
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as Partial<ChainInfo>;
  return (
    typeof candidate.chain_id === 'string' &&
    candidate.chain_id.length > 0 &&
    typeof candidate.height === 'number' &&
    Number.isFinite(candidate.height)
  );
}

/**
 * Single active-endpoint health probe controller for `/v1/info`.
 *
 * Guarantees:
 * - Zero overlapping probes for the same endpoint.
 * - Stale/aborted responses from replaced endpoints are ignored via epoch & seq guards.
 * - Chain ID mismatch is exposed explicitly without misreporting `'live'`.
 * - Honest state machine:
 *   * Initial / after switch: `'checking'` with `info: null`.
 *   * Valid response: `'live'` with observation timestamp.
 *   * First failure after success: `'stale'` retaining last good figures.
 *   * Two consecutive failures: `'unavailable'` (retains last-known sample if present).
 *   * First failure without any sample: stays `'checking'` until threshold.
 */
export class RpcHealthMonitor {
  private readonly probeInfo: (rpcUrl: string, signal: AbortSignal) => Promise<ChainInfo>;
  private readonly expectedChainId: string;
  private readonly intervalMs: number;
  private readonly timeoutMs: number;
  private readonly unavailableThreshold: number;
  private readonly now: () => number;
  private readonly onStateChange: ((state: RpcEndpointState) => void) | undefined;

  private state: RpcEndpointState;
  private epoch = 0;
  private seq = 0;
  private stopped = true;
  private inFlight = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private epochAbort: AbortController | null = null;

  constructor(initialRpcUrl: string, options: RpcHealthMonitorOptions) {
    this.probeInfo = options.probeInfo;
    this.expectedChainId = options.expectedChainId ?? ZEKKO_CHAIN_ID;
    this.intervalMs = options.intervalMs ?? DEFAULT_RPC_PROBE_INTERVAL_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_RPC_PROBE_TIMEOUT_MS;
    this.unavailableThreshold =
      options.unavailableThreshold ?? DEFAULT_RPC_UNAVAILABLE_THRESHOLD;
    this.now = options.now ?? (() => Date.now());
    this.onStateChange = options.onStateChange;
    this.state = createInitialRpcEndpointState(initialRpcUrl);
  }

  /** Current immutable health snapshot. */
  getState(): RpcEndpointState {
    return this.state;
  }

  /** Whether a probe is currently in flight for the active endpoint. */
  isProbing(): boolean {
    return this.inFlight;
  }

  /** Start monitoring `rpcUrl` immediately (resets state if endpoint changed). */
  start(rpcUrl?: string): void {
    const target = rpcUrl ?? this.state.rpcUrl;
    if (!this.stopped && target === this.state.rpcUrl) {
      if (!this.inFlight && this.retryTimer === null) {
        void this.runProbe();
      }
      return;
    }
    this.resetForEndpoint(target);
    this.stopped = false;
    void this.runProbe();
  }

  /** Switch to `nextRpcUrl`: aborts prior probe, resets state cleanly, and probes immediately. */
  switchEndpoint(nextRpcUrl: string): void {
    this.resetForEndpoint(nextRpcUrl);
    this.stopped = false;
    void this.runProbe();
  }

  /**
   * Request an immediate probe retry for the active endpoint.
   * No-ops if stopped or if a probe is already in flight for the active endpoint.
   */
  retry(): void {
    if (this.stopped || this.inFlight) return;
    this.clearRetryTimer();
    void this.runProbe();
  }

  /** Stop all timers and abort any in-flight probe without losing the last snapshot. */
  stop(): void {
    this.stopped = true;
    this.epoch += 1;
    this.clearRetryTimer();
    if (this.epochAbort) {
      this.epochAbort.abort();
      this.epochAbort = null;
    }
    this.inFlight = false;
  }

  private resetForEndpoint(nextRpcUrl: string): void {
    this.epoch += 1;
    this.clearRetryTimer();
    if (this.epochAbort) {
      this.epochAbort.abort();
      this.epochAbort = null;
    }
    this.inFlight = false;
    this.setState(createInitialRpcEndpointState(nextRpcUrl));
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private scheduleNextProbe(expectedEpoch: number): void {
    if (this.stopped || expectedEpoch !== this.epoch) return;
    this.clearRetryTimer();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.stopped || expectedEpoch !== this.epoch) return;
      void this.runProbe();
    }, this.intervalMs);
  }

  private setState(next: RpcEndpointState): void {
    this.state = next;
    this.onStateChange?.(next);
  }

  private async runProbe(): Promise<void> {
    if (this.stopped || this.inFlight) return;
    const myEpoch = this.epoch;
    const mySeq = ++this.seq;
    const myUrl = this.state.rpcUrl;

    const epochController = new AbortController();
    this.epochAbort = epochController;

    const attemptController = new AbortController();
    let timedOut = false;
    const onEpochAbort = (): void => {
      attemptController.abort();
    };
    epochController.signal.addEventListener('abort', onEpochAbort, { once: true });

    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, this.timeoutMs);

    this.inFlight = true;
    const startedAt = this.now();

    try {
      const info = await this.probeInfo(myUrl, attemptController.signal);
      if (
        this.stopped ||
        myEpoch !== this.epoch ||
        mySeq !== this.seq ||
        epochController.signal.aborted
      ) {
        return;
      }

      if (!isValidChainInfoPayload(info)) {
        this.recordFailure(myUrl, 'Invalid /v1/info payload from RPC endpoint');
        return;
      }

      if (info.chain_id !== this.expectedChainId) {
        this.setState({
          rpcUrl: myUrl,
          status: 'unavailable',
          info: this.state.info,
          latencyMs: null,
          lastCheckedAt: this.state.lastCheckedAt,
          consecutiveFailures: this.state.consecutiveFailures + 1,
          chainIdMismatch: true,
          error: `Chain ID mismatch: expected ${this.expectedChainId}, got ${info.chain_id}`,
        });
        return;
      }

      const checkedAt = this.now();
      const latencyMs = Math.max(0, Math.round(checkedAt - startedAt));
      this.setState({
        rpcUrl: myUrl,
        status: 'live',
        info,
        latencyMs,
        lastCheckedAt: checkedAt,
        consecutiveFailures: 0,
        chainIdMismatch: false,
        error: null,
      });
    } catch (err) {
      if (
        this.stopped ||
        myEpoch !== this.epoch ||
        mySeq !== this.seq ||
        epochController.signal.aborted
      ) {
        return;
      }
      const message = timedOut
        ? `RPC probe timed out after ${this.timeoutMs} ms`
        : err instanceof Error
          ? err.message
          : 'RPC probe failed';
      this.recordFailure(myUrl, message);
    } finally {
      clearTimeout(deadlineTimer);
      epochController.signal.removeEventListener('abort', onEpochAbort);
      if (myEpoch === this.epoch && mySeq === this.seq) {
        this.inFlight = false;
        if (this.epochAbort === epochController) {
          this.epochAbort = null;
        }
        this.scheduleNextProbe(myEpoch);
      }
    }
  }

  private recordFailure(myUrl: string, errorMessage: string): void {
    const prev = this.state;
    const nextFailures = prev.consecutiveFailures + 1;
    if (nextFailures >= this.unavailableThreshold) {
      this.setState({
        rpcUrl: myUrl,
        status: 'unavailable',
        info: prev.info,
        latencyMs: prev.latencyMs,
        lastCheckedAt: prev.lastCheckedAt,
        consecutiveFailures: nextFailures,
        chainIdMismatch: false,
        error: errorMessage,
      });
      return;
    }

    if (prev.info !== null) {
      this.setState({
        rpcUrl: myUrl,
        status: 'stale',
        info: prev.info,
        latencyMs: prev.latencyMs,
        lastCheckedAt: prev.lastCheckedAt,
        consecutiveFailures: nextFailures,
        chainIdMismatch: false,
        error: errorMessage,
      });
      return;
    }

    // First failure without any prior sample stays 'checking' until threshold.
    this.setState({
      rpcUrl: myUrl,
      status: 'checking',
      info: null,
      latencyMs: null,
      lastCheckedAt: null,
      consecutiveFailures: nextFailures,
      chainIdMismatch: false,
      error: errorMessage,
    });
  }
}

export interface SigningSessionSnapshot {
  readonly gen: number;
  readonly rpcUrl: string;
  readonly address: string | null;
}

export class SigningSessionChangedError extends Error {
  constructor(
    message = 'RPC endpoint or wallet session changed while preparing transaction; submission cancelled. Review and retry on the active endpoint.'
  ) {
    super(message);
    this.name = 'SigningSessionChangedError';
  }
}

export function assertSigningSessionUnchanged(
  expected: SigningSessionSnapshot,
  current: SigningSessionSnapshot
): void {
  if (
    current.gen !== expected.gen ||
    current.rpcUrl !== expected.rpcUrl ||
    current.address !== expected.address
  ) {
    throw new SigningSessionChangedError();
  }
}

export interface GuardedSubmissionOptions<TEnvelope, TResult> {
  readonly getSession: () => SigningSessionSnapshot;
  readonly resolveNonce: (rpcUrl: string) => Promise<number>;
  readonly sign: (nonce: number) => Promise<TEnvelope>;
  readonly submit: (rpcUrl: string, envelope: TEnvelope) => Promise<TResult>;
}

/**
 * Guards an async prepare -> sign -> submit transaction flow against mid-flight
 * RPC endpoint switches, account switches, disconnects, or vault resets.
 *
 * Checks session invariants both before signing and immediately before submitting
 * so an in-flight signing prompt can never route a transaction to a newly
 * selected RPC endpoint or stale wallet session.
 */
export async function runGuardedSubmission<TEnvelope, TResult>(
  options: GuardedSubmissionOptions<TEnvelope, TResult>
): Promise<{
  readonly result: TResult;
  readonly nonce: number;
  readonly session: SigningSessionSnapshot;
}> {
  const origin = options.getSession();
  const activeNonce = await options.resolveNonce(origin.rpcUrl);
  assertSigningSessionUnchanged(origin, options.getSession());
  const envelope = await options.sign(activeNonce);
  assertSigningSessionUnchanged(origin, options.getSession());
  const result = await options.submit(origin.rpcUrl, envelope);
  return { result, nonce: activeNonce, session: origin };
}
