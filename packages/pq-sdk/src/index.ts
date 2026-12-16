export type CryptoScheme =
  | 'ed25519'
  | 'secp256k1-ecdsa'
  | 'mldsa-44'
  | 'mldsa-65'
  | 'mldsa-87'
  | 'hybrid-ed25519-mldsa65'
  | 'hybrid-secp256k1-mldsa65'
  | 'hybrid-ed25519-mldsa87'
  | 'hybrid-secp256k1-mldsa87';

export interface HybridKeypair {
  scheme: CryptoScheme;
  classicalPkHex: string;
  pqPkHex: string;
  classicalSkHex: string;
  pqSkHex: string;
  keyIdHex: string;
  ethAddress?: string;
}

export interface HybridEnvelope {
  version: number;
  scheme: string;
  domain: string;
  payload: number[];
  classical_pk: number[];
  pq_pk: number[];
  classical_sig: number[];
  pq_sig: number[];
}

export interface SchemeInfo {
  id: number;
  name: CryptoScheme;
  canonicalName: string;
  isPostQuantum: boolean;
  isHybrid: boolean;
  classicalPkBytes: number;
  pqPkBytes: number;
  pkBytes: number;
  classicalSigBytes: number;
  pqSigBytes: number;
  sigBytes: number;
}

export interface BenchmarkResult {
  scheme: CryptoScheme;
  iterations: number;
  keygenMs: number;
  signMs: number;
  verifyMs: number;
  pkBytes: number;
  sigBytes: number;
}

interface RawKeypairOutput {
  scheme: CryptoScheme;
  classical_pk_hex: string;
  pq_pk_hex: string;
  classical_sk_hex: string;
  pq_sk_hex: string;
  key_id_hex: string;
  eth_address?: string;
}

interface RawSchemeInfo {
  id: number;
  name: CryptoScheme;
  canonical_name: string;
  is_post_quantum: boolean;
  is_hybrid: boolean;
  classical_pk_bytes: number;
  pq_pk_bytes: number;
  pk_bytes: number;
  classical_sig_bytes: number;
  pq_sig_bytes: number;
  sig_bytes: number;
}

interface RawBenchmarkOutput {
  scheme: CryptoScheme;
  iterations: number;
  keygen_ms: number;
  sign_ms: number;
  verify_ms: number;
  pk_bytes: number;
  sig_bytes: number;
}

interface WasmBindings {
  supported_schemes(): string;
  generate_keypair(scheme: string): string;
  derive_keypair_from_seed(scheme: string, seedHex: string): string;
  sign_envelope(
    scheme: string,
    classicalSkHex: string,
    pqPkHex: string,
    pqSkHex: string,
    domain: string,
    payloadHex: string
  ): string;
  verify_envelope(envelopeJson: string): boolean;
  benchmark_scheme(scheme: string, iterations: number): string;
}

let wasmModule: WasmBindings | null = null;
let initPromise: Promise<void> | null = null;

function isNodeRuntime(): boolean {
  return (
    typeof process !== 'undefined' &&
    typeof process.versions === 'object' &&
    process.versions !== null &&
    typeof process.versions.node === 'string'
  );
}

function getWasm(): WasmBindings {
  if (!wasmModule) {
    throw new Error('@zekko/pq-sdk is not initialized. Call await initPqSdk() first.');
  }
  return wasmModule;
}

function mapKeypair(raw: RawKeypairOutput): HybridKeypair {
  const kp: HybridKeypair = {
    scheme: raw.scheme,
    classicalPkHex: raw.classical_pk_hex,
    pqPkHex: raw.pq_pk_hex,
    classicalSkHex: raw.classical_sk_hex,
    pqSkHex: raw.pq_sk_hex,
    keyIdHex: raw.key_id_hex,
  };
  if (raw.eth_address !== undefined) {
    kp.ethAddress = raw.eth_address;
  }
  return kp;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b !== undefined) {
      out += b.toString(16).padStart(2, '0');
    }
  }
  return out;
}

function payloadToHex(payload: Uint8Array | string): string {
  if (typeof payload === 'string') {
    const encoder = new TextEncoder();
    return toHex(encoder.encode(payload));
  }
  return toHex(payload);
}

export async function initPqSdk(): Promise<void> {
  if (wasmModule) {
    return;
  }
  if (!initPromise) {
    initPromise = (async () => {
      try {
        if (isNodeRuntime()) {
          const mod = (await import('../wasm-node/zekko_wasm.js')) as unknown as WasmBindings & {
            default?: WasmBindings;
          };
          wasmModule = mod.default ?? mod;
        } else {
          const mod = (await import('../wasm/zekko_wasm.js')) as unknown as WasmBindings & {
            default?: WasmBindings;
          };
          wasmModule = mod.default ?? mod;
        }
      } catch (err) {
        initPromise = null;
        throw err;
      }
    })();
  }
  return initPromise;
}

export function supportedSchemes(): SchemeInfo[] {
  const raw = JSON.parse(getWasm().supported_schemes()) as RawSchemeInfo[];
  return raw.map((item) => ({
    id: item.id,
    name: item.name,
    canonicalName: item.canonical_name,
    isPostQuantum: item.is_post_quantum,
    isHybrid: item.is_hybrid,
    classicalPkBytes: item.classical_pk_bytes,
    pqPkBytes: item.pq_pk_bytes,
    pkBytes: item.pk_bytes,
    classicalSigBytes: item.classical_sig_bytes,
    pqSigBytes: item.pq_sig_bytes,
    sigBytes: item.sig_bytes,
  }));
}

export function generateKeypair(scheme: CryptoScheme): HybridKeypair {
  const json = getWasm().generate_keypair(scheme);
  return mapKeypair(JSON.parse(json) as RawKeypairOutput);
}

export function deriveKeypairFromSeed(scheme: CryptoScheme, seedHex: string): HybridKeypair {
  const json = getWasm().derive_keypair_from_seed(scheme, seedHex);
  return mapKeypair(JSON.parse(json) as RawKeypairOutput);
}

export function signEnvelope(
  kp: HybridKeypair,
  domain: string,
  payload: Uint8Array | string
): HybridEnvelope {
  const payloadHex = payloadToHex(payload);
  const json = getWasm().sign_envelope(
    kp.scheme,
    kp.classicalSkHex,
    kp.pqPkHex,
    kp.pqSkHex,
    domain,
    payloadHex
  );
  return JSON.parse(json) as HybridEnvelope;
}

export function verifyEnvelope(envelope: HybridEnvelope): boolean {
  return getWasm().verify_envelope(JSON.stringify(envelope));
}

export function benchmarkScheme(scheme: CryptoScheme, iterations = 5): BenchmarkResult {
  const raw = JSON.parse(getWasm().benchmark_scheme(scheme, iterations)) as RawBenchmarkOutput;
  return {
    scheme: raw.scheme,
    iterations: raw.iterations,
    keygenMs: raw.keygen_ms,
    signMs: raw.sign_ms,
    verifyMs: raw.verify_ms,
    pkBytes: raw.pk_bytes,
    sigBytes: raw.sig_bytes,
  };
}
