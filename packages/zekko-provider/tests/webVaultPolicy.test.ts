// SPDX-License-Identifier: MIT OR Apache-2.0
import { describe, expect, it } from 'vitest';
import { deriveKeypairFromSeed, initPqSdk } from '@zekko/pq-sdk';
import {
  buildVaultAad,
  countCodePoints,
  createMemoryStorage,
  keyIdHexToZkAddress,
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  type StoredWebVault,
  TESTNET_ONLY_WALLET_WARNING,
  validateNewVaultPassphrase,
  VaultDecryptError,
  WEB_VAULT_SCHEMA_VERSION,
  WEB_VAULT_STORAGE_KEY,
  ZekkoWebVault,
} from '../src/index.js';

const TEST_ITERATIONS = 100_000;

async function buildLegacyShortPassphraseVaultJson(passphrase: string): Promise<{
  json: string;
  address: string;
}> {
  await initPqSdk();
  const seedHex = '77'.repeat(32);
  const scheme = 'hybrid-ed25519-mldsa65' as const;
  const kp = deriveKeypairFromSeed(scheme, seedHex);
  const address = keyIdHexToZkAddress(kp.keyIdHex);

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: TEST_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const aad = buildVaultAad(scheme, address);
  const secrets = {
    scheme,
    classicalPkHex: kp.classicalPkHex,
    pqPkHex: kp.pqPkHex,
    classicalSkHex: kp.classicalSkHex,
    pqSkHex: kp.pqSkHex,
    keyIdHex: kp.keyIdHex,
    seedHex,
  };
  const ciphertextBuf = await globalThis.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: aad as unknown as ArrayBuffer,
    },
    aesKey,
    new TextEncoder().encode(JSON.stringify(secrets))
  );

  const stored: StoredWebVault = {
    schema: WEB_VAULT_SCHEMA_VERSION,
    address,
    scheme,
    keyIdHex: kp.keyIdHex,
    encrypted: {
      salt: Array.from(salt),
      iv: Array.from(iv),
      ciphertext: Array.from(new Uint8Array(ciphertextBuf)),
      iterations: TEST_ITERATIONS,
    },
    createdAtUnix: Math.floor(Date.now() / 1000),
  };

  return { json: JSON.stringify(stored), address };
}

describe('WebVault 15-code-point passphrase creation policy', () => {
  it('counts Unicode code points instead of UTF-16 code units', () => {
    expect(MIN_NEW_VAULT_PASSPHRASE_LENGTH).toBe(15);
    expect(TESTNET_ONLY_WALLET_WARNING).toBe(
      'Testnet only. Do not use a wallet or seed that holds real assets.'
    );

    const emoji14 = '🔐'.repeat(14);
    const emoji15 = '🔐'.repeat(15);
    expect(emoji14.length).toBe(28); // UTF-16 code units must NOT fool the check
    expect(countCodePoints(emoji14)).toBe(14);
    expect(countCodePoints(emoji15)).toBe(15);

    expect(countCodePoints('a'.repeat(14))).toBe(14);
    expect(countCodePoints('a'.repeat(15))).toBe(15);
    expect(countCodePoints('日本語テスト文字列一二三四五')).toBe(14);
    expect(countCodePoints('日本語テスト文字列一二三四五六')).toBe(15);

    expect(validateNewVaultPassphrase('')).not.toBeNull();
    expect(validateNewVaultPassphrase('a'.repeat(14))).not.toBeNull();
    expect(validateNewVaultPassphrase(emoji14)).not.toBeNull();
    expect(validateNewVaultPassphrase('日本語テスト文字列一二三四五')).not.toBeNull();

    expect(validateNewVaultPassphrase('a'.repeat(15))).toBeNull();
    expect(validateNewVaultPassphrase(emoji15)).toBeNull();
    expect(validateNewVaultPassphrase('日本語テスト文字列一二三四五六')).toBeNull();
    expect(validateNewVaultPassphrase('               ')).toBeNull(); // 15 spaces allowed, no char-class rules
  });

  it('rejects 14 code points and accepts 15 code points on createWallet and importSeedHex', async () => {
    const storage = createMemoryStorage();
    const vault = new ZekkoWebVault({ storage, iterations: TEST_ITERATIONS });
    const seedHex = '42'.repeat(32);

    await expect(vault.createWallet('a'.repeat(14))).rejects.toThrow(/15/);
    await expect(vault.createWallet('🔐'.repeat(14))).rejects.toThrow(/15/);
    await expect(vault.importSeedHex(seedHex, 'a'.repeat(14))).rejects.toThrow(/15/);
    await expect(vault.importSeedHex(seedHex, '🔐'.repeat(14))).rejects.toThrow(/15/);
    expect(vault.hasVault()).toBe(false);

    const created = await vault.createWallet('a'.repeat(15));
    expect(vault.hasVault()).toBe(true);
    expect(created.address).toMatch(/^zk1/);

    const imported = await vault.importSeedHex(seedHex, '🔐'.repeat(15));
    expect(imported.address).toMatch(/^zk1/);
  }, 30_000);

  it('preserves long pasted passphrase with leading/trailing spaces verbatim', async () => {
    const storage = createMemoryStorage();
    const vault = new ZekkoWebVault({ storage, iterations: TEST_ITERATIONS });
    const spacedPass = '  correct horse battery staple with spaces  ';

    const created = await vault.createWallet(spacedPass);
    const persistedSnapshot = storage.getItem(WEB_VAULT_STORAGE_KEY);
    expect(persistedSnapshot).not.toBeNull();
    vault.lock();

    // Trimmed passphrase MUST fail and leave stored vault untouched
    await expect(vault.unlock(spacedPass.trim())).rejects.toBeInstanceOf(VaultDecryptError);
    expect(storage.getItem(WEB_VAULT_STORAGE_KEY)).toBe(persistedSnapshot);
    expect(vault.isUnlocked()).toBe(false);

    // Exact passphrase with leading/trailing spaces MUST unlock cleanly
    const unlocked = await vault.unlock(spacedPass);
    expect(unlocked.address).toBe(created.address);
    expect(vault.isUnlocked()).toBe(true);
  }, 30_000);

  it('allows unlocking and importing legacy vaults with short (<15 char) passphrases', async () => {
    const shortLegacyPass = 'old-pw';
    const { json: legacyJson, address: legacyAddress } =
      await buildLegacyShortPassphraseVaultJson(shortLegacyPass);

    // Direct unlock of pre-existing stored vault with short passphrase
    const existingStorage = createMemoryStorage();
    existingStorage.setItem(WEB_VAULT_STORAGE_KEY, legacyJson);
    const existingVault = new ZekkoWebVault({
      storage: existingStorage,
      iterations: TEST_ITERATIONS,
    });
    const unlocked = await existingVault.unlock(shortLegacyPass);
    expect(unlocked.address).toBe(legacyAddress);

    // Importing legacy encrypted backup with short passphrase
    const importStorage = createMemoryStorage();
    const importVault = new ZekkoWebVault({
      storage: importStorage,
      iterations: TEST_ITERATIONS,
    });
    const imported = await importVault.importEncryptedBackup(legacyJson, shortLegacyPass);
    expect(imported.address).toBe(legacyAddress);
  }, 30_000);

  it('leaves the previous stored vault intact when unlock or backup import uses a wrong passphrase', async () => {
    const storage = createMemoryStorage();
    const vault = new ZekkoWebVault({ storage, iterations: TEST_ITERATIONS });
    const originalPass = 'original-passphrase-15+';
    const originalAccount = await vault.createWallet(originalPass);
    const originalRaw = storage.getItem(WEB_VAULT_STORAGE_KEY);
    expect(originalRaw).not.toBeNull();
    vault.lock();

    // Wrong passphrase on unlock keeps stored vault intact
    await expect(vault.unlock('wrong-passphrase-15+')).rejects.toBeInstanceOf(VaultDecryptError);
    expect(storage.getItem(WEB_VAULT_STORAGE_KEY)).toBe(originalRaw);

    // Wrong passphrase on backup import keeps stored vault intact
    const { json: otherBackup } = await buildLegacyShortPassphraseVaultJson('other-pw');
    await expect(
      vault.importEncryptedBackup(otherBackup, 'not-the-right-pass')
    ).rejects.toBeInstanceOf(VaultDecryptError);
    expect(storage.getItem(WEB_VAULT_STORAGE_KEY)).toBe(originalRaw);

    // Original vault still unlocks with original passphrase
    const unlocked = await vault.unlock(originalPass);
    expect(unlocked.address).toBe(originalAccount.address);
  }, 30_000);
});
