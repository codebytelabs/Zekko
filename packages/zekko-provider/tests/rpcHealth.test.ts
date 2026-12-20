// SPDX-License-Identifier: MIT OR Apache-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_RPC_PROBE_INTERVAL_MS,
  DEFAULT_RPC_PROBE_TIMEOUT_MS,
  formatConfirmedTxAnnouncement,
  PendingTxTracker,
  RpcHealthMonitor,
  type ChainInfo,
  type RpcEndpointState,
  type TxRecord,
} from '../src/index.js';

const RPC_A = 'https://rpc-a.zekko.network';
const RPC_B = 'https://rpc-b.zekko.network';

function makeInfo(overrides: Partial<ChainInfo> = {}): ChainInfo {
  return {
    chain_id: 'zekko-testnet-1',
    chain_name: 'Zekko PQ Public Testnet',
    height: 120,
    state_root: '11'.repeat(32),
    total_issued_zek: '6000000000000000000000000000',
    max_supply_zek: '21000000000000000000000000000000',
    total_txs: 14,
    pq_verified_txs: 14,
    avg_block_time_ms: 2000,
    mempool_depth: 0,
    faucet_treasury_zek: '1000000000000000000000000',
    ...overrides,
  };
}

function makeConfirmedTx(txId: string, blockHeight: number | null = 42): TxRecord {
  return {
    tx_id: txId,
    tx_type: 'faucet',
    status: 'confirmed',
    block_height: blockHeight,
    timestamp_unix: 1_700_000_000,
    from: 'zk1faucet0000000000000000000000000000000000000000000000000000',
    to: 'zk1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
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
  };
}

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
} {
  let resolveFn: (value: T) => void = () => undefined;
  let rejectFn: (err: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}

describe('RpcHealthMonitor (L03)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses 5s interval and 4s deadline defaults and starts in checking state', () => {
    expect(DEFAULT_RPC_PROBE_INTERVAL_MS).toBe(5_000);
    expect(DEFAULT_RPC_PROBE_TIMEOUT_MS).toBe(4_000);

    const monitor = new RpcHealthMonitor(RPC_A, {
      probeInfo: vi.fn(async () => makeInfo()),
    });
    expect(monitor.getState()).toMatchObject({
      rpcUrl: RPC_A,
      status: 'checking',
      info: null,
      latencyMs: null,
      lastCheckedAt: null,
      consecutiveFailures: 0,
      chainIdMismatch: false,
    });
  });

  it('transitions checking -> live -> stale -> unavailable -> live on retry/recovery', async () => {
    const info1 = makeInfo({ height: 100 });
    const info2 = makeInfo({ height: 105 });
    const queue: Array<() => Promise<ChainInfo>> = [
      async () => info1,
      async () => {
        throw new Error('temporary network blip');
      },
      async () => {
        throw new Error('still down');
      },
      async () => info2,
    ];
    const transitions: RpcEndpointState[] = [];

    const monitor = new RpcHealthMonitor(RPC_A, {
      probeInfo: vi.fn(() => {
        const next = queue.shift();
        if (!next) return Promise.resolve(info2);
        return next();
      }),
      onStateChange: (s) => transitions.push(s),
    });

    monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    const liveAt = monitor.getState().lastCheckedAt;
    expect(monitor.getState().status).toBe('live');
    expect(monitor.getState().info?.height).toBe(100);
    expect(monitor.getState().consecutiveFailures).toBe(0);
    expect(liveAt).not.toBeNull();

    // 1st failure after success -> stale, retaining last good figures
    await vi.advanceTimersByTimeAsync(5_000);
    expect(monitor.getState().status).toBe('stale');
    expect(monitor.getState().info?.height).toBe(100);
    expect(monitor.getState().lastCheckedAt).toBe(liveAt);
    expect(monitor.getState().consecutiveFailures).toBe(1);

    // 2nd consecutive failure -> unavailable, still marking last-known sample
    await vi.advanceTimersByTimeAsync(5_000);
    expect(monitor.getState().status).toBe('unavailable');
    expect(monitor.getState().info?.height).toBe(100);
    expect(monitor.getState().lastCheckedAt).toBe(liveAt);
    expect(monitor.getState().consecutiveFailures).toBe(2);

    // Manual retry recovers immediately -> live
    monitor.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getState().status).toBe('live');
    expect(monitor.getState().info?.height).toBe(105);
    expect(monitor.getState().consecutiveFailures).toBe(0);

    expect(transitions.map((t) => t.status)).toEqual([
      'checking',
      'live',
      'stale',
      'unavailable',
      'live',
    ]);
    monitor.stop();
  });

  it('stays checking on first cold failure without a sample, then unavailable on second failure', async () => {
    const probeInfo = vi.fn(async () => {
      throw new Error('cold failure');
    });

    const monitor = new RpcHealthMonitor(RPC_A, { probeInfo });
    monitor.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(monitor.getState().status).toBe('checking');
    expect(monitor.getState().info).toBeNull();
    expect(monitor.getState().consecutiveFailures).toBe(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(monitor.getState().status).toBe('unavailable');
    expect(monitor.getState().info).toBeNull();
    expect(monitor.getState().consecutiveFailures).toBe(2);

    monitor.stop();
  });

  it('prevents overlapping probes for the same endpoint', async () => {
    const deferred = createDeferred<ChainInfo>();
    const probeInfo = vi.fn(() => deferred.promise);

    const monitor = new RpcHealthMonitor(RPC_A, { probeInfo });
    monitor.start();
    expect(probeInfo).toHaveBeenCalledTimes(1);

    // Calling retry() or start() while in flight must not launch a second probe.
    monitor.retry();
    monitor.start(RPC_A);
    expect(probeInfo).toHaveBeenCalledTimes(1);

    deferred.resolve(makeInfo({ height: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getState().status).toBe('live');
    expect(monitor.getState().info?.height).toBe(200);

    monitor.stop();
  });

  it('resets cleanly on endpoint switch and ignores late response from replaced endpoint', async () => {
    const slowA = createDeferred<ChainInfo>();
    const fastB = createDeferred<ChainInfo>();
    let signalA: AbortSignal | undefined;

    const probeInfo = vi.fn((url: string, signal: AbortSignal) => {
      if (url === RPC_A) {
        signalA = signal;
        return slowA.promise;
      }
      return fastB.promise;
    });

    const monitor = new RpcHealthMonitor(RPC_A, { probeInfo });
    monitor.start();
    expect(monitor.getState().status).toBe('checking');

    // Switch to RPC_B before RPC_A finishes
    monitor.switchEndpoint(RPC_B);
    expect(signalA?.aborted).toBe(true);
    expect(monitor.getState()).toMatchObject({
      rpcUrl: RPC_B,
      status: 'checking',
      info: null,
      lastCheckedAt: null,
      consecutiveFailures: 0,
    });

    // RPC_B resolves with height 500
    fastB.resolve(makeInfo({ height: 500 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getState().status).toBe('live');
    expect(monitor.getState().info?.height).toBe(500);

    // Stale late response from RPC_A arrives with height 999 -> MUST BE IGNORED
    slowA.resolve(makeInfo({ height: 999 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getState().rpcUrl).toBe(RPC_B);
    expect(monitor.getState().info?.height).toBe(500);

    // Switching back resets sample immediately (never reuses prior endpoint sample)
    monitor.switchEndpoint(RPC_A);
    expect(monitor.getState().info).toBeNull();
    expect(monitor.getState().status).toBe('checking');

    monitor.stop();
  });

  it('flags chain ID mismatch as unavailable without misreporting live', async () => {
    const monitor = new RpcHealthMonitor(RPC_A, {
      expectedChainId: 'zekko-testnet-1',
      probeInfo: vi.fn(async () => makeInfo({ chain_id: 'wrong-chain-99' })),
    });

    monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getState().status).toBe('unavailable');
    expect(monitor.getState().chainIdMismatch).toBe(true);
    expect(monitor.getState().error).toContain('wrong-chain-99');
    expect(monitor.getState().latencyMs).toBeNull();

    monitor.stop();
  });

  it('aborts hung attempts after the 4s deadline and records a failure', async () => {
    let sawAbort = false;
    const probeInfo = vi.fn(
      (_url: string, signal: AbortSignal) =>
        new Promise<ChainInfo>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              sawAbort = true;
              reject(new Error('aborted'));
            },
            { once: true }
          );
        })
    );

    const monitor = new RpcHealthMonitor(RPC_A, { probeInfo });
    monitor.start();

    await vi.advanceTimersByTimeAsync(3_999);
    expect(sawAbort).toBe(false);
    expect(monitor.isProbing()).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    expect(sawAbort).toBe(true);
    expect(monitor.isProbing()).toBe(false);
    expect(monitor.getState().consecutiveFailures).toBe(1);
    expect(monitor.getState().status).toBe('checking');

    monitor.stop();
  });
});

describe('Honest transaction confirmations (L03)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats balance-free confirmation announcements', () => {
    expect(formatConfirmedTxAnnouncement(null)).toBe('');
    expect(formatConfirmedTxAnnouncement({ blockHeight: null })).toBe(
      'Testnet transaction confirmed'
    );
    expect(formatConfirmedTxAnnouncement({ blockHeight: 77 })).toBe(
      'Testnet transaction confirmed in block #77'
    );
    expect(formatConfirmedTxAnnouncement({ blockHeight: 77 })).not.toMatch(/tZKO|balance/i);
  });

  it('deduplicates confirmation callbacks across duplicate WS and poll events', async () => {
    const txId = 'cc'.repeat(32);
    const confirmedTx = makeConfirmedTx(txId, 88);
    const onConfirmed = vi.fn();

    const tracker = new PendingTxTracker({
      rpcClient: {
        getTx: vi.fn(async () => confirmedTx),
      },
      pollIntervalMs: 500,
      onConfirmed,
    });

    const p1 = tracker.trackTx(txId, 'faucet');
    // Duplicate WS events + manual poll check
    tracker.notifyWsTxEvent(confirmedTx);
    tracker.notifyWsTxEvent(confirmedTx);
    tracker.checkPendingNow();

    const res = await p1;
    expect(res.status).toBe('confirmed');
    expect(res.blockHeight).toBe(88);
    expect(onConfirmed).toHaveBeenCalledTimes(1);

    // Calling trackTx again after confirmation does not re-trigger onConfirmed
    const p2 = await tracker.trackTx(txId, 'faucet');
    expect(p2.status).toBe('confirmed');
    expect(p2.blockHeight).toBe(88);
    expect(onConfirmed).toHaveBeenCalledTimes(1);

    tracker.dispose();
  });
});
