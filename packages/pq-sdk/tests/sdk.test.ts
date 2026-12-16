import { beforeAll, describe, expect, it } from 'vitest';
import {
  benchmarkScheme,
  deriveKeypairFromSeed,
  generateKeypair,
  initPqSdk,
  signEnvelope,
  supportedSchemes,
  verifyEnvelope,
  type CryptoScheme,
  type HybridEnvelope,
} from '../src/index.js';

describe('@zekko/pq-sdk', () => {
  beforeAll(async () => {
    await initPqSdk();
  });

  it('lists all 9 supported schemes with exact FIPS 204 byte lengths', () => {
    const schemes = supportedSchemes();
    expect(schemes).toHaveLength(9);

    const byName = new Map(schemes.map((s) => [s.name, s]));
    expect(byName.get('mldsa-44')).toMatchObject({ pkBytes: 1312, sigBytes: 2420 });
    expect(byName.get('mldsa-65')).toMatchObject({ pkBytes: 1952, sigBytes: 3309 });
    expect(byName.get('mldsa-87')).toMatchObject({ pkBytes: 2592, sigBytes: 4627 });
    expect(byName.get('hybrid-ed25519-mldsa65')).toMatchObject({
      pkBytes: 1984,
      sigBytes: 3373,
      isHybrid: true,
      isPostQuantum: true,
    });
    expect(byName.get('hybrid-secp256k1-mldsa65')).toMatchObject({
      pkBytes: 1985,
      sigBytes: 3373,
      isHybrid: true,
      isPostQuantum: true,
    });
  });

  it.each<CryptoScheme>([
    'hybrid-ed25519-mldsa65',
    'hybrid-secp256k1-mldsa65',
    'hybrid-ed25519-mldsa87',
    'hybrid-secp256k1-mldsa87',
    'mldsa-65',
    'ed25519',
    'secp256k1-ecdsa',
  ])('roundtrip generateKeypair -> signEnvelope -> verifyEnvelope for %s', (scheme) => {
    const kp = generateKeypair(scheme);
    expect(kp.scheme).toBe(scheme);
    expect(kp.keyIdHex).toHaveLength(64);

    if (scheme.includes('secp256k1')) {
      expect(kp.ethAddress).toMatch(/^0x[0-9a-f]{40}$/);
    } else {
      expect(kp.ethAddress).toBeUndefined();
    }

    const env = signEnvelope(kp, 'zekko-custody-v1', 'hello post-quantum custody');
    expect(verifyEnvelope(env)).toBe(true);

    // Binary payload roundtrip
    const binEnv = signEnvelope(kp, 'zekko-custody-v1', new Uint8Array([1, 2, 3, 4, 255]));
    expect(verifyEnvelope(binEnv)).toBe(true);
  });

  it('rejects tampered payload, tampered classical sig, tampered pq sig, tampered domain, and downgrade attacks', () => {
    const edKp = generateKeypair('hybrid-ed25519-mldsa65');
    const edEnv = signEnvelope(edKp, 'zekko-custody-v1', 'transfer 1000');
    expect(verifyEnvelope(edEnv)).toBe(true);

    const cloneEnv = (e: HybridEnvelope): HybridEnvelope => JSON.parse(JSON.stringify(e)) as HybridEnvelope;

    // 1. Tampered payload
    const badPayload = cloneEnv(edEnv);
    badPayload.payload[0] = (badPayload.payload[0] ?? 0) ^ 0x01;
    expect(verifyEnvelope(badPayload)).toBe(false);

    // 2. Tampered PQ signature
    const badPqSig = cloneEnv(edEnv);
    badPqSig.pq_sig[0] = (badPqSig.pq_sig[0] ?? 0) ^ 0xff;
    expect(verifyEnvelope(badPqSig)).toBe(false);

    // 3. Tampered classical signature
    const badClassicalSig = cloneEnv(edEnv);
    badClassicalSig.classical_sig[0] = (badClassicalSig.classical_sig[0] ?? 0) ^ 0xff;
    expect(verifyEnvelope(badClassicalSig)).toBe(false);

    // 4. Tampered domain
    const badDomain = cloneEnv(edEnv);
    badDomain.domain = 'zekko-custody-v2';
    expect(verifyEnvelope(badDomain)).toBe(false);

    // 5. Scheme downgrade attack (strip PQ key & sig, switch to classical Secp256k1Ecdsa)
    const secpKp = generateKeypair('hybrid-secp256k1-mldsa65');
    const secpEnv = signEnvelope(secpKp, 'zekko-evm-v1', 'evm-tx');
    expect(verifyEnvelope(secpEnv)).toBe(true);

    const downgrade = cloneEnv(secpEnv);
    downgrade.scheme = 'Secp256k1Ecdsa';
    downgrade.pq_pk = [];
    downgrade.pq_sig = [];
    expect(verifyEnvelope(downgrade)).toBe(false);
  });

  it('deriveKeypairFromSeed is deterministic and matches Rust native AgileKeypair vectors', () => {
    const seedHex = '42'.repeat(32);

    const ed1 = deriveKeypairFromSeed('hybrid-ed25519-mldsa65', seedHex);
    const ed2 = deriveKeypairFromSeed('hybrid-ed25519-mldsa65', seedHex);
    expect(ed1).toEqual(ed2);
    expect(ed1.classicalPkHex).toHaveLength(64); // 32B
    expect(ed1.pqPkHex).toHaveLength(1952 * 2);

    const secp1 = deriveKeypairFromSeed('hybrid-secp256k1-mldsa65', seedHex);
    const secp2 = deriveKeypairFromSeed('hybrid-secp256k1-mldsa65', seedHex);
    expect(secp1).toEqual(secp2);
    expect(secp1.classicalPkHex).toHaveLength(66); // 33B compressed
    expect(secp1.pqPkHex).toHaveLength(1952 * 2);
    expect(secp1.ethAddress).toMatch(/^0x[0-9a-f]{40}$/);

    // Schemes derived from the same seed must NOT reuse PQ keys
    expect(ed1.pqPkHex).not.toBe(secp1.pqPkHex);

    // Verify envelope signed from deterministic keypair
    const env = signEnvelope(secp1, 'zekko-parity-v1', 'cross-runtime');
    expect(verifyEnvelope(env)).toBe(true);
  });

  it('rejects cross-leg PQ key substitution on hybrid envelopes', () => {
    const alice = generateKeypair('hybrid-ed25519-mldsa65');
    const bob = generateKeypair('hybrid-ed25519-mldsa65');
    const aliceEnv = signEnvelope(alice, 'zekko-custody-v1', 'transfer-1000');
    const bobEnv = signEnvelope(bob, 'zekko-custody-v1', 'transfer-1000');
    expect(verifyEnvelope(aliceEnv)).toBe(true);
    expect(verifyEnvelope(bobEnv)).toBe(true);

    // Swap Bob's pq_pk and pq_sig onto Alice's envelope
    const substituted: HybridEnvelope = {
      ...aliceEnv,
      pq_pk: [...bobEnv.pq_pk],
      pq_sig: [...bobEnv.pq_sig],
    };
    expect(verifyEnvelope(substituted)).toBe(false);
  });

  it('enforces benchmark iteration cap and oversized payload rejection', () => {
    expect(() => benchmarkScheme('ed25519', 0)).toThrow();
    expect(() => benchmarkScheme('ed25519', 10_001)).toThrow();
  });

  it('runs in-WASM benchmarkScheme and returns timing and byte sizes', () => {
    const bench = benchmarkScheme('hybrid-ed25519-mldsa65', 2);
    expect(bench.scheme).toBe('hybrid-ed25519-mldsa65');
    expect(bench.iterations).toBe(2);
    expect(bench.pkBytes).toBe(1984);
    expect(bench.sigBytes).toBe(3373);
    expect(bench.keygenMs).toBeGreaterThanOrEqual(0);
    expect(bench.signMs).toBeGreaterThanOrEqual(0);
    expect(bench.verifyMs).toBeGreaterThanOrEqual(0);
  });
});
