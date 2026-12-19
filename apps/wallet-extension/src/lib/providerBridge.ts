// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Least-privilege origin allowlist, strict postMessage schema validation,
 * and human-readable payload parser for the `window.zekko` dApp bridge.
 */

import type { ZekkoRpcMethod } from '@zekko/provider';

export const PROVIDER_MESSAGE_FLAG = '__zekkoProvider' as const;
export const MAX_PAYLOAD_UTF8_BYTES = 65_536;
export const MAX_DOMAIN_LENGTH = 128;

export const ALLOWED_PROVIDER_METHODS: readonly ZekkoRpcMethod[] = [
  'zekko_requestAccounts',
  'zekko_accounts',
  'zekko_chainId',
  'zekko_signEnvelope',
  'zekko_switchRpc',
];

export interface SignEnvelopeParams {
  domain: string;
  payloadUtf8: string;
}

export interface SwitchRpcParams {
  rpcUrl: string;
}

export type ValidatedProviderRequest =
  | { id: string; method: 'zekko_requestAccounts' }
  | { id: string; method: 'zekko_accounts' }
  | { id: string; method: 'zekko_chainId' }
  | { id: string; method: 'zekko_signEnvelope'; params: SignEnvelopeParams }
  | { id: string; method: 'zekko_switchRpc'; params: SwitchRpcParams };

export type ValidationResult =
  | { ok: true; request: ValidatedProviderRequest }
  | { ok: false; id?: string; error: string };

export interface ParsedPayloadPreview {
  kind: 'transfer' | 'swap' | 'json' | 'raw';
  summaryLines: Array<{ label: string; value: string }>;
  rawText: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function hasValidSubdomainLabel(hostname: string, suffix: string): boolean {
  if (!hostname.endsWith(suffix)) return false;
  const prefix = hostname.slice(0, hostname.length - suffix.length);
  if (prefix.length === 0) return false;
  return prefix.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
}

/**
 * Strictly enforce the explicit Zekko dApp origin allowlist:
 * - `https://zekko.network`
 * - `https://*.zekko.network`
 * - `https://*.vercel.app`
 * - `http://127.0.0.1` (any port)
 * - `http://localhost` (any port)
 */
export function isAllowedDappOrigin(origin: string): boolean {
  if (typeof origin !== 'string' || !origin || origin === 'null') {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.origin !== origin || parsed.username || parsed.password) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'https:') {
    return (
      host === 'zekko.network' ||
      hasValidSubdomainLabel(host, '.zekko.network') ||
      hasValidSubdomainLabel(host, '.vercel.app')
    );
  }
  if (parsed.protocol === 'http:') {
    return host === '127.0.0.1' || host === 'localhost';
  }
  return false;
}

/** Validate an RPC target URL for `zekko_switchRpc` (HTTPS anywhere or HTTP on localhost). */
export function isValidRpcSwitchUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 512) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.protocol === 'https:') {
    return Boolean(parsed.hostname);
  }
  if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost';
  }
  return false;
}

/** Check whether an incoming `window.postMessage` payload is targeted at the inpage-to-content bridge. */
export function isInpageBridgeMessage(raw: unknown): boolean {
  return (
    isPlainObject(raw) &&
    raw[PROVIDER_MESSAGE_FLAG] === true &&
    raw.direction === 'inpage-to-content'
  );
}

/** Strictly validate an incoming provider request schema and bound payload size. */
export function validateProviderRequest(raw: unknown): ValidationResult {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Provider request must be a plain object' };
  }
  if (raw[PROVIDER_MESSAGE_FLAG] !== true || raw.direction !== 'inpage-to-content') {
    return { ok: false, error: 'Invalid provider bridge envelope' };
  }
  const id = raw.id;
  if (typeof id !== 'string' || id.length < 1 || id.length > 128) {
    return { ok: false, error: 'Invalid provider request id' };
  }
  const method = raw.method;
  if (
    typeof method !== 'string' ||
    !(ALLOWED_PROVIDER_METHODS as readonly string[]).includes(method)
  ) {
    return { ok: false, id, error: `Unsupported provider method: ${String(method)}` };
  }

  if (
    method === 'zekko_requestAccounts' ||
    method === 'zekko_accounts' ||
    method === 'zekko_chainId'
  ) {
    return { ok: true, request: { id, method } };
  }

  if (method === 'zekko_signEnvelope') {
    const params = raw.params;
    if (!isPlainObject(params)) {
      return { ok: false, id, error: 'zekko_signEnvelope requires { domain, payloadUtf8 } params' };
    }
    const domain = params.domain;
    const payloadUtf8 = params.payloadUtf8;
    if (
      typeof domain !== 'string' ||
      domain.trim().length === 0 ||
      domain.length > MAX_DOMAIN_LENGTH
    ) {
      return { ok: false, id, error: 'Invalid signing domain separator' };
    }
    if (typeof payloadUtf8 !== 'string' || payloadUtf8.length === 0) {
      return { ok: false, id, error: 'Signing payloadUtf8 must be a non-empty string' };
    }
    const byteLength = new TextEncoder().encode(payloadUtf8).byteLength;
    if (byteLength > MAX_PAYLOAD_UTF8_BYTES) {
      return {
        ok: false,
        id,
        error: `Signing payload exceeds maximum ${MAX_PAYLOAD_UTF8_BYTES} bytes`,
      };
    }
    return {
      ok: true,
      request: {
        id,
        method: 'zekko_signEnvelope',
        params: { domain: domain.trim(), payloadUtf8 },
      },
    };
  }

  // zekko_switchRpc
  const params = raw.params;
  if (!isPlainObject(params) || typeof params.rpcUrl !== 'string') {
    return { ok: false, id, error: 'zekko_switchRpc requires { rpcUrl } params' };
  }
  if (!isValidRpcSwitchUrl(params.rpcUrl)) {
    return {
      ok: false,
      id,
      error: 'Invalid RPC URL: must be HTTPS or localhost HTTP',
    };
  }
  return {
    ok: true,
    request: {
      id,
      method: 'zekko_switchRpc',
      params: { rpcUrl: params.rpcUrl.trim().replace(/\/+$/, '') },
    },
  };
}

/** Parse a UTF-8 signing payload into a human-readable summary for the ApprovalModal. */
export function parseHumanReadablePayload(
  domain: string,
  payloadUtf8: string
): ParsedPayloadPreview {
  try {
    const parsed: unknown = JSON.parse(payloadUtf8);
    if (isPlainObject(parsed)) {
      if (
        typeof parsed.to === 'string' &&
        typeof parsed.amount === 'string' &&
        typeof parsed.from === 'string'
      ) {
        return {
          kind: 'transfer',
          summaryLines: [
            { label: 'Action', value: 'Transfer Intent' },
            { label: 'Chain', value: String(parsed.chain_id ?? 'zekko-testnet-1') },
            { label: 'From', value: parsed.from },
            { label: 'To', value: parsed.to },
            { label: 'Asset', value: String(parsed.asset ?? 'tZKO') },
            { label: 'Amount (base)', value: parsed.amount },
            { label: 'Fee (zek)', value: String(parsed.fee_zek ?? '-') },
            { label: 'Nonce', value: String(parsed.nonce ?? '-') },
          ],
          rawText: JSON.stringify(parsed, null, 2),
        };
      }
      if (
        typeof parsed.pool_id === 'string' &&
        typeof parsed.token_in === 'string' &&
        typeof parsed.amount_in === 'string'
      ) {
        return {
          kind: 'swap',
          summaryLines: [
            { label: 'Action', value: 'AMM Swap Intent' },
            { label: 'Chain', value: String(parsed.chain_id ?? 'zekko-testnet-1') },
            { label: 'Pool', value: parsed.pool_id },
            { label: 'Token In', value: parsed.token_in },
            { label: 'Amount In (base)', value: parsed.amount_in },
            { label: 'Min Out (base)', value: String(parsed.min_amount_out ?? '0') },
            { label: 'Fee (zek)', value: String(parsed.fee_zek ?? '-') },
            { label: 'Nonce', value: String(parsed.nonce ?? '-') },
          ],
          rawText: JSON.stringify(parsed, null, 2),
        };
      }
      return {
        kind: 'json',
        summaryLines: Object.entries(parsed)
          .slice(0, 8)
          .map(([k, v]) => ({
            label: k,
            value: typeof v === 'string' ? v : JSON.stringify(v),
          })),
        rawText: JSON.stringify(parsed, null, 2),
      };
    }
  } catch {
    // Non-JSON raw UTF-8 payload
  }

  return {
    kind: 'raw',
    summaryLines: [
      { label: 'Domain', value: domain },
      { label: 'Payload Bytes', value: String(new TextEncoder().encode(payloadUtf8).byteLength) },
    ],
    rawText: payloadUtf8,
  };
}
