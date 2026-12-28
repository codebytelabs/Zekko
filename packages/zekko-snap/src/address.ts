// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Canonical BIP-350 Bech32m `zk1...` address encoding and validation.
 * Matches `packages/zekko-provider/src/address.ts` and Rust
 * `zekko_types::Address(key_id).to_bech32m()` byte-for-byte.
 */

/** Human-readable part for Zekko Bech32m addresses (`zk1...`). */
export const ZEKKO_ADDRESS_HRP = 'zk';

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32M_CONST = 0x2bc830a3;
const BECH32_GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3] as const;

const CHARSET_REV: ReadonlyMap<string, number> = new Map(
  BECH32_CHARSET.split('').map((ch, idx) => [ch, idx]),
);

function polymod(values: readonly number[]): number {
  let chk = 1;
  for (let p = 0; p < values.length; p++) {
    const v = values[p] ?? 0;
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) {
        chk ^= BECH32_GENERATOR[i] ?? 0;
      }
    }
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const ret: number[] = [];
  for (let i = 0; i < hrp.length; i++) {
    ret.push(hrp.charCodeAt(i) >>> 5);
  }
  ret.push(0);
  for (let i = 0; i < hrp.length; i++) {
    ret.push(hrp.charCodeAt(i) & 31);
  }
  return ret;
}

function createChecksum(hrp: string, data: readonly number[]): number[] {
  const values = [...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0];
  const mod = polymod(values) ^ BECH32M_CONST;
  const ret: number[] = [];
  for (let i = 0; i < 6; i++) {
    ret.push((mod >>> (5 * (5 - i))) & 31);
  }
  return ret;
}

function verifyChecksum(hrp: string, data: readonly number[]): boolean {
  return polymod([...hrpExpand(hrp), ...data]) === BECH32M_CONST;
}

function convertBits(
  data: readonly number[] | Uint8Array,
  fromBits: number,
  toBits: number,
  pad: boolean,
): number[] {
  let acc = 0;
  let bits = 0;
  const ret: number[] = [];
  const maxv = (1 << toBits) - 1;
  const maxAcc = (1 << (fromBits + toBits - 1)) - 1;

  for (let i = 0; i < data.length; i++) {
    const value = data[i];
    if (value === undefined || value < 0 || value >> fromBits !== 0) {
      throw new Error('Bech32m bit conversion encountered out-of-range value');
    }
    acc = ((acc << fromBits) | value) & maxAcc;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      ret.push((acc >>> bits) & maxv);
    }
  }

  if (pad) {
    if (bits > 0) {
      ret.push((acc << (toBits - bits)) & maxv);
    }
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    throw new Error('Bech32m invalid padding bits');
  }

  return ret;
}

function normalizeHrp(hrp: string): string {
  if (hrp.length === 0 || hrp.length > 83) {
    throw new Error('Invalid Bech32m HRP length');
  }
  const lower = hrp.toLowerCase();
  for (let i = 0; i < lower.length; i++) {
    const code = lower.charCodeAt(i);
    if (code < 33 || code > 126) {
      throw new Error('Invalid Bech32m HRP character');
    }
  }
  return lower;
}

/** Encode arbitrary payload bytes as BIP-350 Bech32m with the given HRP. */
export function encodeBech32m(hrp: string, bytes: Uint8Array): string {
  const normHrp = normalizeHrp(hrp);
  const words = convertBits(bytes, 8, 5, true);
  const checksum = createChecksum(normHrp, words);
  const combined = [...words, ...checksum];
  if (normHrp.length + 1 + combined.length > 90) {
    throw new Error('Bech32m encoded string exceeds 90 characters');
  }
  let out = `${normHrp}1`;
  for (const w of combined) {
    const ch = BECH32_CHARSET[w];
    if (ch === undefined) {
      throw new Error('Bech32m encoding internal error');
    }
    out += ch;
  }
  return out;
}

/** Decode and strictly verify a BIP-350 Bech32m string (rejects BIP-173 Bech32 v1 and mixed case). */
export function decodeBech32m(encoded: string): { hrp: string; bytes: Uint8Array } {
  const trimmed = encoded.trim();
  if (trimmed.length < 8 || trimmed.length > 90) {
    throw new Error('Invalid Bech32m length');
  }
  let hasLower = false;
  let hasUpper = false;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 33 || code > 126) {
      throw new Error('Invalid Bech32m character');
    }
    if (code >= 97 && code <= 122) hasLower = true;
    if (code >= 65 && code <= 90) hasUpper = true;
  }
  if (hasLower && hasUpper) {
    throw new Error('Mixed case is forbidden in Bech32m');
  }

  const lower = trimmed.toLowerCase();
  const sep = lower.lastIndexOf('1');
  if (sep < 1 || sep + 7 > lower.length) {
    throw new Error('Invalid Bech32m separator position');
  }

  const hrp = lower.slice(0, sep);
  const dataPart = lower.slice(sep + 1);
  const data: number[] = [];
  for (let i = 0; i < dataPart.length; i++) {
    const ch = dataPart.charAt(i);
    const val = CHARSET_REV.get(ch);
    if (val === undefined) {
      throw new Error(`Invalid Bech32m data character: ${ch}`);
    }
    data.push(val);
  }

  if (!verifyChecksum(hrp, data)) {
    throw new Error('Invalid Bech32m checksum');
  }

  const payloadWords = data.slice(0, -6);
  const decodedBytes = convertBits(payloadWords, 5, 8, false);
  return {
    hrp,
    bytes: Uint8Array.from(decodedBytes),
  };
}

/**
 * Derive canonical `zk1...` Bech32m address from a 32-byte (64-char hex) key ID.
 * Produces byte-for-byte identical output to `packages/zekko-provider/src/address.ts`.
 */
export function keyIdHexToZkAddress(keyIdHex: string): string {
  const trimmed = keyIdHex.trim();
  const clean =
    trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error(`Invalid keyIdHex: expected 64 hex characters, got length ${clean.length}`);
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return encodeBech32m(ZEKKO_ADDRESS_HRP, bytes);
}

/** Decode a canonical `zk1...` Bech32m address into its 64-char lowercase `keyIdHex`. */
export function zkAddressToKeyIdHex(address: string): string {
  const { hrp, bytes } = decodeBech32m(address);
  if (hrp !== ZEKKO_ADDRESS_HRP) {
    throw new Error(`Invalid HRP: expected "${ZEKKO_ADDRESS_HRP}", got "${hrp}"`);
  }
  if (bytes.length !== 32) {
    throw new Error(`Invalid address payload length: expected 32 bytes, got ${bytes.length}`);
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b !== undefined) {
      hex += b.toString(16).padStart(2, '0');
    }
  }
  return hex;
}
