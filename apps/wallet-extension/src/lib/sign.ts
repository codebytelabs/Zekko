// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Local Post-Quantum Hybrid signing & verification via @zekko/pq-sdk (WASM).
 * Zero network calls, zero server custody — all keys and signatures stay local.
 */
import {
  deriveKeypairFromSeed,
  generateKeypair,
  type HybridEnvelope,
  type HybridKeypair,
  initPqSdk,
  signEnvelope,
  verifyEnvelope,
} from '@zekko/pq-sdk';

export type LocalHybridScheme =
  | 'hybrid-ed25519-mldsa65'
  | 'hybrid-secp256k1-mldsa65'
  | 'hybrid-ed25519-mldsa87'
  | 'hybrid-secp256k1-mldsa87';

export interface LocalHybridWallet extends HybridKeypair {
  scheme: LocalHybridScheme;
  /** Primary display identifier: companion 0x address for secp256k1 hybrid, or keyIdHex for Ed25519 hybrid. */
  address: string;
}

export interface SignLocalResult {
  envelope: HybridEnvelope;
  envelopeJson: string;
  latencyMs: number;
  classicalSigBytes: number;
  pqSigBytes: number;
  scheme: LocalHybridScheme;
}

export interface VerifyLocalResult {
  valid: boolean;
  scheme?: string;
  domain?: string;
  classicalSigBytes?: number;
  pqSigBytes?: number;
  payloadBytes?: number;
  error?: string;
}

function toLocalWallet(kp: HybridKeypair, scheme: LocalHybridScheme): LocalHybridWallet {
  return {
    ...kp,
    scheme,
    address: kp.ethAddress ?? kp.keyIdHex,
  };
}

function normalizeSeedHex(seedHex: string): string {
  const cleaned = seedHex.trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleaned)) {
    throw new Error('Seed must be exactly 32 bytes (64 hex characters).');
  }
  return cleaned;
}

export async function createLocalHybridWallet(
  scheme: LocalHybridScheme
): Promise<LocalHybridWallet> {
  await initPqSdk();
  const kp = generateKeypair(scheme);
  return toLocalWallet(kp, scheme);
}

export async function restoreLocalHybridWalletFromSeed(
  scheme: LocalHybridScheme,
  seedHex: string
): Promise<LocalHybridWallet> {
  const cleanSeed = normalizeSeedHex(seedHex);
  await initPqSdk();
  const kp = deriveKeypairFromSeed(scheme, cleanSeed);
  return toLocalWallet(kp, scheme);
}

export async function signLocalMessage(
  wallet: Pick<
    HybridKeypair,
    'scheme' | 'classicalPkHex' | 'pqPkHex' | 'classicalSkHex' | 'pqSkHex' | 'keyIdHex'
  >,
  domain: string,
  message: string | Uint8Array
): Promise<SignLocalResult> {
  if (!wallet.classicalSkHex || !wallet.pqSkHex) {
    throw new Error('Wallet secret keys are missing or scrubbed. Unlock again.');
  }
  const cleanDomain = domain.trim() || 'zekko-pq-v1';
  await initPqSdk();

  const t0 = performance.now();
  const envelope = signEnvelope(wallet, cleanDomain, message);
  const latencyMs = Math.max(0, performance.now() - t0);

  return {
    envelope,
    envelopeJson: JSON.stringify(envelope, null, 2),
    latencyMs,
    classicalSigBytes: envelope.classical_sig.length,
    pqSigBytes: envelope.pq_sig.length,
    scheme: wallet.scheme as LocalHybridScheme,
  };
}

export async function verifyLocalEnvelope(
  envelopeJson: string
): Promise<VerifyLocalResult> {
  let parsed: HybridEnvelope;
  try {
    parsed = JSON.parse(envelopeJson) as HybridEnvelope;
  } catch {
    return { valid: false, error: 'Invalid JSON syntax.' };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof parsed.scheme !== 'string' ||
    typeof parsed.domain !== 'string' ||
    !Array.isArray(parsed.payload) ||
    !Array.isArray(parsed.classical_pk) ||
    !Array.isArray(parsed.pq_pk) ||
    !Array.isArray(parsed.classical_sig) ||
    !Array.isArray(parsed.pq_sig)
  ) {
    return { valid: false, error: 'Missing required HybridEnvelope fields.' };
  }

  try {
    await initPqSdk();
    const valid = verifyEnvelope(parsed);
    return {
      valid,
      scheme: parsed.scheme,
      domain: parsed.domain,
      classicalSigBytes: parsed.classical_sig.length,
      pqSigBytes: parsed.pq_sig.length,
      payloadBytes: parsed.payload.length,
      ...(valid ? {} : { error: 'Signature verification failed (tampered or invalid).' }),
    };
  } catch (err: unknown) {
    return {
      valid: false,
      scheme: parsed.scheme,
      domain: parsed.domain,
      error: err instanceof Error ? err.message : 'Verification failed.',
    };
  }
}
