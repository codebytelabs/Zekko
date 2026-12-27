// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Wallet crypto + chrome.storage.local.
 * PBKDF2 600k + AES-GCM AAD metadata binding (schema v4); AES-GCM at rest.
 */

import type { LocalHybridScheme } from './sign';

export type WalletScheme = LocalHybridScheme;

export interface StoredEncrypted {
  salt: number[];
  iv: number[];
  ciphertext: number[];
  /** PBKDF2 iteration count used for this blob. */
  iterations: number;
}

export interface StoredWallet {
  name: string;
  address: string;
  scheme: WalletScheme;
  encrypted: StoredEncrypted;
  schema: number;
}

export interface VaultAad {
  name: string;
  address: string;
  scheme: WalletScheme;
  schema: number;
  iterations: number;
}

export type VaultAadInput = Omit<VaultAad, 'iterations'>;

export interface WalletSecrets {
  scheme: WalletScheme;
  classicalPkHex: string;
  pqPkHex: string;
  classicalSkHex: string;
  pqSkHex: string;
  keyIdHex: string;
  ethAddress?: string;
  seedHex?: string;
}

export interface DecryptedWallet extends WalletSecrets {
  name: string;
  address: string;
}

export const WALLET_SCHEMA_VERSION = 4;
export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PBKDF2_ITERATIONS = 100_000;
export const MAX_PBKDF2_ITERATIONS = 2_000_000;
const LEGACY_ITERATIONS = 100_000;

/** Minimum wallet password length (in Unicode code points) for creating new wallets. Mirrors `@zekko/provider`. */
export const MIN_NEW_VAULT_PASSPHRASE_LENGTH = 12;

/** Shared guidance copy for new wallet password entry points. Mirrors `@zekko/provider`. */
export const NEW_VAULT_PASSPHRASE_GUIDANCE =
  'Encrypts your wallet on this device only. Your 24 recovery words are your real backup. If you lose them and clear this browser, funds are gone.';

/** Required warning displayed before wallet creation or seed import. Mirrors `@zekko/provider`. */
export const TESTNET_ONLY_WALLET_WARNING =
  'Testnet only. Do not use a wallet or recovery phrase that holds real assets.';

/** Count Unicode code points without trimming, normalizing, or truncating. */
export function countCodePoints(value: string): number {
  return Array.from(value).length;
}

/**
 * Validate a wallet password for creating a new wallet or restoring from a recovery phrase/seed.
 * Returns `null` when valid, or an error message when too short.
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

export class DecryptError extends Error {
  constructor(message = 'Incorrect wallet password') {
    super(message);
    this.name = 'DecryptError';
  }
}

function assertValidIterations(iterations: number): void {
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_PBKDF2_ITERATIONS ||
    iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new DecryptError(
      `Invalid PBKDF2 iteration count: must be an integer between ${MIN_PBKDF2_ITERATIONS} and ${MAX_PBKDF2_ITERATIONS}`
    );
  }
}

function isValidWalletScheme(value: unknown): value is WalletScheme {
  return (
    value === 'hybrid-ed25519-mldsa65' ||
    value === 'hybrid-secp256k1-mldsa65' ||
    value === 'hybrid-ed25519-mldsa87' ||
    value === 'hybrid-secp256k1-mldsa87'
  );
}

function isSecp256k1WalletScheme(scheme: WalletScheme): boolean {
  return scheme === 'hybrid-secp256k1-mldsa65' || scheme === 'hybrid-secp256k1-mldsa87';
}

function encodeAad(aad: VaultAad): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify([
      'zekko-vault-aad-v1',
      aad.name,
      aad.address,
      aad.scheme,
      aad.schema,
      aad.iterations,
    ])
  );
}

/** Derive and validate canonical wallet display identifier from authenticated decrypted secrets. */
export function deriveAddressFromSecrets(secrets: WalletSecrets): string {
  if (isSecp256k1WalletScheme(secrets.scheme)) {
    if (!secrets.ethAddress || !/^0x[0-9a-fA-F]{40}$/.test(secrets.ethAddress)) {
      throw new DecryptError('Corrupt wallet: missing or invalid companion 0x address for secp256k1 scheme');
    }
    return secrets.ethAddress;
  }
  if (!/^[0-9a-fA-F]{64}$/.test(secrets.keyIdHex)) {
    throw new DecryptError('Corrupt wallet: invalid keyIdHex');
  }
  return secrets.keyIdHex;
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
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

function secretsToPayload(secrets: WalletSecrets): string {
  return JSON.stringify({
    scheme: secrets.scheme,
    classicalPkHex: secrets.classicalPkHex,
    pqPkHex: secrets.pqPkHex,
    classicalSkHex: secrets.classicalSkHex,
    pqSkHex: secrets.pqSkHex,
    keyIdHex: secrets.keyIdHex,
    ethAddress: secrets.ethAddress,
    seedHex: secrets.seedHex,
  });
}

function payloadToSecrets(raw: string): WalletSecrets {
  try {
    const parsed = JSON.parse(raw) as Partial<WalletSecrets>;
    if (
      !isValidWalletScheme(parsed.scheme) ||
      typeof parsed.classicalPkHex !== 'string' ||
      !parsed.classicalPkHex ||
      typeof parsed.pqPkHex !== 'string' ||
      !parsed.pqPkHex ||
      typeof parsed.classicalSkHex !== 'string' ||
      !parsed.classicalSkHex ||
      typeof parsed.pqSkHex !== 'string' ||
      !parsed.pqSkHex ||
      typeof parsed.keyIdHex !== 'string' ||
      !parsed.keyIdHex
    ) {
      throw new Error('missing hybrid key fields');
    }
    return {
      scheme: parsed.scheme,
      classicalPkHex: parsed.classicalPkHex,
      pqPkHex: parsed.pqPkHex,
      classicalSkHex: parsed.classicalSkHex,
      pqSkHex: parsed.pqSkHex,
      keyIdHex: parsed.keyIdHex,
      ethAddress: parsed.ethAddress,
      seedHex: parsed.seedHex,
    };
  } catch {
    throw new DecryptError('Corrupt wallet ciphertext');
  }
}

export async function encryptSeed(
  secrets: WalletSecrets,
  passphrase: string,
  iterations = PBKDF2_ITERATIONS,
  aad?: VaultAadInput
): Promise<StoredEncrypted> {
  assertValidIterations(iterations);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const algo: AesGcmParams = aad
    ? {
        name: 'AES-GCM',
        iv,
        additionalData: encodeAad({ ...aad, iterations }) as unknown as ArrayBuffer,
      }
    : { name: 'AES-GCM', iv };
  const ciphertext = await crypto.subtle.encrypt(
    algo,
    key,
    new TextEncoder().encode(secretsToPayload(secrets))
  );
  return {
    salt: Array.from(salt),
    iv: Array.from(iv),
    ciphertext: Array.from(new Uint8Array(ciphertext)),
    iterations,
  };
}

export async function decryptSeed(
  encrypted: StoredEncrypted | (Omit<StoredEncrypted, 'iterations'> & { iterations?: number }),
  passphrase: string,
  aad?: VaultAadInput
): Promise<WalletSecrets> {
  const iterations = encrypted.iterations ?? LEGACY_ITERATIONS;
  assertValidIterations(iterations);
  const salt = new Uint8Array(encrypted.salt);
  const iv = new Uint8Array(encrypted.iv);
  const ciphertext = new Uint8Array(encrypted.ciphertext);
  const key = await deriveKey(passphrase, salt, iterations);
  const algo: AesGcmParams = aad
    ? {
        name: 'AES-GCM',
        iv,
        additionalData: encodeAad({ ...aad, iterations }) as unknown as ArrayBuffer,
      }
    : { name: 'AES-GCM', iv };
  try {
    const plaintext = await crypto.subtle.decrypt(algo, key, ciphertext);
    return payloadToSecrets(new TextDecoder().decode(plaintext));
  } catch (err) {
    if (err instanceof DecryptError) throw err;
    throw new DecryptError();
  }
}

async function migrateWallet(
  w: StoredWallet & { scheme?: WalletScheme },
  passphrase: string
): Promise<{ stored: StoredWallet; secrets: WalletSecrets }> {
  const iterations = w.encrypted.iterations ?? LEGACY_ITERATIONS;
  const hasAad = typeof w.schema === 'number' && w.schema >= WALLET_SCHEMA_VERSION;
  const secrets = hasAad
    ? await decryptSeed(w.encrypted, passphrase, {
        name: w.name,
        address: w.address,
        scheme: w.scheme,
        schema: w.schema,
      })
    : await decryptSeed(w.encrypted, passphrase);

  const trustedScheme = secrets.scheme;
  const trustedAddress = deriveAddressFromSecrets(secrets);

  if (hasAad) {
    if (w.scheme !== trustedScheme || w.address !== trustedAddress) {
      throw new DecryptError('Wallet metadata mismatch');
    }
    if (w.schema === WALLET_SCHEMA_VERSION && iterations === PBKDF2_ITERATIONS) {
      return {
        stored: {
          ...w,
          address: trustedAddress,
          scheme: trustedScheme,
          encrypted: { ...w.encrypted, iterations },
          schema: WALLET_SCHEMA_VERSION,
        },
        secrets,
      };
    }
  }

  const nextAad: VaultAadInput = {
    name: w.name,
    address: trustedAddress,
    scheme: trustedScheme,
    schema: WALLET_SCHEMA_VERSION,
  };
  return {
    stored: {
      name: w.name,
      address: trustedAddress,
      scheme: trustedScheme,
      encrypted: await encryptSeed(secrets, passphrase, PBKDF2_ITERATIONS, nextAad),
      schema: WALLET_SCHEMA_VERSION,
    },
    secrets,
  };
}

function getWallets(): Promise<StoredWallet[]> {
  return new Promise((resolve) => {
    chrome.storage.local.get(['zekko_wallets'], (result) => {
      resolve((result.zekko_wallets as StoredWallet[]) || []);
    });
  });
}

function setWallets(list: StoredWallet[]): Promise<void> {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set({ zekko_wallets: list }, () => {
      if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
      else resolve();
    });
  });
}

export async function saveWalletToStorage(
  name: string,
  address: string,
  secrets: WalletSecrets,
  passphrase: string
): Promise<void> {
  const passphraseError = validateNewVaultPassphrase(passphrase);
  if (passphraseError !== null) {
    throw new Error(passphraseError);
  }
  const canonicalAddress = deriveAddressFromSecrets(secrets);
  if (address !== canonicalAddress) {
    throw new Error('Wallet address does not match derived public key.');
  }
  const aad: VaultAadInput = {
    name,
    address: canonicalAddress,
    scheme: secrets.scheme,
    schema: WALLET_SCHEMA_VERSION,
  };
  const wallet: StoredWallet = {
    name,
    address: canonicalAddress,
    scheme: secrets.scheme,
    encrypted: await encryptSeed(secrets, passphrase, PBKDF2_ITERATIONS, aad),
    schema: WALLET_SCHEMA_VERSION,
  };
  const list = await getWallets();
  if (list.some((w) => w.name === name)) {
    throw new Error(`Wallet name "${name}" already exists.`);
  }
  list.push(wallet);
  await setWallets(list);
}

export async function loadWalletsFromStorage(
  passphrase: string
): Promise<DecryptedWallet[]> {
  const list = await getWallets();
  if (list.length === 0) return [];

  const decrypted: DecryptedWallet[] = [];
  const migrated: StoredWallet[] = [];
  let anyFail = false;
  let anyOk = false;

  for (const w of list) {
    try {
      const { stored, secrets } = await migrateWallet(w, passphrase);
      migrated.push(stored);
      decrypted.push({
        name: stored.name,
        address: deriveAddressFromSecrets(secrets),
        scheme: secrets.scheme,
        classicalPkHex: secrets.classicalPkHex,
        pqPkHex: secrets.pqPkHex,
        classicalSkHex: secrets.classicalSkHex,
        pqSkHex: secrets.pqSkHex,
        keyIdHex: secrets.keyIdHex,
        ethAddress: secrets.ethAddress,
        seedHex: secrets.seedHex,
      });
      anyOk = true;
    } catch (err) {
      anyFail = true;
      migrated.push(w);
      if (!(err instanceof DecryptError)) throw err;
    }
  }

  if (!anyOk && anyFail) throw new DecryptError();
  if (anyOk) await setWallets(migrated);
  return decrypted;
}

/** Return stored wallet names without decrypting any secrets. */
export async function listStoredWalletNames(): Promise<string[]> {
  return (await getWallets()).map((w) => w.name);
}

/**
 * Re-authenticate with the wallet password and decrypt the stored 32-byte seed hex
 * for a single named wallet. Does not modify stored data on failure.
 */
export async function loadWalletSeedHexByName(
  name: string,
  passphrase: string
): Promise<string> {
  if (!passphrase) {
    throw new DecryptError('Wallet password is required.');
  }
  const list = await getWallets();
  const target = list.find((w) => w.name === name);
  if (!target) {
    throw new Error(`Wallet "${name}" was not found on this device.`);
  }
  const { secrets } = await migrateWallet(target, passphrase);
  if (!secrets.seedHex || !/^[0-9a-fA-F]{64}$/.test(secrets.seedHex)) {
    throw new Error(
      'This wallet was created before recovery phrase support. Create a new wallet to get a 24-word recovery phrase.'
    );
  }
  return secrets.seedHex.toLowerCase();
}

export async function deleteWalletFromStorage(name: string): Promise<void> {
  await setWallets((await getWallets()).filter((w) => w.name !== name));
}

export async function hasStoredWallets(): Promise<boolean> {
  return (await getWallets()).length > 0;
}

/** Clear sensitive fields in-place in memory (auto-lock) and return the scrubbed reference. */
export function scrubWallet(w: DecryptedWallet): DecryptedWallet {
  w.classicalSkHex = '';
  w.pqSkHex = '';
  w.seedHex = '';
  return w;
}
