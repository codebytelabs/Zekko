// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Zero-install browser Web Vault using WebCrypto PBKDF2-SHA256 (600,000 iterations)
 * and AES-256-GCM with AAD metadata binding (`zekko-web-vault:v1:<scheme>:<zkAddress>`),
 * backed by `@zekko/pq-sdk` WebAssembly NIST FIPS 204 hybrid signing.
 */

import {
  deriveKeypairFromSeed,
  initPqSdk,
  signEnvelope as pqSignEnvelope,
  type HybridKeypair,
} from '@zekko/pq-sdk';
import { isValidZkAddress, keyIdHexToZkAddress } from './address.js';
import { mnemonicToSeedHex, seedHexToMnemonic } from './mnemonic.js';
import {
  type HybridEnvelope,
  type SwapIntent,
  type TestnetAsset,
  type TestnetHybridScheme,
  type TransferIntent,
  type ZekkoAccount,
  ZEKKO_CHAIN_ID,
  ZEKKO_DEFAULT_SCHEME,
  ZEKKO_MIN_TX_FEE_ZEK,
  ZEKKO_SWAP_DOMAIN,
  ZEKKO_TX_DOMAIN,
} from './types.js';

/** Default storage key used in `localStorage`. */
export const WEB_VAULT_STORAGE_KEY = 'zekko_web_vault_v1';

/** Schema version for persisted Web Vault payloads. */
export const WEB_VAULT_SCHEMA_VERSION = 1;

/** Minimum wallet password length (in Unicode code points) for creating new wallets. */
export const MIN_NEW_VAULT_PASSPHRASE_LENGTH = 12;

/** Shared guidance copy for new wallet password entry points. */
export const NEW_VAULT_PASSPHRASE_GUIDANCE =
  'Encrypts your wallet on this device only. Your 24 recovery words are your real backup. If you lose them and clear this browser, funds are gone.';

/** Required warning displayed before wallet creation, seed import, and backup import. */
export const TESTNET_ONLY_WALLET_WARNING =
  'Testnet only. Do not use a wallet or seed that holds real assets.';

/** Count Unicode code points without trimming, normalizing, or truncating. */
export function countCodePoints(value: string): number {
  return Array.from(value).length;
}

/**
 * Validate a wallet password for creating a new wallet or restoring from a recovery phrase/seed.
 * Returns `null` when valid, or an actionable error message when too short.
 * Never trims, normalizes, truncates, or imposes character-class rules.
 */
export function validateNewVaultPassphrase(passphrase: string): string | null {
  if (!passphrase) {
    return 'Wallet password cannot be empty.';
  }
  if (countCodePoints(passphrase) < MIN_NEW_VAULT_PASSPHRASE_LENGTH) {
    return `Use a wallet password of at least ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} characters. Spaces and pasted phrases are allowed.`;
  }
  return null;
}

/** PBKDF2-SHA256 iteration count matching `apps/wallet-extension` v4 security bar. */
export const WEB_VAULT_PBKDF2_ITERATIONS = 600_000;
export const MIN_PBKDF2_ITERATIONS = 100_000;
export const MAX_PBKDF2_ITERATIONS = 2_000_000;

/** Minimal `Storage` interface compatible with `window.localStorage` and Vitest mocks. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredWebVaultEncrypted {
  salt: number[];
  iv: number[];
  ciphertext: number[];
  iterations: number;
}

export interface StoredWebVault {
  schema: number;
  address: string;
  scheme: TestnetHybridScheme;
  keyIdHex: string;
  ethAddress?: string;
  label?: string;
  encrypted: StoredWebVaultEncrypted;
  createdAtUnix: number;
}

interface DecryptedVaultSecrets {
  scheme: TestnetHybridScheme;
  classicalPkHex: string;
  pqPkHex: string;
  classicalSkHex: string;
  pqSkHex: string;
  keyIdHex: string;
  ethAddress?: string;
  seedHex?: string;
  label?: string;
}

export interface WebVaultOptions {
  storage?: StorageLike;
  storageKey?: string;
  iterations?: number;
}

export interface SignTransferIntentParams {
  to: string;
  asset?: TestnetAsset;
  amount: string | bigint;
  feeZek?: string | bigint;
  nonce: number;
  chainId?: string;
  expiresAtUnix?: number;
}

export interface SignSwapIntentParams {
  poolId: string;
  tokenIn: TestnetAsset;
  amountIn: string | bigint;
  minAmountOut: string | bigint;
  feeZek?: string | bigint;
  nonce: number;
  chainId?: string;
  expiresAtUnix?: number;
}

/** Error thrown when Web Vault decryption fails (wrong password or AAD/ciphertext tampering). */
export class VaultDecryptError extends Error {
  constructor(message = 'Incorrect wallet password or tampered wallet data') {
    super(message);
    this.name = 'VaultDecryptError';
  }
}

/** Create an in-memory `StorageLike` instance (safe for SSR and Node unit tests). */
export function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

function resolveDefaultStorage(): StorageLike {
  if (typeof globalThis.window !== 'undefined') {
    try {
      if (globalThis.window.localStorage) {
        return globalThis.window.localStorage;
      }
    } catch {
      // Access to localStorage can throw in restricted contexts
    }
  }
  return createMemoryStorage();
}

function getWebCrypto(): Crypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('WebCrypto subtle API is unavailable in this environment');
  }
  return globalThis.crypto;
}

function isSupportedScheme(value: unknown): value is TestnetHybridScheme {
  return (
    value === 'hybrid-ed25519-mldsa65' ||
    value === 'hybrid-secp256k1-mldsa65' ||
    value === 'hybrid-ed25519-mldsa87' ||
    value === 'hybrid-secp256k1-mldsa87'
  );
}

function assertValidIterations(iterations: number): void {
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_PBKDF2_ITERATIONS ||
    iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new VaultDecryptError(
      `Invalid PBKDF2 iteration count: expected integer between ${MIN_PBKDF2_ITERATIONS} and ${MAX_PBKDF2_ITERATIONS}`
    );
  }
}

/** Construct the canonical AAD binding string: `zekko-web-vault:v1:<scheme>:<zkAddress>`. */
export function buildVaultAad(scheme: TestnetHybridScheme, zkAddress: string): Uint8Array {
  return new TextEncoder().encode(`zekko-web-vault:v1:${scheme}:${zkAddress}`);
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const webCrypto = getWebCrypto();
  const keyMaterial = await webCrypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return webCrypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as ArrayBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function normalizeOptionalLabel(label: string | undefined): string | undefined {
  if (typeof label !== 'string') {
    return undefined;
  }
  const trimmed = label.trim().slice(0, 64);
  return trimmed.length > 0 ? trimmed : undefined;
}

function generateRandomSeedHexInternal(): string {
  const webCrypto = getWebCrypto();
  const bytes = new Uint8Array(32);
  webCrypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte !== undefined) {
      hex += byte.toString(16).padStart(2, '0');
    }
  }
  bytes.fill(0);
  return hex;
}

function scrubSecrets(secrets: DecryptedVaultSecrets): void {
  secrets.classicalSkHex = '';
  secrets.pqSkHex = '';
  secrets.classicalPkHex = '';
  secrets.pqPkHex = '';
  secrets.keyIdHex = '';
  secrets.seedHex = '';
}

function cleanSeedHexInput(seedHex: string): string {
  const trimmed = seedHex.trim();
  const cleanSeed =
    trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]{64}$/.test(cleanSeed)) {
    throw new Error('Seed must be a 64-character (32-byte) hex string');
  }
  return cleanSeed.toLowerCase();
}

function toZekkoAccount(
  address: string,
  scheme: string,
  keyIdHex: string,
  ethAddress?: string,
  label?: string
): ZekkoAccount {
  const account: ZekkoAccount = { address, scheme, keyIdHex };
  if (ethAddress !== undefined) {
    account.ethAddress = ethAddress;
  }
  const cleanLabel = normalizeOptionalLabel(label);
  if (cleanLabel !== undefined) {
    account.label = cleanLabel;
  }
  return account;
}

/**
 * Derive the public `ZekkoAccount` preview (`zk1...` address and optional companion
 * `0x...` address) from a 32-byte hex seed without saving or activating a wallet.
 */
export async function previewAccountFromSeedHex(
  seedHex: string,
  scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME
): Promise<ZekkoAccount> {
  if (!isSupportedScheme(scheme)) {
    throw new Error(`Unsupported hybrid scheme: ${String(scheme)}`);
  }
  const cleanSeed = cleanSeedHexInput(seedHex);
  await initPqSdk();
  const kp = deriveKeypairFromSeed(scheme, cleanSeed);
  const address = keyIdHexToZkAddress(kp.keyIdHex);
  const account = toZekkoAccount(address, scheme, kp.keyIdHex, kp.ethAddress);
  kp.classicalSkHex = '';
  kp.pqSkHex = '';
  return account;
}

/**
 * Derive the public `ZekkoAccount` preview from a 24-word BIP-39 recovery phrase
 * without saving or activating a wallet.
 */
export async function previewAccountFromMnemonic(
  phrase: string,
  scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME
): Promise<ZekkoAccount> {
  const seedHex = mnemonicToSeedHex(phrase);
  return previewAccountFromSeedHex(seedHex, scheme);
}

function parsePositiveBigInt(value: string | bigint, label: string): bigint {
  let num: bigint;
  if (typeof value === 'bigint') {
    num = value;
  } else {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`Invalid integer string for ${label}: "${value}"`);
    }
    num = BigInt(trimmed);
  }
  if (num <= 0n) {
    throw new Error(`${label} must be greater than zero`);
  }
  return num;
}

function parseNonNegativeBigInt(value: string | bigint, label: string): bigint {
  let num: bigint;
  if (typeof value === 'bigint') {
    num = value;
  } else {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`Invalid integer string for ${label}: "${value}"`);
    }
    num = BigInt(trimmed);
  }
  if (num < 0n) {
    throw new Error(`${label} cannot be negative`);
  }
  return num;
}

function validateStoredVaultShape(parsed: unknown): StoredWebVault {
  if (parsed === null || typeof parsed !== 'object') {
    throw new VaultDecryptError('Corrupt vault JSON');
  }
  const obj = parsed as Partial<StoredWebVault>;
  if (
    obj.schema !== WEB_VAULT_SCHEMA_VERSION ||
    typeof obj.address !== 'string' ||
    !isValidZkAddress(obj.address) ||
    !isSupportedScheme(obj.scheme) ||
    typeof obj.keyIdHex !== 'string' ||
    !/^[0-9a-fA-F]{64}$/.test(obj.keyIdHex) ||
    !obj.encrypted ||
    !Array.isArray(obj.encrypted.salt) ||
    !Array.isArray(obj.encrypted.iv) ||
    !Array.isArray(obj.encrypted.ciphertext) ||
    typeof obj.encrypted.iterations !== 'number'
  ) {
    throw new VaultDecryptError('Invalid stored web vault format');
  }
  assertValidIterations(obj.encrypted.iterations);
  return obj as StoredWebVault;
}

function parseDecryptedSecrets(raw: string): DecryptedVaultSecrets {
  try {
    const parsed = JSON.parse(raw) as Partial<DecryptedVaultSecrets>;
    if (
      !isSupportedScheme(parsed.scheme) ||
      typeof parsed.classicalPkHex !== 'string' ||
      !parsed.classicalPkHex ||
      typeof parsed.pqPkHex !== 'string' ||
      !parsed.pqPkHex ||
      typeof parsed.classicalSkHex !== 'string' ||
      !parsed.classicalSkHex ||
      typeof parsed.pqSkHex !== 'string' ||
      !parsed.pqSkHex ||
      typeof parsed.keyIdHex !== 'string' ||
      !/^[0-9a-fA-F]{64}$/.test(parsed.keyIdHex)
    ) {
      throw new Error('missing secret fields');
    }
    const secrets: DecryptedVaultSecrets = {
      scheme: parsed.scheme,
      classicalPkHex: parsed.classicalPkHex,
      pqPkHex: parsed.pqPkHex,
      classicalSkHex: parsed.classicalSkHex,
      pqSkHex: parsed.pqSkHex,
      keyIdHex: parsed.keyIdHex,
    };
    if (typeof parsed.ethAddress === 'string') {
      secrets.ethAddress = parsed.ethAddress;
    }
    if (typeof parsed.seedHex === 'string') {
      secrets.seedHex = parsed.seedHex;
    }
    if (typeof parsed.label === 'string') {
      const cleanLabel = normalizeOptionalLabel(parsed.label);
      if (cleanLabel !== undefined) {
        secrets.label = cleanLabel;
      }
    }
    return secrets;
  } catch {
    throw new VaultDecryptError('Corrupt decrypted vault secrets');
  }
}

/**
 * Local encrypted browser Web Vault storing post-quantum hybrid keys using
 * PBKDF2-SHA256 + AES-256-GCM with AAD metadata binding.
 */
export class ZekkoWebVault {
  private readonly storage: StorageLike;
  private readonly storageKey: string;
  private readonly iterations: number;
  private unlockedSecrets: DecryptedVaultSecrets | null = null;
  private unlockedAddress: string | null = null;

  constructor(options?: WebVaultOptions) {
    this.storage = options?.storage ?? resolveDefaultStorage();
    this.storageKey = options?.storageKey ?? WEB_VAULT_STORAGE_KEY;
    const iters = options?.iterations ?? WEB_VAULT_PBKDF2_ITERATIONS;
    assertValidIterations(iters);
    this.iterations = iters;
  }

  /** Return `true` if a persisted encrypted vault exists in storage. */
  hasVault(): boolean {
    return this.storage.getItem(this.storageKey) !== null;
  }

  /** Return `true` if the vault is currently unlocked in memory. */
  isUnlocked(): boolean {
    return this.unlockedSecrets !== null && this.unlockedAddress !== null;
  }

  /** Return the public account metadata from storage even while locked, or `null` if no vault exists. */
  getStoredAccount(): ZekkoAccount | null {
    const raw = this.storage.getItem(this.storageKey);
    if (raw === null) return null;
    try {
      const stored = validateStoredVaultShape(JSON.parse(raw) as unknown);
      return toZekkoAccount(
        stored.address,
        stored.scheme,
        stored.keyIdHex,
        stored.ethAddress,
        stored.label
      );
    } catch {
      return null;
    }
  }

  /** Return the currently unlocked `ZekkoAccount`, or `null` when locked/uninitialized. */
  getAccount(): ZekkoAccount | null {
    if (!this.unlockedSecrets || !this.unlockedAddress) {
      return null;
    }
    return toZekkoAccount(
      this.unlockedAddress,
      this.unlockedSecrets.scheme,
      this.unlockedSecrets.keyIdHex,
      this.unlockedSecrets.ethAddress,
      this.unlockedSecrets.label
    );
  }

  private async buildStoredVault(
    secrets: DecryptedVaultSecrets,
    passphrase: string
  ): Promise<{ stored: StoredWebVault; address: string }> {
    if (!passphrase) {
      throw new Error('Wallet password cannot be empty');
    }
    const address = keyIdHexToZkAddress(secrets.keyIdHex);
    const webCrypto = getWebCrypto();
    const salt = webCrypto.getRandomValues(new Uint8Array(16));
    const iv = webCrypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(passphrase, salt, this.iterations);
    const aad = buildVaultAad(secrets.scheme, address);
    const plaintext = new TextEncoder().encode(JSON.stringify(secrets));

    const ciphertextBuf = await webCrypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: aad as unknown as ArrayBuffer,
      },
      key,
      plaintext
    );

    const stored: StoredWebVault = {
      schema: WEB_VAULT_SCHEMA_VERSION,
      address,
      scheme: secrets.scheme,
      keyIdHex: secrets.keyIdHex,
      encrypted: {
        salt: Array.from(salt),
        iv: Array.from(iv),
        ciphertext: Array.from(new Uint8Array(ciphertextBuf)),
        iterations: this.iterations,
      },
      createdAtUnix: Math.floor(Date.now() / 1000),
    };
    if (secrets.ethAddress !== undefined) {
      stored.ethAddress = secrets.ethAddress;
    }
    const cleanLabel = normalizeOptionalLabel(secrets.label);
    if (cleanLabel !== undefined) {
      stored.label = cleanLabel;
    }
    return { stored, address };
  }

  private async encryptAndPersist(
    secrets: DecryptedVaultSecrets,
    passphrase: string
  ): Promise<ZekkoAccount> {
    const { stored, address } = await this.buildStoredVault(secrets, passphrase);
    this.storage.setItem(this.storageKey, JSON.stringify(stored));
    this.lock();
    this.unlockedSecrets = secrets;
    this.unlockedAddress = address;

    return toZekkoAccount(
      address,
      secrets.scheme,
      secrets.keyIdHex,
      secrets.ethAddress,
      secrets.label
    );
  }

  private async decryptStoredVault(
    stored: StoredWebVault,
    passphrase: string
  ): Promise<{ secrets: DecryptedVaultSecrets; address: string }> {
    const webCrypto = getWebCrypto();
    const salt = new Uint8Array(stored.encrypted.salt);
    const iv = new Uint8Array(stored.encrypted.iv);
    const ciphertext = new Uint8Array(stored.encrypted.ciphertext);
    const key = await deriveAesKey(passphrase, salt, stored.encrypted.iterations);
    const aad = buildVaultAad(stored.scheme, stored.address);

    let plaintextBuf: ArrayBuffer;
    try {
      plaintextBuf = await webCrypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData: aad as unknown as ArrayBuffer,
        },
        key,
        ciphertext
      );
    } catch {
      throw new VaultDecryptError();
    }

    const secrets = parseDecryptedSecrets(new TextDecoder().decode(plaintextBuf));
    const derivedAddress = keyIdHexToZkAddress(secrets.keyIdHex);
    if (secrets.scheme !== stored.scheme || derivedAddress !== stored.address) {
      throw new VaultDecryptError('Vault metadata mismatch against authenticated secrets');
    }
    return { secrets, address: derivedAddress };
  }

  /** Generate a fresh 32-byte seed-backed hybrid wallet locally in WASM, encrypt with AES-256-GCM, and unlock. */
  async createWallet(
    passphrase: string,
    scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
    label?: string
  ): Promise<ZekkoAccount> {
    const passphraseError = validateNewVaultPassphrase(passphrase);
    if (passphraseError !== null) {
      throw new Error(passphraseError);
    }
    if (!isSupportedScheme(scheme)) {
      throw new Error(`Unsupported hybrid scheme: ${String(scheme)}`);
    }
    const seedHex = generateRandomSeedHexInternal();
    return this.importSeedHex(seedHex, passphrase, scheme, label);
  }

  /** Deterministically derive a hybrid keypair from a 32-byte hex seed, encrypt, and unlock. */
  async importSeedHex(
    seedHex: string,
    passphrase: string,
    scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
    label?: string
  ): Promise<ZekkoAccount> {
    const passphraseError = validateNewVaultPassphrase(passphrase);
    if (passphraseError !== null) {
      throw new Error(passphraseError);
    }
    if (!isSupportedScheme(scheme)) {
      throw new Error(`Unsupported hybrid scheme: ${String(scheme)}`);
    }
    const cleanSeed = cleanSeedHexInput(seedHex);
    await initPqSdk();
    const kp = deriveKeypairFromSeed(scheme, cleanSeed);
    const secrets: DecryptedVaultSecrets = {
      scheme,
      classicalPkHex: kp.classicalPkHex,
      pqPkHex: kp.pqPkHex,
      classicalSkHex: kp.classicalSkHex,
      pqSkHex: kp.pqSkHex,
      keyIdHex: kp.keyIdHex,
      seedHex: cleanSeed,
    };
    if (kp.ethAddress !== undefined) {
      secrets.ethAddress = kp.ethAddress;
    }
    const cleanLabel = normalizeOptionalLabel(label);
    if (cleanLabel !== undefined) {
      secrets.label = cleanLabel;
    }
    return this.encryptAndPersist(secrets, passphrase);
  }

  /** Deterministically derive a hybrid wallet from a 24-word BIP-39 phrase, encrypt, and unlock. */
  async importMnemonic(
    phrase: string,
    passphrase: string,
    scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
    label?: string
  ): Promise<ZekkoAccount> {
    const seedHex = mnemonicToSeedHex(phrase);
    return this.importSeedHex(seedHex, passphrase, scheme, label);
  }

  /**
   * Build an encrypted `.json` backup string from a 32-byte hex seed WITHOUT persisting
   * to storage or activating the wallet (used during Step 2 of wallet creation).
   */
  async exportEncryptedBackupFromSeed(
    seedHex: string,
    passphrase: string,
    scheme: TestnetHybridScheme = ZEKKO_DEFAULT_SCHEME,
    label?: string
  ): Promise<string> {
    const passphraseError = validateNewVaultPassphrase(passphrase);
    if (passphraseError !== null) {
      throw new Error(passphraseError);
    }
    if (!isSupportedScheme(scheme)) {
      throw new Error(`Unsupported hybrid scheme: ${String(scheme)}`);
    }
    const cleanSeed = cleanSeedHexInput(seedHex);
    await initPqSdk();
    const kp = deriveKeypairFromSeed(scheme, cleanSeed);
    const secrets: DecryptedVaultSecrets = {
      scheme,
      classicalPkHex: kp.classicalPkHex,
      pqPkHex: kp.pqPkHex,
      classicalSkHex: kp.classicalSkHex,
      pqSkHex: kp.pqSkHex,
      keyIdHex: kp.keyIdHex,
      seedHex: cleanSeed,
    };
    if (kp.ethAddress !== undefined) {
      secrets.ethAddress = kp.ethAddress;
    }
    const cleanLabel = normalizeOptionalLabel(label);
    if (cleanLabel !== undefined) {
      secrets.label = cleanLabel;
    }
    try {
      const { stored } = await this.buildStoredVault(secrets, passphrase);
      return JSON.stringify(stored);
    } finally {
      scrubSecrets(secrets);
      kp.classicalSkHex = '';
      kp.pqSkHex = '';
    }
  }

  /**
   * Re-verify the wallet password against the stored encrypted vault, decrypt the
   * stored 32-byte seed, and return the 24-word BIP-39 recovery phrase without
   * persisting or logging plaintext.
   */
  async revealMnemonic(passphrase: string): Promise<string> {
    if (!passphrase) {
      throw new Error('Enter your wallet password to show recovery words.');
    }
    const raw = this.storage.getItem(this.storageKey);
    if (raw === null) {
      throw new Error('No wallet found in this browser.');
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw) as unknown;
    } catch {
      throw new VaultDecryptError('Corrupt wallet data');
    }
    const stored = validateStoredVaultShape(parsedJson);
    const { secrets } = await this.decryptStoredVault(stored, passphrase);
    try {
      if (!secrets.seedHex) {
        throw new Error(
          'This older wallet was created without a recovery seed. Export an encrypted backup or move funds to a new 24-word wallet.'
        );
      }
      return seedHexToMnemonic(secrets.seedHex);
    } finally {
      scrubSecrets(secrets);
    }
  }

  /** Decrypt the stored vault with `passphrase` and hold the keypair in memory until `lock()`. */
  async unlock(passphrase: string): Promise<ZekkoAccount> {
    const raw = this.storage.getItem(this.storageKey);
    if (raw === null) {
      throw new Error('No wallet found in this browser.');
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw) as unknown;
    } catch {
      throw new VaultDecryptError('Corrupt wallet data');
    }
    const stored = validateStoredVaultShape(parsedJson);
    const { secrets, address } = await this.decryptStoredVault(stored, passphrase);

    const resolvedLabel = secrets.label ?? stored.label;
    if (resolvedLabel !== undefined && secrets.label === undefined) {
      secrets.label = resolvedLabel;
    }

    this.lock();
    this.unlockedSecrets = secrets;
    this.unlockedAddress = address;

    return toZekkoAccount(
      address,
      secrets.scheme,
      secrets.keyIdHex,
      secrets.ethAddress,
      resolvedLabel
    );
  }

  /** Scrub all secret key strings from in-memory vault state and lock the wallet. */
  lock(): void {
    if (this.unlockedSecrets !== null) {
      scrubSecrets(this.unlockedSecrets);
      this.unlockedSecrets = null;
    }
    this.unlockedAddress = null;
  }

  /** Lock and permanently remove the stored vault from storage. */
  clearVault(): void {
    this.lock();
    this.storage.removeItem(this.storageKey);
  }

  private requireUnlocked(): { kp: HybridKeypair; address: string } {
    if (!this.unlockedSecrets || !this.unlockedAddress) {
      throw new Error('Web Vault is locked. Unlock your wallet before signing.');
    }
    const kp: HybridKeypair = {
      scheme: this.unlockedSecrets.scheme,
      classicalPkHex: this.unlockedSecrets.classicalPkHex,
      pqPkHex: this.unlockedSecrets.pqPkHex,
      classicalSkHex: this.unlockedSecrets.classicalSkHex,
      pqSkHex: this.unlockedSecrets.pqSkHex,
      keyIdHex: this.unlockedSecrets.keyIdHex,
    };
    if (this.unlockedSecrets.ethAddress !== undefined) {
      kp.ethAddress = this.unlockedSecrets.ethAddress;
    }
    return { kp, address: this.unlockedAddress };
  }

  /** Sign an arbitrary UTF-8 payload with a domain separation string in WASM. */
  async signEnvelope(domain: string, payloadUtf8: string): Promise<HybridEnvelope> {
    const { kp } = this.requireUnlocked();
    await initPqSdk();
    return pqSignEnvelope(kp, domain, payloadUtf8);
  }

  /** Construct and locally sign a `TransferIntent` under `zekko-testnet-2:tx:v1`. */
  async signTransferIntent(
    params: SignTransferIntentParams
  ): Promise<{ intent: TransferIntent; envelope: HybridEnvelope }> {
    const { address } = this.requireUnlocked();
    if (!isValidZkAddress(params.to)) {
      throw new Error(`Invalid recipient zk1... address: "${params.to}"`);
    }
    if (!Number.isInteger(params.nonce) || params.nonce < 0) {
      throw new Error(`Invalid account nonce: ${params.nonce}`);
    }
    const amount = parsePositiveBigInt(params.amount, 'amount');
    const feeZek =
      params.feeZek !== undefined
        ? parsePositiveBigInt(params.feeZek, 'feeZek')
        : ZEKKO_MIN_TX_FEE_ZEK;
    if (feeZek < ZEKKO_MIN_TX_FEE_ZEK) {
      throw new Error(`Fee ${feeZek.toString()} zek is below minimum ${ZEKKO_MIN_TX_FEE_ZEK.toString()} zek`);
    }

    const intent: TransferIntent = {
      chain_id: params.chainId ?? ZEKKO_CHAIN_ID,
      from: address,
      to: params.to.trim(),
      asset: params.asset ?? 'ZKO',
      amount: amount.toString(),
      fee_zek: feeZek.toString(),
      nonce: params.nonce,
      expires_at_unix: params.expiresAtUnix ?? Math.floor(Date.now() / 1000) + 300,
    };

    const envelope = await this.signEnvelope(ZEKKO_TX_DOMAIN, JSON.stringify(intent));
    return { intent, envelope };
  }

  /** Construct and locally sign a `SwapIntent` under `zekko-testnet-2:swap:v1`. */
  async signSwapIntent(
    params: SignSwapIntentParams
  ): Promise<{ intent: SwapIntent; envelope: HybridEnvelope }> {
    const { address } = this.requireUnlocked();
    if (!params.poolId.trim()) {
      throw new Error('poolId cannot be empty');
    }
    if (!Number.isInteger(params.nonce) || params.nonce < 0) {
      throw new Error(`Invalid account nonce: ${params.nonce}`);
    }
    const amountIn = parsePositiveBigInt(params.amountIn, 'amountIn');
    const minAmountOut = parseNonNegativeBigInt(params.minAmountOut, 'minAmountOut');
    const feeZek =
      params.feeZek !== undefined
        ? parsePositiveBigInt(params.feeZek, 'feeZek')
        : ZEKKO_MIN_TX_FEE_ZEK;
    if (feeZek < ZEKKO_MIN_TX_FEE_ZEK) {
      throw new Error(`Fee ${feeZek.toString()} zek is below minimum ${ZEKKO_MIN_TX_FEE_ZEK.toString()} zek`);
    }

    const intent: SwapIntent = {
      chain_id: params.chainId ?? ZEKKO_CHAIN_ID,
      from: address,
      pool_id: params.poolId.trim(),
      token_in: params.tokenIn,
      amount_in: amountIn.toString(),
      min_amount_out: minAmountOut.toString(),
      fee_zek: feeZek.toString(),
      nonce: params.nonce,
      expires_at_unix: params.expiresAtUnix ?? Math.floor(Date.now() / 1000) + 300,
    };

    const envelope = await this.signEnvelope(ZEKKO_SWAP_DOMAIN, JSON.stringify(intent));
    return { intent, envelope };
  }

  /** Export the encrypted vault JSON blob (never contains unencrypted private keys). */
  exportEncryptedBackup(): string {
    const raw = this.storage.getItem(this.storageKey);
    if (raw === null) {
      throw new Error('No Web Vault exists to export');
    }
    return raw;
  }

  /** Verify, decrypt, persist, and unlock an encrypted vault JSON backup. */
  async importEncryptedBackup(json: string, passphrase: string): Promise<ZekkoAccount> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(json) as unknown;
    } catch {
      throw new VaultDecryptError('Invalid backup JSON');
    }
    const stored = validateStoredVaultShape(parsedJson);
    const { secrets, address } = await this.decryptStoredVault(stored, passphrase);

    const resolvedLabel = secrets.label ?? stored.label;
    if (resolvedLabel !== undefined && secrets.label === undefined) {
      secrets.label = resolvedLabel;
    }

    this.storage.setItem(this.storageKey, JSON.stringify(stored));
    this.lock();
    this.unlockedSecrets = secrets;
    this.unlockedAddress = address;

    return toZekkoAccount(
      address,
      secrets.scheme,
      secrets.keyIdHex,
      secrets.ethAddress,
      resolvedLabel
    );
  }
}
