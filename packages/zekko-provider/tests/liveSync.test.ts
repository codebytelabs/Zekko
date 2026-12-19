// SPDX-License-Identifier: MIT OR Apache-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearFaucetCooldown,
  computeEffectiveNonce,
  createMemoryStorage,
  DEFAULT_BALANCE_POLL_MS,
  DEFAULT_TX_POLL_MS,
  DEFAULT_TX_TIMEOUT_MS,
  getCooldownRemainingSecs,
  getFaucetCooldownKey,
  LiveBalanceController,
  PendingTxTracker,
  readFaucetCooldown,
  writeFaucetCooldown,
  ZekkoRpcClient,
  ZekkoRpcError,
  type AddressSummary,
  type BlockSummary,
  type FocusWindowLike,
  type TxRecord,
  type VisibilityDocumentLike,
  type WebSocketLike,
  type WsEvent,
} from '../src/index.js';

const ADDR_A = 'zk1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ADDR_B = 'zk1bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const FAUCET_ADDR = 'zk1faucet0000000000000000000000000000000000000000000000000000';

function makeTx(overrides: Partial<TxRecord> = {}): TxRecord {
  return {
    tx_id: 'ab'.repeat(32),
    tx_type: 'faucet',
    status: 'pending',
    block_height: null,
    timestamp_unix: 1_700_000_000,
    from: FAUCET_ADDR,
    to: ADDR_A,
    asset: 'tZKO',
    amount: '100000000000000000000',
    fee_zek: '1000000000000000',
    nonce: 0,
    scheme: 'hybrid-ed25519-mldsa65',
    pq_verified: true,
    classical_pk_bytes: 32,
    pq_pk_bytes: 1952,
    classical_sig_bytes: 64,
    pq_sig_bytes: 3309,
    envelope: {
      version: 1,
      scheme: 'hybrid-ed25519-mldsa65',
      domain: 'zekko-testnet-1:faucet:v1',
      payload: [1],
      classical_pk: [1],
      pq_pk: [2],
      classical_sig: [3],
      pq_sig: [4],
    },
    swap_details: null,
    ...overrides,
  };
}

function makeBlock(overrides: Partial<BlockSummary> = {}): BlockSummary {
  return {
    height: 10,
    hash: '11'.repeat(32),
    prev_hash: '00'.repeat(32),
    state_root: '22'.repeat(32),
    timestamp_unix: 1_700_000_002,
    tx_count: 1,
    pq_tx_count: 1,
    block_reward_zek: '100',
    ...overrides,
  };
}

function makeAddressSummary(overrides: Partial<AddressSummary> = {}): AddressSummary {
  return {
    address: ADDR_A,
    nonce: 0,
    balances: {
      tZKO: '100000000000000000000',
      tUSDC: '500000000',
      tWBTC: '0',
    },
    tx_count: 0,
    txs: [],
    pending_txs: [],
    pending_count: 0,
    ...overrides,
  };
}

function createFakeDom(): {
  doc: VisibilityDocumentLike & { setVisibility: (state: string) => void };
  win: FocusWindowLike & { emitFocus: () => void };
} {
  let state = 'visible';
  const visListeners = new Set<() => void>();
  const focusListeners = new Set<() => void>();

  const doc = {
    get visibilityState() {
      return state;
    },
    addEventListener(type: 'visibilitychange', listener: () => void) {
      if (type === 'visibilitychange') visListeners.add(listener);
    },
    removeEventListener(type: 'visibilitychange', listener: () => void) {
      if (type === 'visibilitychange') visListeners.delete(listener);
    },
    setVisibility(next: string) {
      state = next;
      for (const fn of Array.from(visListeners)) fn();
    },
  };

  const win = {
    addEventListener(type: 'focus', listener: () => void) {
      if (type === 'focus') focusListeners.add(listener);
    },
    removeEventListener(type: 'focus', listener: () => void) {
      if (type === 'focus') focusListeners.delete(listener);
    },
    emitFocus() {
      for (const fn of Array.from(focusListeners)) fn();
    },
  };

  return { doc, win };
}

function createFakeWsHub() {
  let activeHandler: ((event: WsEvent) => void) | null = null;
  let subscribeCount = 0;
  let unsubscribeCount = 0;

  return {
    subscribeLiveEvents(onEvent: (event: WsEvent) => void): () => void {
      subscribeCount += 1;
      activeHandler = onEvent;
      return () => {
        unsubscribeCount += 1;
        if (activeHandler === onEvent) {
          activeHandler = null;
        }
      };
    },
    emit(event: WsEvent): void {
      activeHandler?.(event);
    },
    get subscribeCount() {
      return subscribeCount;
    },
    get unsubscribeCount() {
      return unsubscribeCount;
    },
    get isSubscribed() {
      return activeHandler !== null;
    },
  };
}

describe('FE-U-01..FE-U-07 Live Sync, Pending Tracker, 429 & Cooldown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('FE-U-01: polls every 4s while visible, pauses when hidden, refreshes on visibilitychange and focus', () => {
    const { doc, win } = createFakeDom();
    const ws = createFakeWsHub();
    const onRefresh = vi.fn();
    const tracker = new PendingTxTracker({
      rpcClient: { getTx: vi.fn(async () => makeTx()) },
    });

    const controller = new LiveBalanceController({
      rpcClient: {
        getAddress: vi.fn(async () => makeAddressSummary()),
        getTx: vi.fn(async () => makeTx()),
        subscribeLiveEvents: (onEv) => ws.subscribeLiveEvents(onEv),
      },
      tracker,
      onRefresh,
      documentLike: doc,
      windowLike: win,
    });

    controller.start(ADDR_A);
    expect(controller.isPolling()).toBe(true);
    expect(onRefresh).not.toHaveBeenCalled();

    // Polls every 4 s when visible
    vi.advanceTimersByTime(DEFAULT_BALANCE_POLL_MS);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenLastCalledWith(ADDR_A);

    vi.advanceTimersByTime(DEFAULT_BALANCE_POLL_MS);
    expect(onRefresh).toHaveBeenCalledTimes(2);

    // Stops polling when tab becomes hidden
    doc.setVisibility('hidden');
    expect(controller.isPolling()).toBe(false);
    vi.advanceTimersByTime(DEFAULT_BALANCE_POLL_MS * 3);
    expect(onRefresh).toHaveBeenCalledTimes(2);

    // Focus while hidden does not fire unnecessary request
    win.emitFocus();
    expect(onRefresh).toHaveBeenCalledTimes(2);

    // Returning to visible triggers immediate refresh and resumes 4 s polling
    doc.setVisibility('visible');
    expect(controller.isPolling()).toBe(true);
    expect(onRefresh).toHaveBeenCalledTimes(3);

    // Window focus while visible triggers immediate refresh
    win.emitFocus();
    expect(onRefresh).toHaveBeenCalledTimes(4);

    // Next 4 s tick still fires
    vi.advanceTimersByTime(DEFAULT_BALANCE_POLL_MS);
    expect(onRefresh).toHaveBeenCalledTimes(5);

    controller.stop();
    expect(controller.isPolling()).toBe(false);
    expect(ws.isSubscribed).toBe(false);
  });

  it('FE-U-02: subscribes to WS and refreshes immediately on tx/block events touching account', () => {
    const { doc, win } = createFakeDom();
    const ws = createFakeWsHub();
    const onRefresh = vi.fn();
    const tracker = new PendingTxTracker({
      rpcClient: { getTx: vi.fn(async () => makeTx()) },
    });

    const controller = new LiveBalanceController({
      rpcClient: {
        getAddress: vi.fn(async () => makeAddressSummary()),
        getTx: vi.fn(async () => makeTx()),
        subscribeLiveEvents: (onEv) => ws.subscribeLiveEvents(onEv),
      },
      tracker,
      onRefresh,
      documentLike: doc,
      windowLike: win,
    });

    controller.start(ADDR_A);
    expect(ws.subscribeCount).toBe(1);

    // Unrelated tx event does NOT trigger refresh
    ws.emit({ type: 'tx', data: makeTx({ from: FAUCET_ADDR, to: ADDR_B }) });
    expect(onRefresh).not.toHaveBeenCalled();

    // Inbound tx touching account triggers immediate refresh
    ws.emit({ type: 'tx', data: makeTx({ from: FAUCET_ADDR, to: ADDR_A }) });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    // Outbound tx touching account triggers immediate refresh
    ws.emit({ type: 'tx', data: makeTx({ from: ADDR_A, to: ADDR_B }) });
    expect(onRefresh).toHaveBeenCalledTimes(2);

    // Empty heartbeat block with no pending tx does NOT spam refresh
    ws.emit({ type: 'block', data: makeBlock({ tx_count: 0 }) });
    expect(onRefresh).toHaveBeenCalledTimes(2);

    // Non-empty block triggers immediate refresh
    ws.emit({ type: 'block', data: makeBlock({ tx_count: 1 }) });
    expect(onRefresh).toHaveBeenCalledTimes(3);

    controller.stop();
  });

  it('FE-U-03: trackTx transitions pending -> confirmed and times out to unknown after 60s', async () => {
    const txId = 'cc'.repeat(32);
    let pollCount = 0;
    const onConfirmed = vi.fn();

    const tracker = new PendingTxTracker({
      rpcClient: {
        getTx: vi.fn(async () => {
          pollCount += 1;
          if (pollCount < 3) {
            return makeTx({ tx_id: txId, status: 'pending', block_height: null });
          }
          return makeTx({ tx_id: txId, status: 'confirmed', block_height: 44 });
        }),
      },
      onConfirmed,
    });

    const p1 = tracker.trackTx(txId, 'faucet');
    // Idempotent duplicate call returns same tracking promise
    const p2 = tracker.trackTx(txId, 'faucet');
    expect(p2).toBe(p1);
    expect(tracker.getPendingTxIds()).toEqual([txId]);
    expect(tracker.getStatus(txId)).toBe('pending');

    await vi.advanceTimersByTimeAsync(DEFAULT_TX_POLL_MS);
    expect(tracker.getPendingTxIds()).toEqual([txId]);

    await vi.advanceTimersByTimeAsync(DEFAULT_TX_POLL_MS);
    expect(tracker.getPendingTxIds()).toEqual([txId]);

    await vi.advanceTimersByTimeAsync(DEFAULT_TX_POLL_MS);
    const result = await p1;
    expect(result.status).toBe('confirmed');
    expect(result.blockHeight).toBe(44);
    expect(tracker.getPendingTxIds()).toEqual([]);
    expect(tracker.getStatus(txId)).toBe('confirmed');
    expect(tracker.getLastConfirmed()?.blockHeight).toBe(44);
    expect(onConfirmed).toHaveBeenCalledTimes(1);

    // Timeout case: stays pending for 60 s -> resolves unknown
    const stuckTxId = 'dd'.repeat(32);
    const stuckTracker = new PendingTxTracker({
      rpcClient: {
        getTx: vi.fn(async () => makeTx({ tx_id: stuckTxId, status: 'pending' })),
      },
    });
    const stuckPromise = stuckTracker.trackTx(stuckTxId, 'transfer');
    expect(stuckTracker.getPendingTxIds()).toEqual([stuckTxId]);

    await vi.advanceTimersByTimeAsync(DEFAULT_TX_TIMEOUT_MS);
    const stuckResult = await stuckPromise;
    expect(stuckResult.status).toBe('unknown');
    expect(stuckResult.blockHeight).toBeNull();
    expect(stuckTracker.getPendingTxIds()).toEqual([]);
    expect(stuckTracker.getStatus(stuckTxId)).toBe('unknown');
  });

  it('FE-U-04: faucet admission resolves immediately, WS/tracker confirms and triggers balance refresh, and nonce counts only outbound pending txs', async () => {
    const txId = 'ee'.repeat(32);
    const onRefresh = vi.fn();
    const ws = createFakeWsHub();
    const { doc, win } = createFakeDom();

    const tracker = new PendingTxTracker({
      rpcClient: {
        getTx: vi.fn(async () => makeTx({ tx_id: txId, status: 'pending' })),
      },
      onConfirmed: () => {
        void onRefresh(ADDR_A);
      },
    });

    const controller = new LiveBalanceController({
      rpcClient: {
        getAddress: vi.fn(async () => makeAddressSummary()),
        getTx: vi.fn(async () => makeTx({ tx_id: txId, status: 'pending' })),
        subscribeLiveEvents: (onEv) => ws.subscribeLiveEvents(onEv),
      },
      tracker,
      onRefresh,
      documentLike: doc,
      windowLike: win,
    });

    controller.start(ADDR_A);

    // Start tracking right after faucet admission (returns without waiting for block)
    const trackPromise = tracker.trackTx(txId, 'faucet');
    expect(tracker.getPendingTxIds()).toEqual([txId]);

    // Node emits WS tx confirmed event
    ws.emit({
      type: 'tx',
      data: makeTx({
        tx_id: txId,
        status: 'confirmed',
        block_height: 99,
        from: FAUCET_ADDR,
        to: ADDR_A,
      }),
    });

    const outcome = await trackPromise;
    expect(outcome.status).toBe('confirmed');
    expect(outcome.blockHeight).toBe(99);
    expect(tracker.getPendingTxIds()).toEqual([]);
    expect(onRefresh).toHaveBeenCalledWith(ADDR_A);

    // Inbound faucet pending tx does NOT inflate outbound nonce
    const inboundSummary = makeAddressSummary({
      nonce: 2,
      pending_txs: [makeTx({ from: FAUCET_ADDR, to: ADDR_A })],
      pending_count: 1,
    });
    expect(computeEffectiveNonce(inboundSummary, ADDR_A, 0)).toBe(2);

    // Outbound pending transfer DOES increment outbound nonce
    const outboundSummary = makeAddressSummary({
      nonce: 2,
      pending_txs: [makeTx({ from: ADDR_A, to: ADDR_B, tx_type: 'transfer' })],
      pending_count: 1,
    });
    expect(computeEffectiveNonce(outboundSummary, ADDR_A, 0)).toBe(3);

    // Local hint wins when higher
    expect(computeEffectiveNonce(outboundSummary, ADDR_A, 5)).toBe(5);

    // Fallback to pending_count when pending_txs array omitted
    const fallbackSummary = { nonce: 1, pending_count: 2 };
    expect(computeEffectiveNonce(fallbackSummary, ADDR_A, 0)).toBe(3);

    controller.stop();
  });

  it('FE-U-05: maps HTTP 429 scope and retryAfterSecs (body + retry-after header)', async () => {
    let mode: 'address' | 'ip' | 'header-only' | 'bad-addr' = 'address';
    const mockFetch: typeof fetch = vi.fn(async () => {
      if (mode === 'address') {
        return new Response(
          JSON.stringify({
            error: 'address cooldown active',
            retry_after_secs: 582,
            scope: 'address',
          }),
          { status: 429, headers: { 'retry-after': '582' } }
        );
      }
      if (mode === 'ip') {
        return new Response(
          JSON.stringify({
            error: 'ip quota exceeded',
            retry_after_secs: 3500,
            scope: 'ip',
          }),
          { status: 429, headers: { 'retry-after': '3500' } }
        );
      }
      if (mode === 'header-only') {
        return new Response(JSON.stringify({ error: 'too many requests', scope: 'bogus' }), {
          status: 429,
          headers: { 'retry-after': ' 120 ' },
        });
      }
      return new Response(JSON.stringify({ error: 'invalid bech32m checksum' }), {
        status: 400,
      });
    });

    const client = new ZekkoRpcClient('https://testnet-rpc.zekko.network', {
      fetchImpl: mockFetch,
    });

    await expect(client.requestFaucet(ADDR_A)).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ZekkoRpcError &&
        err.status === 429 &&
        err.scope === 'address' &&
        err.retryAfterSecs === 582
      );
    });

    mode = 'ip';
    await expect(client.requestFaucet(ADDR_A)).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ZekkoRpcError &&
        err.status === 429 &&
        err.scope === 'ip' &&
        err.retryAfterSecs === 3500
      );
    });

    mode = 'header-only';
    await expect(client.requestFaucet(ADDR_A)).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ZekkoRpcError &&
        err.status === 429 &&
        err.scope === undefined &&
        err.retryAfterSecs === 120
      );
    });

    mode = 'bad-addr';
    await expect(client.requestFaucet('bad')).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ZekkoRpcError &&
        err.status === 400 &&
        err.message.includes('checksum')
      );
    });
  });

  it('FE-U-06: persists cooldown per (rpcUrl, address), survives reload, expires, and isolates addresses/RPCs', () => {
    const storage = createMemoryStorage();
    const rpc1 = 'https://testnet-rpc.zekko.network/';
    const rpc2 = 'http://127.0.0.1:26657';
    const startMs = Date.now();

    const expectedKey = `zekko_faucet_cd_v1:https://testnet-rpc.zekko.network:${ADDR_A.toLowerCase()}`;
    expect(getFaucetCooldownKey(rpc1, ADDR_A)).toBe(expectedKey);

    writeFaucetCooldown(storage, rpc1, ADDR_A, 600, 'address', startMs);
    expect(storage.getItem(expectedKey)).not.toBeNull();

    // Survives reload (fresh read with same storage)
    const reloaded = readFaucetCooldown(storage, rpc1, ADDR_A, startMs + 10_000);
    expect(reloaded).not.toBeNull();
    expect(reloaded?.scope).toBe('address');
    expect(getCooldownRemainingSecs(reloaded, startMs + 10_000)).toBe(590);

    // Ignored when address differs
    expect(readFaucetCooldown(storage, rpc1, ADDR_B, startMs + 10_000)).toBeNull();

    // Ignored when RPC URL differs
    expect(readFaucetCooldown(storage, rpc2, ADDR_A, startMs + 10_000)).toBeNull();

    // Expires and deletes key cleanly once past expiry
    expect(readFaucetCooldown(storage, rpc1, ADDR_A, startMs + 601_000)).toBeNull();
    expect(storage.getItem(expectedKey)).toBeNull();

    // Explicit clear removes active cooldown
    writeFaucetCooldown(storage, rpc1, ADDR_A, 120, 'ip', startMs);
    clearFaucetCooldown(storage, rpc1, ADDR_A);
    expect(readFaucetCooldown(storage, rpc1, ADDR_A, startMs)).toBeNull();
  });

  it('FE-U-07: RPC switch resets pending tracker, unsubscribes old WS, and re-subscribes on new RPC URL', async () => {
    const openedUrls: string[] = [];
    const closedUrls: string[] = [];

    class MockWs implements WebSocketLike {
      readyState = 1;
      onopen: ((ev: unknown) => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      onclose: ((ev: unknown) => void) | null = null;

      constructor(public readonly url: string) {
        openedUrls.push(url);
      }

      close(): void {
        closedUrls.push(this.url);
      }
    }

    const client = new ZekkoRpcClient('https://rpc-a.zekko.network', {
      fetchImpl: vi.fn(async () => new Response(JSON.stringify(makeAddressSummary()), { status: 200 })),
      webSocketImpl: MockWs,
    });

    const onRefresh = vi.fn();
    const { doc, win } = createFakeDom();
    const tracker = new PendingTxTracker({
      rpcClient: client,
    });

    const controller = new LiveBalanceController({
      rpcClient: client,
      tracker,
      onRefresh,
      documentLike: doc,
      windowLike: win,
    });

    controller.start(ADDR_A);
    expect(openedUrls).toEqual(['wss://rpc-a.zekko.network/ws']);

    const inFlight = tracker.trackTx('ff'.repeat(32), 'transfer');
    expect(tracker.getPendingTxIds()).toHaveLength(1);

    // Switch RPC endpoint
    client.setRpcUrl('http://127.0.0.1:26657');
    controller.handleRpcSwitch(ADDR_A);

    const switchedOutcome = await inFlight;
    expect(switchedOutcome.status).toBe('unknown');
    expect(tracker.getPendingTxIds()).toEqual([]);
    expect(tracker.getLastConfirmed()).toBeNull();
    expect(closedUrls).toEqual(['wss://rpc-a.zekko.network/ws']);
    expect(openedUrls).toEqual([
      'wss://rpc-a.zekko.network/ws',
      'ws://127.0.0.1:26657/ws',
    ]);
    expect(onRefresh).toHaveBeenCalledWith(ADDR_A);

    controller.stop();
  });
});
