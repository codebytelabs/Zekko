// SPDX-License-Identifier: MIT OR Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import {
  SigningSessionChangedError,
  assertSigningSessionUnchanged,
  runGuardedSubmission,
  type SigningSessionSnapshot,
} from '../src/liveSync.js';

describe('Signing session guard (RPC-switch & account-switch race)', () => {
  it('submits to the pinned origin RPC URL when session stays unchanged', async () => {
    const session: SigningSessionSnapshot = {
      gen: 1,
      rpcUrl: 'https://rpc-a.example',
      address: 'zk1aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    };
    const submit = vi.fn(async (rpcUrl: string, env: { nonce: number }) => ({
      tx_id: `tx-${env.nonce}`,
      rpcUrl,
    }));

    const out = await runGuardedSubmission({
      getSession: () => session,
      resolveNonce: async (rpcUrl) => {
        expect(rpcUrl).toBe('https://rpc-a.example');
        return 7;
      },
      sign: async (nonce) => ({ nonce }),
      submit,
    });

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith('https://rpc-a.example', { nonce: 7 });
    expect(out.nonce).toBe(7);
    expect(out.result.tx_id).toBe('tx-7');
  });

  it('cancels before signing and before submit if RPC switches while awaiting nonce', async () => {
    let session: SigningSessionSnapshot = {
      gen: 1,
      rpcUrl: 'https://rpc-a.example',
      address: 'zk1aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    };
    const sign = vi.fn(async (nonce: number) => ({ nonce }));
    const submit = vi.fn(async () => ({ tx_id: 'should-not-run' }));

    await expect(
      runGuardedSubmission({
        getSession: () => session,
        resolveNonce: async () => {
          session = { ...session, gen: 2, rpcUrl: 'https://rpc-b.example' };
          return 3;
        },
        sign,
        submit,
      })
    ).rejects.toBeInstanceOf(SigningSessionChangedError);

    expect(sign).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('cancels before submit if RPC switches while awaiting user signature', async () => {
    let session: SigningSessionSnapshot = {
      gen: 1,
      rpcUrl: 'https://rpc-a.example',
      address: 'zk1aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    };
    const submit = vi.fn(async () => ({ tx_id: 'should-not-run' }));

    await expect(
      runGuardedSubmission({
        getSession: () => session,
        resolveNonce: async () => 4,
        sign: async (nonce) => {
          // Simulate user switching RPC endpoint while extension popup is open
          session = { ...session, rpcUrl: 'https://rpc-b.example' };
          return { nonce };
        },
        submit,
      })
    ).rejects.toBeInstanceOf(SigningSessionChangedError);

    expect(submit).not.toHaveBeenCalled();
  });

  it('cancels before submit if account disconnects or switches during signing', async () => {
    let session: SigningSessionSnapshot = {
      gen: 1,
      rpcUrl: 'https://rpc-a.example',
      address: 'zk1aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    };
    const submit = vi.fn(async () => ({ tx_id: 'should-not-run' }));

    await expect(
      runGuardedSubmission({
        getSession: () => session,
        resolveNonce: async () => 5,
        sign: async (nonce) => {
          session = { ...session, address: null };
          return { nonce };
        },
        submit,
      })
    ).rejects.toBeInstanceOf(SigningSessionChangedError);

    expect(submit).not.toHaveBeenCalled();
  });

  it('cancels before submit if session generation increments during signing', async () => {
    let session: SigningSessionSnapshot = {
      gen: 1,
      rpcUrl: 'https://rpc-a.example',
      address: 'zk1aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    };
    const submit = vi.fn(async () => ({ tx_id: 'should-not-run' }));

    await expect(
      runGuardedSubmission({
        getSession: () => session,
        resolveNonce: async () => 6,
        sign: async (nonce) => {
          session = { ...session, gen: 2 };
          return { nonce };
        },
        submit,
      })
    ).rejects.toBeInstanceOf(SigningSessionChangedError);

    expect(submit).not.toHaveBeenCalled();
  });

  it('assertSigningSessionUnchanged throws only on mismatch', () => {
    const base: SigningSessionSnapshot = {
      gen: 3,
      rpcUrl: 'https://rpc-a.example',
      address: 'zk1aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    };
    expect(() => assertSigningSessionUnchanged(base, { ...base })).not.toThrow();
    expect(() =>
      assertSigningSessionUnchanged(base, { ...base, rpcUrl: 'https://rpc-b.example' })
    ).toThrow(SigningSessionChangedError);
  });
});
