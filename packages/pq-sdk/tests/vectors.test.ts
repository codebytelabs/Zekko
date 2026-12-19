// SPDX-License-Identifier: MIT OR Apache-2.0
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  deriveKeypairFromSeed,
  initPqSdk,
  verifyEnvelope,
  type CryptoScheme,
  type HybridEnvelope,
} from '../src/index.js';

interface TestVectorEntry {
  scheme: CryptoScheme;
  scheme_id: number;
  seed_hex: string;
  expected_key_id_hex: string;
  expected_classical_pk_len: number;
  expected_pq_pk_len: number;
  expected_classical_sig_len: number;
  expected_pq_sig_len: number;
  domain: string;
  payload_utf8: string;
  envelope: HybridEnvelope;
}

interface HybridEnvelopeVectorFile {
  version: number;
  description: string;
  vectors: TestVectorEntry[];
}

function bytesToHex(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

const vectorFilePath = fileURLToPath(
  new URL('../../../test-vectors/hybrid_envelope_v1.json', import.meta.url)
);
const vectorFile = JSON.parse(readFileSync(vectorFilePath, 'utf8')) as HybridEnvelopeVectorFile;

describe('Cross-language Rust <-> WASM test vectors (hybrid_envelope_v1.json)', () => {
  beforeAll(async () => {
    await initPqSdk();
  });

  it('contains all 9 CryptoScheme variants', () => {
    expect(vectorFile.version).toBe(1);
    expect(vectorFile.vectors).toHaveLength(9);
  });

  it.each(vectorFile.vectors)(
    'verifies Rust-generated envelope and seed derivation parity for $scheme',
    (vec) => {
      expect(vec.envelope.classical_pk).toHaveLength(vec.expected_classical_pk_len);
      expect(vec.envelope.pq_pk).toHaveLength(vec.expected_pq_pk_len);
      expect(vec.envelope.classical_sig).toHaveLength(vec.expected_classical_sig_len);
      expect(vec.envelope.pq_sig).toHaveLength(vec.expected_pq_sig_len);
      expect(vec.envelope.domain).toBe(vec.domain);
      expect(Buffer.from(vec.envelope.payload).toString('utf8')).toBe(vec.payload_utf8);

      // 1. Verify Rust-signed envelope inside WASM SDK
      expect(verifyEnvelope(vec.envelope)).toBe(true);

      // 2. Verify deterministic seed key derivation matches Rust byte-for-byte
      const derived = deriveKeypairFromSeed(vec.scheme, vec.seed_hex);
      expect(derived.keyIdHex).toBe(vec.expected_key_id_hex);
      expect(derived.classicalPkHex).toBe(bytesToHex(vec.envelope.classical_pk));
      expect(derived.pqPkHex).toBe(bytesToHex(vec.envelope.pq_pk));

      // 3. Reject 1-bit payload tamper
      const tamperedPayload: HybridEnvelope = {
        ...vec.envelope,
        payload: [...vec.envelope.payload],
      };
      tamperedPayload.payload[0] = (tamperedPayload.payload[0] ?? 0) ^ 0x01;
      expect(verifyEnvelope(tamperedPayload)).toBe(false);

      // 4. Reject 1-bit signature tamper
      if (vec.envelope.classical_sig.length > 0) {
        const tamperedClassical: HybridEnvelope = {
          ...vec.envelope,
          classical_sig: [...vec.envelope.classical_sig],
        };
        tamperedClassical.classical_sig[0] = (tamperedClassical.classical_sig[0] ?? 0) ^ 0x01;
        expect(verifyEnvelope(tamperedClassical)).toBe(false);
      }

      if (vec.envelope.pq_sig.length > 0) {
        const tamperedPq: HybridEnvelope = {
          ...vec.envelope,
          pq_sig: [...vec.envelope.pq_sig],
        };
        tamperedPq.pq_sig[0] = (tamperedPq.pq_sig[0] ?? 0) ^ 0x01;
        expect(verifyEnvelope(tamperedPq)).toBe(false);
      }
    }
  );

  it('rejects cross-leg PQ key substitution between Rust-generated hybrid vectors', () => {
    const hybridEd65 = vectorFile.vectors.find((v) => v.scheme === 'hybrid-ed25519-mldsa65');
    const mldsa65 = vectorFile.vectors.find((v) => v.scheme === 'mldsa-65');
    expect(hybridEd65).toBeDefined();
    expect(mldsa65).toBeDefined();

    if (!hybridEd65 || !mldsa65) {
      throw new Error('Missing expected hybrid/mldsa65 vectors');
    }

    const swapped: HybridEnvelope = {
      ...hybridEd65.envelope,
      pq_pk: [...mldsa65.envelope.pq_pk],
      pq_sig: [...mldsa65.envelope.pq_sig],
    };
    expect(verifyEnvelope(swapped)).toBe(false);
  });
});
