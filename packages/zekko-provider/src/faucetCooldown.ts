// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Per-(rpcUrl, address) faucet cooldown persistence for honest HTTP 429 UX.
 */

import type { RateLimitScope } from './types.js';

export const FAUCET_COOLDOWN_KEY_PREFIX = 'zekko_faucet_cd_v1'; // gitleaks:allow

/** Minimal storage contract compatible with `window.localStorage` and memory mocks. */
export interface CooldownStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Persisted faucet cooldown entry. */
export interface FaucetCooldownEntry {
  readonly expiresAtMs: number;
  readonly scope: RateLimitScope | null;
}

function normalizeCooldownRpc(rpcUrl: string): string {
  return rpcUrl.trim().replace(/\/+$/, '');
}

function normalizeCooldownAddress(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * Build the canonical `localStorage` key:
 * `zekko_faucet_cd_v1:{rpcUrl}:{address}`.
 */
export function getFaucetCooldownKey(rpcUrl: string, address: string): string {
  return `${FAUCET_COOLDOWN_KEY_PREFIX}:${normalizeCooldownRpc(rpcUrl)}:${normalizeCooldownAddress(address)}`;
}

/**
 * Read a persisted cooldown for `(rpcUrl, address)`.
 * Returns `null` (and deletes the key) if missing, malformed, or expired.
 */
export function readFaucetCooldown(
  storage: CooldownStorageLike | null | undefined,
  rpcUrl: string,
  address: string,
  nowMs: number = Date.now()
): FaucetCooldownEntry | null {
  if (!storage || !rpcUrl.trim() || !address.trim()) {
    return null;
  }
  const key = getFaucetCooldownKey(rpcUrl, address);
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) {
    return null;
  }

  let parsed: FaucetCooldownEntry | null = null;
  try {
    const candidate = JSON.parse(raw) as unknown;
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      parsed = { expiresAtMs: candidate, scope: null };
    } else if (candidate !== null && typeof candidate === 'object') {
      const obj = candidate as { expiresAtMs?: unknown; scope?: unknown };
      if (typeof obj.expiresAtMs === 'number' && Number.isFinite(obj.expiresAtMs)) {
        const scope: RateLimitScope | null =
          obj.scope === 'address' || obj.scope === 'ip' ? obj.scope : null;
        parsed = { expiresAtMs: obj.expiresAtMs, scope };
      }
    }
  } catch {
    parsed = null;
  }

  if (!parsed || parsed.expiresAtMs <= nowMs) {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore storage removal errors
    }
    return null;
  }
  return parsed;
}

/**
 * Persist a faucet cooldown window for `(rpcUrl, address)`.
 */
export function writeFaucetCooldown(
  storage: CooldownStorageLike | null | undefined,
  rpcUrl: string,
  address: string,
  retryAfterSecs: number,
  scope?: RateLimitScope,
  nowMs: number = Date.now()
): FaucetCooldownEntry {
  const safeSecs =
    Number.isFinite(retryAfterSecs) && retryAfterSecs > 0
      ? Math.ceil(retryAfterSecs)
      : 60;
  const entry: FaucetCooldownEntry = {
    expiresAtMs: nowMs + safeSecs * 1000,
    scope: scope ?? null,
  };
  if (storage && rpcUrl.trim() && address.trim()) {
    const key = getFaucetCooldownKey(rpcUrl, address);
    try {
      storage.setItem(key, JSON.stringify(entry));
    } catch {
      // Ignore storage quota/access restrictions
    }
  }
  return entry;
}

/**
 * Remove any persisted faucet cooldown for `(rpcUrl, address)`.
 */
export function clearFaucetCooldown(
  storage: CooldownStorageLike | null | undefined,
  rpcUrl: string,
  address: string
): void {
  if (!storage || !rpcUrl.trim() || !address.trim()) {
    return;
  }
  const key = getFaucetCooldownKey(rpcUrl, address);
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage access restrictions
  }
}

/** Return remaining whole seconds until cooldown expiry (0 when expired). */
export function getCooldownRemainingSecs(
  entry: FaucetCooldownEntry | null,
  nowMs: number = Date.now()
): number {
  if (!entry) return 0;
  const remaining = Math.ceil((entry.expiresAtMs - nowMs) / 1000);
  return remaining > 0 ? remaining : 0;
}
