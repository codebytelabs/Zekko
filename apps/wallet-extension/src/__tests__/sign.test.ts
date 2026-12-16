// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Unit tests for local WASM hybrid signing & verification (@zekko/pq-sdk).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  createLocalHybridWallet,
  restoreLocalHybridWalletFromSeed,
  signLocalMessage,
  verifyLocalEnvelope,
} from '../lib/sign';

describe('local WASM hybrid signing & verification', () => {
  let originalFetch: typeof globalThis.fetch | undefined;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    fetchMock = jest.fn(() => {
      throw new Error('Unexpected network fetch() call during local WASM operation');
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    if (originalFetch !== undefined) {
      globalThis.fetch = originalFetch;
    } else {
      // @ts-expect-error restore undefined fetch
      delete globalThis.fetch;
    }
  });

  test('hybrid-ed25519-mldsa65 create -> sign -> verify roundtrip with zero fetch calls', async () => {
    const wallet = await createLocalHybridWallet('hybrid-ed25519-mldsa65');
    expect(wallet.scheme).toBe('hybrid-ed25519-mldsa65');
    expect(wallet.keyIdHex).toHaveLength(64);
    expect(wallet.classicalPkHex).toHaveLength(64);
    expect(wallet.pqPkHex).toHaveLength(1952 * 2);

    const signed = await signLocalMessage(wallet, 'zekko-test', 'hello post-quantum');
    expect(signed.classicalSigBytes).toBe(64);
    expect(signed.pqSigBytes).toBe(3309);
    expect(signed.latencyMs).toBeGreaterThanOrEqual(0);

    const verified = await verifyLocalEnvelope(signed.envelopeJson);
    expect(verified.valid).toBe(true);
    expect(verified.scheme).toBe('HybridEd25519MlDsa65');
    expect(verified.domain).toBe('zekko-test');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('hybrid-secp256k1-mldsa65 create -> sign -> verify roundtrip with derived 0x EVM address and zero fetch calls', async () => {
    const wallet = await createLocalHybridWallet('hybrid-secp256k1-mldsa65');
    expect(wallet.scheme).toBe('hybrid-secp256k1-mldsa65');
    expect(wallet.ethAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(wallet.address).toBe(wallet.ethAddress);

    const signed = await signLocalMessage(wallet, 'eip712-hybrid', '0xdeadbeef');
    expect(signed.classicalSigBytes).toBe(64);
    expect(signed.pqSigBytes).toBe(3309);

    const verified = await verifyLocalEnvelope(signed.envelopeJson);
    expect(verified.valid).toBe(true);
    expect(verified.scheme).toBe('HybridSecp256k1MlDsa65');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('deterministic restoreLocalHybridWalletFromSeed produces identical keys', async () => {
    const seed = '0x' + '42'.repeat(32);
    const w1 = await restoreLocalHybridWalletFromSeed('hybrid-secp256k1-mldsa65', seed);
    const w2 = await restoreLocalHybridWalletFromSeed('hybrid-secp256k1-mldsa65', seed);
    expect(w1.ethAddress).toBe(w2.ethAddress);
    expect(w1.keyIdHex).toBe(w2.keyIdHex);
    expect(w1.pqPkHex).toBe(w2.pqPkHex);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('tampered envelope fails verification', async () => {
    const wallet = await createLocalHybridWallet('hybrid-secp256k1-mldsa65');
    const signed = await signLocalMessage(wallet, 'tamper-test', 'transfer 100');
    const tampered = JSON.parse(signed.envelopeJson) as {
      pq_sig: number[];
      payload: number[];
    };
    tampered.pq_sig[0] = (tampered.pq_sig[0] ?? 0) ^ 0xff;

    const verified = await verifyLocalEnvelope(JSON.stringify(tampered));
    expect(verified.valid).toBe(false);
    expect(verified.error).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('src/ contains zero references to legacy insecure server-key RPC flows', () => {
    const srcRoot = path.join(__dirname, '..');
    const forbidden = new RegExp(
      ['devnet_transfer' + '_pq', 'devnet_pq_wallet' + '_create', 'privkey' + '_hex'].join('|')
    );
    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== '__tests__') files.push(...walk(full));
        } else if (/\.(ts|tsx|js|jsx)$/.test(e.name)) {
          files.push(full);
        }
      }
      return files;
    };
    for (const file of walk(srcRoot)) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(forbidden);
    }
  });
});
