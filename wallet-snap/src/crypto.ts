import { SLIP10Node } from '@metamask/key-tree';
import { blake3 } from '@noble/hashes/blake3';
import nacl from 'tweetnacl';

const BECH32M_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32M_CONST = 0x2bc830a3;

/**
 * Derive the Zekko account (ed25519 keypair + blake3 address) from a BIP32 entropy node.
 */
export async function deriveAccount(node: SLIP10Node): Promise<{
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  address: string;
}> {
  // ed25519 secret key is 64 bytes (32 seed + 32 pubkey) in tweetnacl,
  // but the BIP32 entropy gives us 32 bytes of private key material.
  // We use the first 32 bytes as the seed and let tweetnacl generate the full keypair.
  const seed = hexToBytes(node.privateKey!.slice(2));
  const keypair = nacl.sign.keyPair.fromSeed(seed);

  // Zekko address = full 32-byte blake3(publicKey), bech32m HRP `zk`.
  const hash = blake3(keypair.publicKey);
  const address = encodeBech32m('zk', hash);

  return {
    privateKey: keypair.secretKey,
    publicKey: keypair.publicKey,
    address,
  };
}

/**
 * Sign a message (32-byte tx hash) with the ed25519 private key.
 */
export function signMessage(privateKey: Uint8Array, message: Uint8Array): Uint8Array {
  return nacl.sign.detached(message, privateKey);
}

/**
 * Verify an ed25519 signature.
 */
export function verifySignature(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean {
  return nacl.sign.detached.verify(message, signature, publicKey);
}

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

function hexToBytes(hex: string): Uint8Array {
  const len = hex.length;
  const arr = new Uint8Array(len / 2);
  for (let i = 0; i < len; i += 2) {
    arr[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return arr;
}

function encodeBech32m(hrp: string, bytes: Uint8Array): string {
  const data = convertBits(bytes, 8, 5, true);
  const checksum = createChecksum(hrp, data);
  const combined = [...data, ...checksum];
  return `${hrp}1${combined.map((v) => BECH32M_CHARSET[v]).join('')}`;
}

function convertBits(bytes: Uint8Array, fromBits: number, toBits: number, pad: boolean): number[] {
  let acc = 0;
  let bits = 0;
  const ret: number[] = [];
  const maxv = (1 << toBits) - 1;
  for (const value of bytes) {
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      ret.push((acc >> bits) & maxv);
    }
  }
  if (pad && bits > 0) {
    ret.push((acc << (toBits - bits)) & maxv);
  }
  return ret;
}

function createChecksum(hrp: string, data: number[]): number[] {
  const values = [...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0];
  const polymod = bech32Polymod(values) ^ BECH32M_CONST;
  const ret: number[] = [];
  for (let p = 0; p < 6; p += 1) {
    ret.push((polymod >> (5 * (5 - p))) & 31);
  }
  return ret;
}

function hrpExpand(hrp: string): number[] {
  const high = Array.from(hrp).map((c) => c.charCodeAt(0) >> 5);
  const low = Array.from(hrp).map((c) => c.charCodeAt(0) & 31);
  return [...high, 0, ...low];
}

function bech32Polymod(values: number[]): number {
  const generator = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const value of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i += 1) {
      if ((top >> i) & 1) {
        chk ^= generator[i];
      }
    }
  }
  return chk;
}
