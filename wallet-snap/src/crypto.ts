import { SLIP10Node } from '@metamask/key-tree';
import { blake3 } from '@noble/hashes/blake3';
import nacl from 'tweetnacl';

// BIP-44 coin type for Zekko (unregistered — using a high random number to avoid collisions)
const ZEKKO_COIN_TYPE = 1409;

// Derivation path: m/44'/1409'/0'/0/0
const DERIVATION_PATH = ['m', `44'`, `${ZEKKO_COIN_TYPE}'`, `0'`, `0'`, `0'`];

/**
 * Derive the Zekko account (ed25519 keypair + blake3 address) from a BIP32 entropy node.
 */
export async function deriveAccount(node: SLIP10Node): Promise<{
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  address: string;
}> {
  // Derive the leaf node at m/44'/1409'/0'/0/0
  const child = await node.derive(DERIVATION_PATH.slice(1) as unknown as Parameters<typeof node.derive>[0]);

  // ed25519 secret key is 64 bytes (32 seed + 32 pubkey) in tweetnacl,
  // but the BIP32 entropy gives us 32 bytes of private key material.
  // We use the first 32 bytes as the seed and let tweetnacl generate the full keypair.
  const seed = hexToBytes(child.privateKey!.slice(2));
  const keypair = nacl.sign.keyPair.fromSeed(seed);

  // Zekko address = first 20 bytes of blake3(publicKey), hex-encoded
  const hash = blake3(keypair.publicKey);
  const address = bytesToHex(hash.slice(0, 20));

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

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
