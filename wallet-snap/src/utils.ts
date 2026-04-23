/**
 * Hex <-> Uint8Array conversions for use inside the MetaMask Snap sandbox.
 * Buffer is not available in SES, so we use pure JS helpers.
 */

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, '');
  const len = clean.length;
  if (len % 2 !== 0) throw new Error('Invalid hex string length');
  const arr = new Uint8Array(len / 2);
  for (let i = 0; i < len; i += 2) {
    arr[i / 2] = parseInt(clean.substring(i, i + 2), 16);
  }
  return arr;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
