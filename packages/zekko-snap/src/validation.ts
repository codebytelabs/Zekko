// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Strict input validators and safe human-readable payload parser for Snap RPC handlers.
 * All user/dApp inputs are validated before triggering confirmation dialogs or WASM calls.
 */

import {
  ASSET_DECIMALS,
  DEFAULT_HYBRID_SCHEME,
  MAX_CHAIN_ID_LEN,
  MAX_CHAIN_NAME_LEN,
  MAX_DOMAIN_LEN,
  MAX_PAYLOAD_BYTES,
  MAX_URL_LEN,
  SUPPORTED_HYBRID_SCHEMES,
  ZEKKO_SWAP_DOMAIN,
  ZEKKO_TX_DOMAIN,
  type HybridEnvelope,
  type ParsedPayloadSummary,
  type TestnetHybridScheme,
  type ZekkoNetworkConfig,
} from './types';

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate and normalize a requested post-quantum hybrid scheme. */
export function validateScheme(raw: unknown): TestnetHybridScheme {
  if (raw === undefined || raw === null) {
    return DEFAULT_HYBRID_SCHEME;
  }
  if (typeof raw !== 'string') {
    throw new Error('Invalid scheme: expected a string');
  }
  const normalized = raw.trim().toLowerCase();
  if ((SUPPORTED_HYBRID_SCHEMES as readonly string[]).includes(normalized)) {
    return normalized as TestnetHybridScheme;
  }
  throw new Error(
    `Unsupported scheme "${raw}". Allowed schemes: ${SUPPORTED_HYBRID_SCHEMES.join(', ')}`,
  );
}

/**
 * Strictly validate an RPC or explorer URL.
 * Allows `https://...` everywhere, and `http://localhost` / `http://127.0.0.1` for local dev.
 * Rejects `javascript:`, `file:`, `data:`, embedded credentials, control chars, and invalid URLs.
 */
export function validateUrl(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string') {
    throw new Error(`Invalid ${fieldName}: expected a string URL`);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LEN) {
    throw new Error(`Invalid ${fieldName}: URL must be between 1 and ${MAX_URL_LEN} characters`);
  }
  if (hasControlChars(trimmed)) {
    throw new Error(`Invalid ${fieldName}: URL contains control characters`);
  }

  // Reject dangerous schemes explicitly even before URL parsing (defense in depth).
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith('https://') && !lower.startsWith('http://')) {
    throw new Error(`Invalid ${fieldName}: URL must use https:// (or http://localhost / http://127.0.0.1)`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${fieldName}: malformed URL`);
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`Invalid ${fieldName}: URL must not contain embedded credentials`);
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'https:') {
    if (host.length === 0) {
      throw new Error(`Invalid ${fieldName}: missing hostname`);
    }
    return parsed.toString().replace(/\/$/, '');
  }

  if (parsed.protocol === 'http:') {
    if (host === 'localhost' || host === '127.0.0.1') {
      return parsed.toString().replace(/\/$/, '');
    }
    throw new Error(
      `Invalid ${fieldName}: insecure http:// is only allowed for localhost or 127.0.0.1`,
    );
  }

  throw new Error(`Invalid ${fieldName}: unsupported URL protocol "${parsed.protocol}"`);
}

/** Validate `zekko_addNetwork` parameters. */
export function validateAddNetworkParams(params: unknown): ZekkoNetworkConfig {
  if (!isPlainObject(params)) {
    throw new Error('Invalid params for zekko_addNetwork: expected an object');
  }

  const rawChainId = params.chainId;
  if (typeof rawChainId !== 'string') {
    throw new Error('Invalid chainId: expected a non-empty string');
  }
  const chainId = rawChainId.trim();
  if (chainId.length === 0 || chainId.length > MAX_CHAIN_ID_LEN) {
    throw new Error(`Invalid chainId: must be between 1 and ${MAX_CHAIN_ID_LEN} characters`);
  }
  if (hasControlChars(chainId) || !/^[a-zA-Z0-9._:-]+$/.test(chainId)) {
    throw new Error('Invalid chainId: contains disallowed characters');
  }

  const rawChainName = params.chainName;
  if (typeof rawChainName !== 'string') {
    throw new Error('Invalid chainName: expected a non-empty string');
  }
  const chainName = rawChainName.trim();
  if (chainName.length === 0 || chainName.length > MAX_CHAIN_NAME_LEN) {
    throw new Error(`Invalid chainName: must be between 1 and ${MAX_CHAIN_NAME_LEN} characters`);
  }
  if (hasControlChars(chainName)) {
    throw new Error('Invalid chainName: contains control characters');
  }

  const rpcUrl = validateUrl(params.rpcUrl, 'rpcUrl');

  const config: ZekkoNetworkConfig = {
    chainId,
    chainName,
    rpcUrl,
  };

  if (params.explorerUrl !== undefined && params.explorerUrl !== null && params.explorerUrl !== '') {
    config.explorerUrl = validateUrl(params.explorerUrl, 'explorerUrl');
  }

  return config;
}

/** Validate signing domain separation string. */
export function validateDomain(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Invalid domain: expected a non-empty string');
  }
  const domain = raw.trim();
  if (domain.length === 0 || domain.length > MAX_DOMAIN_LEN) {
    throw new Error(`Invalid domain: must be between 1 and ${MAX_DOMAIN_LEN} characters`);
  }
  if (hasControlChars(domain)) {
    throw new Error('Invalid domain: contains control characters');
  }
  return domain;
}

/** Validate UTF-8 signing payload string and enforce byte length cap. */
export function validatePayload(raw: unknown): { payload: string; bytes: Uint8Array } {
  if (typeof raw !== 'string') {
    throw new Error('Invalid payload: expected a UTF-8 string');
  }
  const bytes = new TextEncoder().encode(raw);
  if (bytes.byteLength > MAX_PAYLOAD_BYTES) {
    throw new Error(
      `Invalid payload: exceeds maximum size of ${MAX_PAYLOAD_BYTES} bytes (got ${bytes.byteLength})`,
    );
  }
  return { payload: raw, bytes };
}

/** Validate `zekko_signEnvelope` parameters. */
export function validateSignEnvelopeParams(params: unknown): {
  domain: string;
  payload: string;
  payloadBytes: Uint8Array;
  scheme: TestnetHybridScheme;
} {
  if (!isPlainObject(params)) {
    throw new Error('Invalid params for zekko_signEnvelope: expected an object');
  }
  const domain = validateDomain(params.domain);
  const { payload, bytes } = validatePayload(params.payload);
  const scheme = validateScheme(params.scheme);
  return { domain, payload, payloadBytes: bytes, scheme };
}

function isByteArray(value: unknown): value is number[] {
  if (!Array.isArray(value)) {
    return false;
  }
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 0 || item > 255) {
      return false;
    }
  }
  return true;
}

/** Validate `zekko_verifyEnvelope` parameters. */
export function validateVerifyEnvelopeParams(params: unknown): HybridEnvelope {
  if (!isPlainObject(params)) {
    throw new Error('Invalid params for zekko_verifyEnvelope: expected an object');
  }
  const env = params.envelope;
  if (!isPlainObject(env)) {
    throw new Error('Invalid envelope: expected a HybridEnvelope object');
  }
  if (typeof env.version !== 'number' || !Number.isInteger(env.version)) {
    throw new Error('Invalid envelope.version: expected an integer');
  }
  if (typeof env.scheme !== 'string' || env.scheme.length === 0) {
    throw new Error('Invalid envelope.scheme: expected a non-empty string');
  }
  if (typeof env.domain !== 'string') {
    throw new Error('Invalid envelope.domain: expected a string');
  }
  if (
    !isByteArray(env.payload) ||
    !isByteArray(env.classical_pk) ||
    !isByteArray(env.pq_pk) ||
    !isByteArray(env.classical_sig) ||
    !isByteArray(env.pq_sig)
  ) {
    throw new Error('Invalid envelope: byte array fields must contain integers 0..255');
  }
  return {
    version: env.version,
    scheme: env.scheme,
    domain: env.domain,
    payload: env.payload,
    classical_pk: env.classical_pk,
    pq_pk: env.pq_pk,
    classical_sig: env.classical_sig,
    pq_sig: env.pq_sig,
  };
}

/** Validate `zekko_getAccount` optional parameters. */
export function validateGetAccountParams(params: unknown): { scheme: TestnetHybridScheme } {
  if (params === undefined || params === null) {
    return { scheme: DEFAULT_HYBRID_SCHEME };
  }
  if (!isPlainObject(params)) {
    throw new Error('Invalid params for zekko_getAccount: expected an object');
  }
  return { scheme: validateScheme(params.scheme) };
}

/** Format integer base units safely using BigInt arithmetic (never floating point). */
function formatBaseUnits(raw: unknown, symbol?: string): string | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'bigint') {
    return undefined;
  }
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    return str;
  }
  const decimals = symbol !== undefined ? ASSET_DECIMALS[symbol] : undefined;
  if (decimals === undefined || decimals === 0) {
    return symbol !== undefined ? `${str} ${symbol}` : str;
  }
  const value = BigInt(str);
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const frac = value % base;
  if (frac === 0n) {
    return `${whole.toString()} ${symbol}`;
  }
  const fracStr = frac.toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${whole.toString()}.${fracStr} ${symbol}`;
}

function truncatePreview(value: string, maxLen = 240): string {
  if (value.length <= maxLen) {
    return value;
  }
  return `${value.slice(0, maxLen)}… (${value.length} chars)`;
}

function stringField(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val);
  }
  return undefined;
}

/**
 * Safely parse a signing payload into a clear human-readable confirmation summary
 * for display inside `snap_dialog`.
 */
export function summarizePayload(domain: string, payload: string): ParsedPayloadSummary {
  const rawPreview = truncatePreview(payload.length > 0 ? payload : '(empty payload)');

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return { action: 'Message', rawPreview };
  }

  if (!isPlainObject(parsed)) {
    return { action: 'Message', rawPreview };
  }

  const chainId = stringField(parsed, 'chain_id');
  const nonceValue = stringField(parsed, 'nonce');
  const feeRaw = stringField(parsed, 'fee_zek');
  const feeValue = feeRaw !== undefined ? formatBaseUnits(feeRaw, 'ZKO') : undefined;

  const hasSwapFields =
    domain === ZEKKO_SWAP_DOMAIN ||
    parsed.pool_id !== undefined ||
    parsed.token_in !== undefined ||
    parsed.amount_in !== undefined;

  if (hasSwapFields) {
    const tokenIn = stringField(parsed, 'token_in');
    const amountInRaw = stringField(parsed, 'amount_in');
    const minOutRaw = stringField(parsed, 'min_amount_out');
    const poolId = stringField(parsed, 'pool_id');

    const summary: ParsedPayloadSummary = {
      action: 'Swap',
      rawPreview,
    };
    if (chainId !== undefined) summary.chainId = chainId;
    if (poolId !== undefined) {
      summary.targetLabel = 'Pool';
      summary.targetValue = poolId;
    }
    if (amountInRaw !== undefined) {
      summary.amountLabel = 'Amount In';
      const formatted = formatBaseUnits(amountInRaw, tokenIn);
      summary.amountValue =
        minOutRaw !== undefined
          ? `${formatted ?? amountInRaw} (min out: ${minOutRaw})`
          : (formatted ?? amountInRaw);
    }
    if (feeValue !== undefined) summary.feeValue = feeValue;
    if (nonceValue !== undefined) summary.nonceValue = nonceValue;
    return summary;
  }

  const hasTransferFields =
    domain === ZEKKO_TX_DOMAIN ||
    parsed.to !== undefined ||
    parsed.amount !== undefined ||
    parsed.asset !== undefined;

  if (hasTransferFields) {
    const asset = stringField(parsed, 'asset');
    const recipient = stringField(parsed, 'to');
    const amountRaw = stringField(parsed, 'amount');

    const summary: ParsedPayloadSummary = {
      action: 'Transfer',
      rawPreview,
    };
    if (chainId !== undefined) summary.chainId = chainId;
    if (recipient !== undefined) {
      summary.targetLabel = 'Recipient';
      summary.targetValue = recipient;
    }
    if (amountRaw !== undefined) {
      summary.amountLabel = 'Amount';
      summary.amountValue = formatBaseUnits(amountRaw, asset) ?? amountRaw;
    }
    if (feeValue !== undefined) summary.feeValue = feeValue;
    if (nonceValue !== undefined) summary.nonceValue = nonceValue;
    return summary;
  }

  const summary: ParsedPayloadSummary = {
    action: 'Message',
    rawPreview,
  };
  if (chainId !== undefined) summary.chainId = chainId;
  if (feeValue !== undefined) summary.feeValue = feeValue;
  if (nonceValue !== undefined) summary.nonceValue = nonceValue;
  return summary;
}

/** Convert raw bytes to lowercase hex string. */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b !== undefined) {
      out += b.toString(16).padStart(2, '0');
    }
  }
  return out;
}
