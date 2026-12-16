// SPDX-License-Identifier: MIT OR Apache-2.0
/** BIP-173 / BIP-350 bech32 charset (excludes 1, b, i, o). */
export const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

const ADDR_RE = new RegExp(`^zk1[${BECH32_CHARSET}]{58}$`, 'i');

/** Strict shape check for canonical zk1 bech32m addresses (32-byte payload). */
export function isValidZk1Address(addr: string): boolean {
  return ADDR_RE.test(addr.trim());
}

export function shortenAddress(addr: string, head = 10, tail = 8): string {
  if (addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}
