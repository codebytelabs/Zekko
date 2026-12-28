// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * SES-safe WebAssembly loader and wrapper for `zekko-wasm` (NIST FIPS 204 ML-DSA
 * + Ed25519 / secp256k1 hybrid signatures).
 *
 * Uses embedded base64 WASM bytes (`./generated/wasmBytes`) and self-contained
 * wasm-bindgen glue with ZERO `fetch`, ZERO `fs`, ZERO `eval`, and ZERO `require`.
 */

import { ZEKKO_WASM_BASE64, ZEKKO_WASM_BYTE_LENGTH } from './generated/wasmBytes';
import type { HybridEnvelope, InternalWasmKeypair, TestnetHybridScheme } from './types';
import { bytesToHex } from './validation';

const BASE64_LOOKUP = new Int16Array(128).fill(-1);
{
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < alphabet.length; i++) {
    BASE64_LOOKUP[alphabet.charCodeAt(i)] = i;
  }
}

/** Pure-JS base64 decoder (zero dependency on `Buffer` or `atob`). */
function decodeBase64(base64: string, expectedLength: number): Uint8Array {
  const out = new Uint8Array(expectedLength);
  let outIdx = 0;
  let i = 0;
  const len = base64.length;

  while (i < len) {
    const c0 = base64.charCodeAt(i++);
    const c1 = i < len ? base64.charCodeAt(i++) : 61;
    const c2 = i < len ? base64.charCodeAt(i++) : 61;
    const c3 = i < len ? base64.charCodeAt(i++) : 61;

    const b0 = c0 < 128 ? (BASE64_LOOKUP[c0] ?? -1) : -1;
    const b1 = c1 < 128 ? (BASE64_LOOKUP[c1] ?? -1) : -1;
    const b2 = c2 === 61 ? -2 : c2 < 128 ? (BASE64_LOOKUP[c2] ?? -1) : -1;
    const b3 = c3 === 61 ? -2 : c3 < 128 ? (BASE64_LOOKUP[c3] ?? -1) : -1;

    if (b0 < 0 || b1 < 0 || b2 === -1 || b3 === -1) {
      throw new Error('Embedded zekko-wasm base64 payload is corrupted');
    }

    const triple = (b0 << 18) | (b1 << 12) | ((b2 >= 0 ? b2 : 0) << 6) | (b3 >= 0 ? b3 : 0);
    if (outIdx < expectedLength) out[outIdx++] = (triple >>> 16) & 0xff;
    if (b2 >= 0 && outIdx < expectedLength) out[outIdx++] = (triple >>> 8) & 0xff;
    if (b3 >= 0 && outIdx < expectedLength) out[outIdx++] = triple & 0xff;
  }

  if (outIdx !== expectedLength) {
    throw new Error(
      `Embedded zekko-wasm size mismatch: decoded ${outIdx} bytes, expected ${expectedLength}`,
    );
  }
  return out;
}

interface ZekkoWasmExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  __wbindgen_externrefs: WebAssembly.Table;
  __wbindgen_add_to_stack_pointer(delta: number): number;
  __wbindgen_export(idx: number): void;
  __wbindgen_export2(): number;
  __wbindgen_export3(size: number, align: number): number;
  __wbindgen_export4(ptr: number, oldSize: number, newSize: number, align: number): number;
  __wbindgen_export5(ptr: number, size: number, align: number): void;
  __wbindgen_export6(idx: number): void;
  __wbindgen_start(): void;
  derive_keypair_from_seed(
    retptr: number,
    ptr0: number,
    len0: number,
    ptr1: number,
    len1: number,
  ): void;
  sign_envelope(
    retptr: number,
    ptr0: number,
    len0: number,
    ptr1: number,
    len1: number,
    ptr2: number,
    len2: number,
    ptr3: number,
    len3: number,
    ptr4: number,
    len4: number,
    ptr5: number,
    len5: number,
  ): void;
  verify_envelope(retptr: number, ptr0: number, len0: number): void;
}

interface WasmRuntime {
  exports: ZekkoWasmExports;
  deriveKeypairFromSeed(scheme: string, seedHex: string): string;
  signEnvelope(
    scheme: string,
    classicalSkHex: string,
    pqPkHex: string,
    pqSkHex: string,
    domain: string,
    payloadHex: string,
  ): string;
  verifyEnvelope(envelopeJson: string): boolean;
}

interface RawWasmKeypair {
  scheme: TestnetHybridScheme;
  classical_pk_hex: string;
  pq_pk_hex: string;
  classical_sk_hex: string;
  pq_sk_hex: string;
  key_id_hex: string;
  eth_address?: string;
}

let runtimePromise: Promise<WasmRuntime> | null = null;

async function instantiateZekkoWasm(): Promise<WasmRuntime> {
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
  textDecoder.decode();

  let wasm!: ZekkoWasmExports;
  let cachedDataView: DataView | null = null;
  let cachedU8: Uint8Array | null = null;
  let wasmVectorLen = 0;

  function getU8(): Uint8Array {
    if (
      cachedU8 === null ||
      cachedU8.byteLength === 0 ||
      cachedU8.buffer !== wasm.memory.buffer
    ) {
      cachedU8 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedU8;
  }

  function getDV(): DataView {
    if (cachedDataView === null || cachedDataView.buffer !== wasm.memory.buffer) {
      cachedDataView = new DataView(wasm.memory.buffer);
    }
    return cachedDataView;
  }

  function getString(ptr: number, len: number): string {
    return textDecoder.decode(getU8().subarray(ptr >>> 0, (ptr >>> 0) + len));
  }

  function getArrayU8(ptr: number, len: number): Uint8Array {
    const start = ptr >>> 0;
    return getU8().subarray(start, start + len);
  }

  function passString(arg: string): { ptr: number; len: number } {
    const buf = textEncoder.encode(arg);
    const ptr = wasm.__wbindgen_export3(buf.length, 1) >>> 0;
    getU8().subarray(ptr, ptr + buf.length).set(buf);
    wasmVectorLen = buf.length;
    return { ptr, len: wasmVectorLen };
  }

  function addToExternrefTable(obj: unknown): number {
    const idx = wasm.__wbindgen_export2();
    wasm.__wbindgen_externrefs.set(idx, obj);
    return idx;
  }

  function takeFromExternrefTable(idx: number): unknown {
    const val = wasm.__wbindgen_externrefs.get(idx);
    wasm.__wbindgen_export6(idx);
    return val;
  }

  function isLikeNone(x: unknown): boolean {
    return x === undefined || x === null;
  }

  function handleError<A extends unknown[], R>(fn: (...args: A) => R, args: A): R | undefined {
    try {
      return fn(...args);
    } catch (err) {
      const idx = addToExternrefTable(err);
      wasm.__wbindgen_export(idx);
      return undefined;
    }
  }

  const imports: WebAssembly.Imports = {
    './zekko_wasm_bg.js': {
      __wbg_now_bf31e16160bfbc70: () => Date.now(),
      __wbg_crypto_23f565a907d30078: (arg0: { crypto?: Crypto }) => arg0.crypto,
      __wbg_process_91f425a63f58e399: () => undefined,
      __wbg_versions_6e128a981b0df859: () => undefined,
      __wbg_node_86166ff8ce1f2002: () => undefined,
      __wbg_msCrypto_d5f06fad6bf1409b: () => undefined,
      __wbg_require_9a7d8cc2e1d275c0: () =>
        handleError(() => {
          throw new Error('Node require is disabled inside Zekko Snap SES sandbox');
        }, []),
      __wbg_call_a410eb4b59ed5965: (arg0: Function, arg1: unknown, arg2: unknown) =>
        handleError(() => arg0.call(arg1, arg2), []),
      __wbg_randomFillSync_34b023059e3363de: () =>
        handleError(() => {
          throw new Error('Node randomFillSync is disabled inside Zekko Snap SES sandbox');
        }, []),
      __wbg_getRandomValues_d2908e0b99612b91: (arg0: Crypto, arg1: Uint8Array) =>
        handleError(() => {
          arg0.getRandomValues(arg1);
        }, []),
      __wbg_new_with_length_01b143a7e5dd5a3e: (arg0: number) => new Uint8Array(arg0 >>> 0),
      __wbg_subarray_58f388a9247ac0bb: (arg0: Uint8Array, arg1: number, arg2: number) =>
        arg0.subarray(arg1 >>> 0, arg2 >>> 0),
      __wbg_length_186163212ffe79c3: (arg0: Uint8Array) => arg0.length,
      __wbg_prototypesetcall_13162965d1fe7aa3: (arg0: number, arg1: number, arg2: Uint8Array) => {
        Uint8Array.prototype.set.call(getArrayU8(arg0, arg1), arg2);
      },
      __wbg_static_accessor_GLOBAL_THIS_003ee833af9699fc: () => {
        const ret = typeof globalThis === 'undefined' ? undefined : globalThis;
        return isLikeNone(ret) ? 0 : addToExternrefTable(ret);
      },
      __wbg_static_accessor_GLOBAL_e4293fb22cbe77da: () => 0,
      __wbg_static_accessor_SELF_53bb20457401453d: () => 0,
      __wbg_static_accessor_WINDOW_b5e0810bfecb7feb: () => 0,
      __wbg___wbindgen_throw_4c88d8bf264fd984: (ptr: number, len: number) => {
        throw new Error(getString(ptr, len));
      },
      __wbg___wbindgen_is_object_8b968c3ab8e96595: (val: unknown) =>
        typeof val === 'object' && val !== null,
      __wbg___wbindgen_is_string_fc456fee5d3317de: (val: unknown) => typeof val === 'string',
      __wbg___wbindgen_is_function_741ff2bb612836f5: (val: unknown) => typeof val === 'function',
      __wbg___wbindgen_is_undefined_be5b34249ff1fc15: (val: unknown) => val === undefined,
      __wbindgen_init_externref_table: () => {
        const table = wasm.__wbindgen_externrefs;
        table.set(0, undefined);
        table.set(1024, undefined);
        table.set(1025, null);
        table.set(1026, true);
        table.set(1027, false);
      },
      __wbindgen_generic_0000000000000001: (ptr: number, len: number) => getArrayU8(ptr, len),
      __wbindgen_generic_0000000000000002: (ptr: number, len: number) => getString(ptr, len),
    },
  };

  const wasmBytes = decodeBase64(ZEKKO_WASM_BASE64, ZEKKO_WASM_BYTE_LENGTH);
  const { instance } = await WebAssembly.instantiate(wasmBytes as BufferSource, imports);
  wasm = instance.exports as ZekkoWasmExports;
  wasm.__wbindgen_start();

  function freeAll(allocs: Array<{ ptr: number; len: number }>): void {
    for (let i = allocs.length - 1; i >= 0; i--) {
      const a = allocs[i];
      if (a && a.ptr !== 0) {
        wasm.__wbindgen_export5(a.ptr, a.len, 1);
      }
    }
  }

  return {
    exports: wasm,
    deriveKeypairFromSeed(scheme: string, seedHex: string): string {
      let outPtr = 0;
      let outLen = 0;
      const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
      const allocs: Array<{ ptr: number; len: number }> = [];
      try {
        const a0 = passString(scheme);
        allocs.push(a0);
        const a1 = passString(seedHex);
        allocs.push(a1);
        allocs.length = 0; // ownership transferred to Rust callee
        wasm.derive_keypair_from_seed(retptr, a0.ptr, a0.len, a1.ptr, a1.len);
        const dv = getDV();
        const r0 = dv.getInt32(retptr + 0, true);
        const r1 = dv.getInt32(retptr + 4, true);
        const r2 = dv.getInt32(retptr + 8, true);
        const r3 = dv.getInt32(retptr + 12, true);
        if (r3) {
          throw takeFromExternrefTable(r2);
        }
        outPtr = r0;
        outLen = r1;
        return getString(outPtr, outLen);
      } catch (err) {
        freeAll(allocs);
        throw err;
      } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        if (outPtr !== 0) {
          wasm.__wbindgen_export5(outPtr, outLen, 1);
        }
      }
    },
    signEnvelope(
      scheme: string,
      classicalSkHex: string,
      pqPkHex: string,
      pqSkHex: string,
      domain: string,
      payloadHex: string,
    ): string {
      let outPtr = 0;
      let outLen = 0;
      const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
      const allocs: Array<{ ptr: number; len: number }> = [];
      try {
        const a0 = passString(scheme);
        allocs.push(a0);
        const a1 = passString(classicalSkHex);
        allocs.push(a1);
        const a2 = passString(pqPkHex);
        allocs.push(a2);
        const a3 = passString(pqSkHex);
        allocs.push(a3);
        const a4 = passString(domain);
        allocs.push(a4);
        const a5 = passString(payloadHex);
        allocs.push(a5);
        allocs.length = 0; // ownership transferred to Rust callee
        wasm.sign_envelope(
          retptr,
          a0.ptr,
          a0.len,
          a1.ptr,
          a1.len,
          a2.ptr,
          a2.len,
          a3.ptr,
          a3.len,
          a4.ptr,
          a4.len,
          a5.ptr,
          a5.len,
        );
        const dv = getDV();
        const r0 = dv.getInt32(retptr + 0, true);
        const r1 = dv.getInt32(retptr + 4, true);
        const r2 = dv.getInt32(retptr + 8, true);
        const r3 = dv.getInt32(retptr + 12, true);
        if (r3) {
          throw takeFromExternrefTable(r2);
        }
        outPtr = r0;
        outLen = r1;
        return getString(outPtr, outLen);
      } catch (err) {
        freeAll(allocs);
        throw err;
      } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        if (outPtr !== 0) {
          wasm.__wbindgen_export5(outPtr, outLen, 1);
        }
      }
    },
    verifyEnvelope(envelopeJson: string): boolean {
      const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
      try {
        const a0 = passString(envelopeJson);
        wasm.verify_envelope(retptr, a0.ptr, a0.len);
        const dv = getDV();
        const r0 = dv.getInt32(retptr + 0, true);
        const r1 = dv.getInt32(retptr + 4, true);
        const r2 = dv.getInt32(retptr + 8, true);
        if (r2) {
          throw takeFromExternrefTable(r1);
        }
        return r0 !== 0;
      } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
      }
    },
  };
}

/** Lazily instantiate and cache the embedded `zekko-wasm` module inside SES. */
async function getRuntime(): Promise<WasmRuntime> {
  if (runtimePromise === null) {
    runtimePromise = instantiateZekkoWasm().catch((err: unknown) => {
      runtimePromise = null;
      throw err;
    });
  }
  return runtimePromise;
}

/** Normalize a 32-byte entropy hex string from `snap_getEntropy` (strips optional `0x`). */
export function normalizeSeedHex(entropyHex: string): string {
  const trimmed = entropyHex.trim();
  const stripped =
    trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]{64}$/.test(stripped)) {
    throw new Error(`Invalid entropy length: expected 32 bytes (64 hex chars), got ${stripped.length}`);
  }
  return stripped.toLowerCase();
}

/** Deterministically derive a hybrid PQ keypair from a 32-byte entropy hex seed inside WASM. */
export async function deriveKeypairFromSeed(
  scheme: TestnetHybridScheme,
  seedHex: string,
): Promise<InternalWasmKeypair> {
  const runtime = await getRuntime();
  const cleanSeed = normalizeSeedHex(seedHex);
  const json = runtime.deriveKeypairFromSeed(scheme, cleanSeed);
  const raw = JSON.parse(json) as RawWasmKeypair;

  const keypair: InternalWasmKeypair = {
    scheme: raw.scheme,
    classicalPkHex: raw.classical_pk_hex,
    pqPkHex: raw.pq_pk_hex,
    classicalSkHex: raw.classical_sk_hex,
    pqSkHex: raw.pq_sk_hex,
    keyIdHex: raw.key_id_hex,
  };
  if (raw.eth_address !== undefined) {
    keypair.ethAddress = raw.eth_address;
  }
  return keypair;
}

/** Sign a UTF-8/binary payload under `domain` into a `ZEKKO_ENV_V1` `HybridEnvelope`. */
export async function signEnvelope(
  kp: InternalWasmKeypair,
  domain: string,
  payloadBytes: Uint8Array,
): Promise<HybridEnvelope> {
  const runtime = await getRuntime();
  const payloadHex = bytesToHex(payloadBytes);
  const json = runtime.signEnvelope(
    kp.scheme,
    kp.classicalSkHex,
    kp.pqPkHex,
    kp.pqSkHex,
    domain,
    payloadHex,
  );
  return JSON.parse(json) as HybridEnvelope;
}

/** Verify a `ZEKKO_ENV_V1` `HybridEnvelope` inside Snap WASM. */
export async function verifyEnvelope(envelope: HybridEnvelope): Promise<boolean> {
  const runtime = await getRuntime();
  return runtime.verifyEnvelope(JSON.stringify(envelope));
}
