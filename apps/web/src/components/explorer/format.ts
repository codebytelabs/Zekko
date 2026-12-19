// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  ZekkoRpcError,
  formatAssetAmount,
  isValidZkAddress,
  type AddressSummary,
  type TestnetAsset,
  type TxRecord,
} from '@zekko/provider';

const KNOWN_ASSETS = new Set<string>(['tZKO', 'tUSDC', 'tWBTC']);

export type SearchDetection =
  | { kind: 'block'; value: string; href: string; label: string }
  | { kind: 'tx'; value: string; href: string; label: string }
  | { kind: 'address'; value: string; href: string; label: string }
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string };

/** Classify a universal explorer search query into block, tx, or zk1 address route. */
export function detectSearchTarget(rawInput: string): SearchDetection {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return { kind: 'empty' };
  }

  if (/^\d+$/.test(trimmed)) {
    const height = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(height) || height < 0) {
      return {
        kind: 'invalid',
        message: 'Block height exceeds safe integer range.',
      };
    }
    return {
      kind: 'block',
      value: String(height),
      href: `/explorer/block/${height}`,
      label: `Block #${height.toLocaleString()}`,
    };
  }

  const txMatch = trimmed.match(/^(?:0x)?([0-9a-fA-F]{64})$/);
  if (txMatch?.[1]) {
    const normalized = txMatch[1].toLowerCase();
    return {
      kind: 'tx',
      value: normalized,
      href: `/explorer/tx/${normalized}`,
      label: `Transaction ${formatHash(normalized, 8, 6)}`,
    };
  }

  if (trimmed.toLowerCase().startsWith('zk1')) {
    if (isValidZkAddress(trimmed)) {
      const normalized = trimmed.toLowerCase();
      return {
        kind: 'address',
        value: normalized,
        href: `/explorer/address/${encodeURIComponent(normalized)}`,
        label: `Address ${formatHash(normalized, 8, 6)}`,
      };
    }
    const hasLower = /[a-z]/.test(trimmed);
    const hasUpper = /[A-Z]/.test(trimmed);
    if (hasLower && hasUpper) {
      return {
        kind: 'invalid',
        message: 'Mixed-case Bech32m addresses are invalid. Use all lowercase or all uppercase zk1... format.',
      };
    }
    return {
      kind: 'invalid',
      message: 'Invalid zk1 Bech32m address checksum or length.',
    };
  }

  return {
    kind: 'invalid',
    message:
      'Enter a numeric block height, a 64-character hex transaction ID, or a valid zk1... address.',
  };
}

/** Truncate hashes and addresses cleanly while keeping prefix and suffix visible. */
export function formatHash(value: string, head = 10, tail = 8): string {
  const clean = value.trim();
  if (clean.length <= head + tail + 3) {
    return clean;
  }
  return `${clean.slice(0, head)}...${clean.slice(-tail)}`;
}

/** Format a Unix timestamp (seconds) into concise UTC date/time. */
export function formatTimestampUtc(unixSecs: number): string {
  if (!Number.isFinite(unixSecs) || unixSecs <= 0) {
    return 'Genesis';
  }
  const date = new Date(unixSecs * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const mins = String(date.getUTCMinutes()).padStart(2, '0');
  const secs = String(date.getUTCSeconds()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${mins}:${secs} UTC`;
}

/** Format a Unix timestamp (seconds) as a compact relative age string. */
export function formatRelativeAge(unixSecs: number, nowMs: number): string {
  if (!Number.isFinite(unixSecs) || unixSecs <= 0) {
    return 'Genesis';
  }
  const diffSecs = Math.max(0, Math.floor(nowMs / 1000 - unixSecs));
  if (diffSecs < 5) return 'just now';
  if (diffSecs < 60) return `${diffSecs}s ago`;
  const mins = Math.floor(diffSecs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/** Safely format base-unit integer strings for known testnet assets without float math. */
export function formatAssetSafe(
  baseUnits: string | undefined,
  asset: string,
  maxFractionDigits = 6
): string {
  if (baseUnits === undefined || baseUnits.trim().length === 0) {
    return `0 ${asset}`;
  }
  if (!KNOWN_ASSETS.has(asset)) {
    return `${baseUnits} ${asset}`;
  }
  try {
    const formatted = formatAssetAmount(
      baseUnits,
      asset as TestnetAsset,
      maxFractionDigits
    );
    return `${addGrouping(formatted)} ${asset}`;
  } catch {
    return `${baseUnits} ${asset}`;
  }
}

/** Add thousands separators to the integer part of a decimal string. */
export function addGrouping(decimalStr: string): string {
  const parts = decimalStr.split('.');
  const intPart = parts[0] ?? '0';
  const fracPart = parts[1];
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fracPart !== undefined && fracPart.length > 0
    ? `${grouped}.${fracPart}`
    : grouped;
}

/** Format total issued supply against the 21T ZKO cap. */
export function formatSupplyCapSummary(
  totalIssuedZek: string,
  maxSupplyZek: string
): { issuedLabel: string; capLabel: string } {
  try {
    const issued = addGrouping(formatAssetAmount(totalIssuedZek, 18, 2));
    const maxWhole = BigInt(maxSupplyZek) / 10n ** 18n;
    const trillions = maxWhole / 1_000_000_000_000n;
    const capLabel =
      trillions > 0n
        ? `${trillions.toString()}T ZKO`
        : `${addGrouping(maxWhole.toString())} ZKO`;
    return { issuedLabel: `${issued} tZKO`, capLabel };
  } catch {
    return { issuedLabel: 'Unavailable', capLabel: '21T ZKO' };
  }
}

/** Return a readable display label for a cryptographic signature scheme id. */
export function formatSchemeName(scheme: string): string {
  switch (scheme) {
    case 'hybrid-ed25519-mldsa65':
      return 'HybridEd25519MlDsa65';
    case 'hybrid-secp256k1-mldsa65':
      return 'HybridSecp256k1MlDsa65';
    case 'hybrid-ed25519-mldsa87':
      return 'HybridEd25519MlDsa87';
    case 'hybrid-secp256k1-mldsa87':
      return 'HybridSecp256k1MlDsa87';
    case 'mldsa-65':
      return 'ML-DSA-65 (FIPS 204)';
    case 'mldsa-87':
      return 'ML-DSA-87 (FIPS 204)';
    case 'mldsa-44':
      return 'ML-DSA-44 (FIPS 204)';
    case 'ed25519':
      return 'Ed25519';
    case 'secp256k1-ecdsa':
      return 'secp256k1 ECDSA';
    default:
      return scheme;
  }
}

/** Convert a byte array to lowercase hex. */
export function bytesToHex(bytes: readonly number[], maxBytes?: number): string {
  const slice = maxBytes !== undefined ? bytes.slice(0, maxBytes) : bytes;
  let out = '';
  for (let i = 0; i < slice.length; i++) {
    const b = slice[i];
    if (b !== undefined) {
      out += b.toString(16).padStart(2, '0');
    }
  }
  return maxBytes !== undefined && bytes.length > maxBytes ? `${out}...` : out;
}

/** Compute SHA-256 hex digest over concatenated classical and PQ public keys in the browser. */
export async function computePublicKeyFingerprint(
  classicalPk: readonly number[],
  pqPk: readonly number[]
): Promise<string> {
  const combined = new Uint8Array(classicalPk.length + pqPk.length);
  for (let i = 0; i < classicalPk.length; i++) {
    combined[i] = classicalPk[i] ?? 0;
  }
  for (let i = 0; i < pqPk.length; i++) {
    combined[classicalPk.length + i] = pqPk[i] ?? 0;
  }

  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', combined);
    const bytes = Array.from(new Uint8Array(digest));
    return bytesToHex(bytes);
  }

  return bytesToHex(Array.from(combined.slice(0, 32)));
}

/** Check whether an identifier represents a clickable zk1... account address. */
export function isLinkableAddress(addr: string): boolean {
  return addr.trim().toLowerCase().startsWith('zk1') && addr.trim().length > 10;
}

/** Check whether a decimal integer base-unit string represents zero. */
export function isZeroBaseUnits(value: string | undefined): boolean {
  if (value === undefined) return true;
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  try {
    return BigInt(trimmed) === 0n;
  } catch {
    return false;
  }
}

/** Return true when an error represents an HTTP 404 Not Found response from the RPC node. */
export function isHttpNotFoundError(err: unknown): boolean {
  if (err instanceof ZekkoRpcError) {
    return err.status === 404;
  }
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    if (status === 404) return true;
  }
  return false;
}

/** Structural extension matching the frozen F01/F02/F03 address contract. */
export type AddressSummaryWithPending = AddressSummary & {
  pending_txs?: TxRecord[];
  pending_count?: number;
};

/** Extract pending transactions for an address, deduplicated against confirmed txs. */
export function getAddressPendingTxs(summary: AddressSummary): TxRecord[] {
  const extended = summary as AddressSummaryWithPending;
  const rawPending = Array.isArray(extended.pending_txs) ? extended.pending_txs : [];
  const confirmedIds = new Set(summary.txs.map((tx) => tx.tx_id.toLowerCase()));
  const seen = new Set<string>();
  const unique: TxRecord[] = [];
  for (const tx of rawPending) {
    const id = tx.tx_id.toLowerCase();
    if (confirmedIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    unique.push({ ...tx, status: 'pending' });
  }
  return unique.sort((a, b) => b.timestamp_unix - a.timestamp_unix);
}

/**
 * Merge and sort transactions for the explorer home feed:
 * - Deduplicates by `tx_id`, preferring `confirmed` over `pending`
 * - Places `pending` rows first (newest timestamp first)
 * - Places `confirmed` rows next (highest block height, then newest timestamp)
 */
export function mergeLatestTxs(txs: readonly TxRecord[], limit: number): TxRecord[] {
  const byId = new Map<string, TxRecord>();
  for (const tx of txs) {
    const id = tx.tx_id.toLowerCase();
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, tx);
      continue;
    }
    const existingConfirmed = existing.status.toLowerCase() === 'confirmed';
    const nextConfirmed = tx.status.toLowerCase() === 'confirmed';
    if (nextConfirmed && !existingConfirmed) {
      byId.set(id, tx);
    } else if (nextConfirmed === existingConfirmed && tx.timestamp_unix >= existing.timestamp_unix) {
      byId.set(id, tx);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => {
      const aPending = a.status.toLowerCase() !== 'confirmed';
      const bPending = b.status.toLowerCase() !== 'confirmed';
      if (aPending !== bPending) return aPending ? -1 : 1;
      if (!aPending && !bPending) {
        const aHeight = a.block_height ?? -1;
        const bHeight = b.block_height ?? -1;
        if (aHeight !== bHeight) return bHeight - aHeight;
      }
      return b.timestamp_unix - a.timestamp_unix;
    })
    .slice(0, limit);
}
