// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Live balance polling, WebSocket event handling, and pending transaction tracking
 * for `@zekko/provider`. Designed to be pure TypeScript with injectable runtime
 * hooks so React `<ZekkoProvider>` and Vitest share the exact same logic.
 */

import type {
  AddressSummary,
  ConfirmedTxRecord,
  PendingTxEntry,
  PendingTxKind,
  TxRecord,
  TxTrackResult,
  TxTrackStatus,
  WsConnectionStatus,
  WsEvent,
} from './types.js';

export const DEFAULT_BALANCE_POLL_MS = 4_000;
export const DEFAULT_TX_POLL_MS = 1_000;
export const DEFAULT_TX_TIMEOUT_MS = 60_000;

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
