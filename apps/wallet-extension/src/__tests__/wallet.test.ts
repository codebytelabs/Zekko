// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Unit tests: vault crypto round-trip, AAD tamper rejection, PBKDF2 bounds,
 * in-place scrubWallet, storage migration hardening, address validation, formatting.
 */

import fs from 'node:fs';
import path from 'node:path';
import { BECH32_CHARSET, isValidZk1Address, shortenAddress } from '../lib/address';
import { feeZkoToZek, formatZek, MIN_FEE_ZEK, zkoToZek } from '../lib/format';
import {
  countCodePoints,
  type DecryptedWallet,
  decryptSeed,
  DecryptError,
  encryptSeed,
  loadWalletsFromStorage,
  MAX_PBKDF2_ITERATIONS,
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  MIN_PBKDF2_ITERATIONS,
  PBKDF2_ITERATIONS,
  saveWalletToStorage,
  scrubWallet,
  type StoredWallet,
  validateNewVaultPassphrase,
  type VaultAadInput,
  WALLET_SCHEMA_VERSION,
  type WalletSecrets,
} from '../lib/wallet';

describe('bech32 charset + address validation', () => {
  test('charset matches BIP-173', () => {
    expect(BECH32_CHARSET).toBe('qpzry9x8gf2tvdw0s3jn54khce6mua7l');
    expect(BECH32_CHARSET).not.toMatch(/[1bio]/);
  });

  test('accepts well-formed zk1 shape', () => {
    const payload = 'q'.repeat(58);
    expect(isValidZk1Address(`zk1${payload}`)).toBe(true);
    expect(isValidZk1Address(`ZK1${payload.toUpperCase()}`)).toBe(true);
  });

  test('rejects wrong length / charset / prefix', () => {
    expect(isValidZk1Address('zk1' + 'q'.repeat(57))).toBe(false);
    expect(isValidZk1Address('zk1' + 'b'.repeat(58))).toBe(false); // b not in charset
    expect(isValidZk1Address('bc1' + 'q'.repeat(58))).toBe(false);
    expect(isValidZk1Address('0x' + 'ab'.repeat(20))).toBe(false);
  });

  test('shortenAddress', () => {
    const a = 'zk1' + 'q'.repeat(58);
    expect(shortenAddress(a, 6, 4)).toMatch(/^zk1qqq…qqqq$/);
  });
});

describe('formatting', () => {
  test('formatZek whole + frac', () => {
    expect(formatZek('1000000000000000000')).toBe('1');
    expect(formatZek('1500000000000000000', 2)).toBe('1.50');
    expect(formatZek(null)).toBe('0');
    expect(formatZek('abc')).toBe('0');
  });

  test('zkoToZek / fee', () => {
    expect(zkoToZek('1')).toBe('1000000000000000000');
    expect(zkoToZek('0.001')).toBe(MIN_FEE_ZEK);
    expect(feeZkoToZek(0.001)).toBe(MIN_FEE_ZEK);
    expect(BigInt(feeZkoToZek(0.005))).toBeGreaterThan(BigInt(MIN_FEE_ZEK));
  });
});

describe('PBKDF2 + AES-GCM round-trip & AAD binding', () => {
  const edSecrets: WalletSecrets = {
    scheme: 'hybrid-ed25519-mldsa65',
    classicalPkHex: 'a'.repeat(64),
    pqPkHex: 'b'.repeat(100),
    classicalSkHex: 'c'.repeat(64),
    pqSkHex: 'd'.repeat(200),
    keyIdHex: 'e'.repeat(64),
  };

  const secpSecrets: WalletSecrets = {
    scheme: 'hybrid-secp256k1-mldsa65',
    classicalPkHex: 'a'.repeat(66),
    pqPkHex: 'b'.repeat(100),
    classicalSkHex: 'c'.repeat(64),
    pqSkHex: 'd'.repeat(200),
    keyIdHex: 'e'.repeat(64),
    ethAddress: '0x' + 'f'.repeat(40),
  };

  test('encrypt/decrypt hybrid-ed25519-mldsa65 secrets with 600k iterations and AAD', async () => {
    const aad: VaultAadInput = {
      name: 'pq-ed-1',
      address: edSecrets.keyIdHex,
      scheme: edSecrets.scheme,
      schema: WALLET_SCHEMA_VERSION,
    };
    const enc = await encryptSeed(edSecrets, 'test-passphrase-ok', PBKDF2_ITERATIONS, aad);
    expect(enc.iterations).toBe(PBKDF2_ITERATIONS);
    expect(enc.salt).toHaveLength(16);
    expect(enc.iv).toHaveLength(12);
    expect(enc.ciphertext.length).toBeGreaterThan(16);
    expect(WALLET_SCHEMA_VERSION).toBe(4);

    const out = await decryptSeed(enc, 'test-passphrase-ok', aad);
    expect(out.scheme).toBe('hybrid-ed25519-mldsa65');
    expect(out.classicalSkHex).toBe(edSecrets.classicalSkHex);
    expect(out.pqSkHex).toBe(edSecrets.pqSkHex);
    expect(out.keyIdHex).toBe(edSecrets.keyIdHex);
  });

  test('wrong passphrase → DecryptError', async () => {
    const aad: VaultAadInput = {
      name: 'pq-secp-1',
      address: secpSecrets.ethAddress!,
      scheme: secpSecrets.scheme,
      schema: WALLET_SCHEMA_VERSION,
    };
    const enc = await encryptSeed(secpSecrets, 'correct-horse', MIN_PBKDF2_ITERATIONS, aad);
    await expect(decryptSeed(enc, 'wrong-pass', aad)).rejects.toBeInstanceOf(DecryptError);
  });

  test('hybrid-secp256k1-mldsa65 secrets round-trip with AAD', async () => {
    const aad: VaultAadInput = {
      name: 'pq-secp-2',
      address: secpSecrets.ethAddress!,
      scheme: secpSecrets.scheme,
      schema: WALLET_SCHEMA_VERSION,
    };
    const enc = await encryptSeed(secpSecrets, 'hybrid-pass-12', MIN_PBKDF2_ITERATIONS, aad);
    const out = await decryptSeed(enc, 'hybrid-pass-12', aad);
    expect(out.scheme).toBe('hybrid-secp256k1-mldsa65');
    expect(out.ethAddress).toBe(secpSecrets.ethAddress);
    expect(out.classicalSkHex).toBe(secpSecrets.classicalSkHex);
    expect(out.pqSkHex).toBe(secpSecrets.pqSkHex);
  });

  test('AAD tamper rejection: mutating name, address, scheme, schema, iterations, or omitting AAD fails', async () => {
    const aad: VaultAadInput = {
      name: 'vault-primary',
      address: secpSecrets.ethAddress!,
      scheme: secpSecrets.scheme,
      schema: WALLET_SCHEMA_VERSION,
    };
    const enc = await encryptSeed(secpSecrets, 'aad-passphrase', MIN_PBKDF2_ITERATIONS, aad);

    await expect(
      decryptSeed(enc, 'aad-passphrase', { ...aad, name: 'vault-evil' })
    ).rejects.toBeInstanceOf(DecryptError);

    await expect(
      decryptSeed(enc, 'aad-passphrase', { ...aad, address: '0x' + '0'.repeat(40) })
    ).rejects.toBeInstanceOf(DecryptError);

    await expect(
      decryptSeed(enc, 'aad-passphrase', { ...aad, scheme: 'hybrid-ed25519-mldsa65' })
    ).rejects.toBeInstanceOf(DecryptError);

    await expect(
      decryptSeed(enc, 'aad-passphrase', { ...aad, schema: WALLET_SCHEMA_VERSION - 1 })
    ).rejects.toBeInstanceOf(DecryptError);

    await expect(
      decryptSeed({ ...enc, iterations: MIN_PBKDF2_ITERATIONS + 1 }, 'aad-passphrase', aad)
    ).rejects.toBeInstanceOf(DecryptError);

    // Stripping AAD altogether must also fail GCM tag verification
    await expect(decryptSeed(enc, 'aad-passphrase')).rejects.toBeInstanceOf(DecryptError);
  });

  test('legacy iteration default when iterations omitted', async () => {
    const blob = await encryptSeed(edSecrets, 'legacy-iter', MIN_PBKDF2_ITERATIONS);
    const { iterations: _i, ...legacy } = blob;
    const out = await decryptSeed(legacy, 'legacy-iter');
    expect(out.classicalSkHex).toBe(edSecrets.classicalSkHex);
  });

  test('rejects out-of-bounds PBKDF2 iterations BEFORE calling deriveKey', async () => {
    const enc = await encryptSeed(edSecrets, 'bounds-pass', MIN_PBKDF2_ITERATIONS);
    const deriveSpy = jest.spyOn(crypto.subtle, 'deriveKey');

    const badValues = [
      0,
      1,
      -100_000,
      MIN_PBKDF2_ITERATIONS - 1,
      MAX_PBKDF2_ITERATIONS + 1,
      10_000_000,
      100_000.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];

    try {
      for (const bad of badValues) {
        await expect(
          decryptSeed({ ...enc, iterations: bad }, 'bounds-pass')
        ).rejects.toBeInstanceOf(DecryptError);
      }
      expect(deriveSpy).not.toHaveBeenCalled();
    } finally {
      deriveSpy.mockRestore();
    }
  });
});

describe('scrubWallet in-place zeroing', () => {
  test('scrubWallet clears secret fields in-place and returns the same reference', () => {
    const wallet: DecryptedWallet = {
      name: 'hot-vault',
      address: '0x' + 'a'.repeat(40),
      scheme: 'hybrid-secp256k1-mldsa65',
      classicalPkHex: '1'.repeat(66),
      pqPkHex: '2'.repeat(100),
      classicalSkHex: 'secret-classical-sk',
      pqSkHex: 'secret-pq-sk',
      keyIdHex: '3'.repeat(64),
      ethAddress: '0x' + 'a'.repeat(40),
      seedHex: 'secret-seed-hex',
    };

    const returned = scrubWallet(wallet);
    expect(returned).toBe(wallet);
    expect(wallet.classicalSkHex).toBe('');
    expect(wallet.pqSkHex).toBe('');
    expect(wallet.seedHex).toBe('');
    // Public metadata stays intact
    expect(wallet.name).toBe('hot-vault');
    expect(wallet.classicalPkHex).toBe('1'.repeat(66));
  });

  test('Array.prototype.forEach(scrubWallet) scrubs every wallet in-place', () => {
    const w1: DecryptedWallet = {
      name: 'w1',
      address: 'e'.repeat(64),
      scheme: 'hybrid-ed25519-mldsa65',
      classicalPkHex: 'a'.repeat(64),
      pqPkHex: 'b'.repeat(100),
      classicalSkHex: 'sk1',
      pqSkHex: 'pq1',
      keyIdHex: 'e'.repeat(64),
      seedHex: 'seed1',
    };
    const list = [w1];
    list.forEach(scrubWallet);
    expect(w1.classicalSkHex).toBe('');
    expect(w1.pqSkHex).toBe('');
    expect(w1.seedHex).toBe('');
  });
});

describe('storage AAD verification & legacy migration trust model', () => {
  let store: Record<string, unknown>;
  const origChrome = (globalThis as { chrome?: unknown }).chrome;

  beforeEach(() => {
    store = {};
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { lastError: undefined },
      storage: {
        local: {
          get: (keys: string[], cb: (res: Record<string, unknown>) => void) => {
            const out: Record<string, unknown> = {};
            for (const k of keys) out[k] = store[k];
            cb(out);
          },
          set: (items: Record<string, unknown>, cb: () => void) => {
            Object.assign(store, items);
            cb();
          },
        },
      },
    };
  });

  afterEach(() => {
    if (origChrome === undefined) {
      delete (globalThis as { chrome?: unknown }).chrome;
    } else {
      (globalThis as { chrome?: unknown }).chrome = origChrome;
    }
  });

  test('saveWalletToStorage binds AAD and tampering storage metadata fails unlock', async () => {
    const secrets: WalletSecrets = {
      scheme: 'hybrid-secp256k1-mldsa65',
      classicalPkHex: 'a'.repeat(66),
      pqPkHex: 'b'.repeat(100),
      classicalSkHex: 'c'.repeat(64),
      pqSkHex: 'd'.repeat(200),
      keyIdHex: 'e'.repeat(64),
      ethAddress: '0x' + '9'.repeat(40),
    };
    const pass = 'strong-pass-999';
    await saveWalletToStorage('custody-1', secrets.ethAddress!, secrets, pass);

    const wallets = store.zekko_wallets as StoredWallet[];
    expect(wallets).toHaveLength(1);
    expect(wallets[0]!.schema).toBe(WALLET_SCHEMA_VERSION);

    // Tamper address in storage
    const tamperedAddress: StoredWallet[] = [
      { ...wallets[0]!, address: '0x' + '0'.repeat(40) },
    ];
    store.zekko_wallets = tamperedAddress;
    await expect(loadWalletsFromStorage(pass)).rejects.toBeInstanceOf(DecryptError);

    // Downgrade schema from 4 to 3 in storage -> must STILL fail because ciphertext requires AAD
    const downgradedSchema: StoredWallet[] = [{ ...wallets[0]!, schema: 3 }];
    store.zekko_wallets = downgradedSchema;
    await expect(loadWalletsFromStorage(pass)).rejects.toBeInstanceOf(DecryptError);

    // Restore original -> unlocks cleanly
    store.zekko_wallets = wallets;
    const loaded = await loadWalletsFromStorage(pass);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]!.address).toBe(secrets.ethAddress);
    expect(loaded[0]!.scheme).toBe('hybrid-secp256k1-mldsa65');
  });

  test('15-code-point creation floor preserves spaces/unicode and never locks out legacy short vaults', async () => {
    expect(MIN_NEW_VAULT_PASSPHRASE_LENGTH).toBe(15);
    expect(countCodePoints('🔐'.repeat(14))).toBe(14);
    expect(countCodePoints('🔐'.repeat(15))).toBe(15);
    expect(validateNewVaultPassphrase('a'.repeat(14))).not.toBeNull();
    expect(validateNewVaultPassphrase('a'.repeat(15))).toBeNull();
    expect(validateNewVaultPassphrase('🔐'.repeat(14))).not.toBeNull();
    expect(validateNewVaultPassphrase('🔐'.repeat(15))).toBeNull();

    const secrets: WalletSecrets = {
      scheme: 'hybrid-ed25519-mldsa65',
      classicalPkHex: 'a'.repeat(64),
      pqPkHex: 'b'.repeat(100),
      classicalSkHex: 'c'.repeat(64),
      pqSkHex: 'd'.repeat(200),
      keyIdHex: 'e'.repeat(64),
    };

    // New wallet creation rejects 14 code points (ASCII & emoji)
    await expect(
      saveWalletToStorage('short-ascii', secrets.keyIdHex, secrets, 'a'.repeat(14))
    ).rejects.toThrow(/15/);
    await expect(
      saveWalletToStorage('short-emoji', secrets.keyIdHex, secrets, '🔐'.repeat(14))
    ).rejects.toThrow(/15/);

    // Long pasted passphrase with leading/trailing spaces survives verbatim
    const spacedPass = '  zekko long passphrase with spaces  ';
    await saveWalletToStorage('spaced-vault', secrets.keyIdHex, secrets, spacedPass);
    const snapshot = JSON.stringify(store.zekko_wallets);

    // Wrong (trimmed) passphrase fails and leaves stored vault intact
    await expect(loadWalletsFromStorage(spacedPass.trim())).rejects.toBeInstanceOf(DecryptError);
    expect(JSON.stringify(store.zekko_wallets)).toBe(snapshot);

    // Exact spaced passphrase unlocks
    const unlockedSpaced = await loadWalletsFromStorage(spacedPass);
    expect(unlockedSpaced).toHaveLength(1);
    expect(unlockedSpaced[0]!.name).toBe('spaced-vault');

    // Legacy encrypted v3 & v4 wallets with short (<15 char) passphrases still unlock cleanly
    const shortLegacyPass = 'old-pw';
    const legacyEnc = await encryptSeed(secrets, shortLegacyPass, MIN_PBKDF2_ITERATIONS);
    const legacyRecord: StoredWallet = {
      name: 'legacy-short',
      address: secrets.keyIdHex,
      scheme: secrets.scheme,
      encrypted: legacyEnc,
      schema: 3,
    };
    store.zekko_wallets = [legacyRecord];

    const unlockedLegacy = await loadWalletsFromStorage(shortLegacyPass);
    expect(unlockedLegacy).toHaveLength(1);
    expect(unlockedLegacy[0]!.name).toBe('legacy-short');
    expect(unlockedLegacy[0]!.address).toBe(secrets.keyIdHex);
  });

  test('legacy schema v3 migration trusts decrypted secrets.scheme and derived address over spoofed metadata', async () => {
    const secrets: WalletSecrets = {
      scheme: 'hybrid-secp256k1-mldsa65',
      classicalPkHex: 'a'.repeat(66),
      pqPkHex: 'b'.repeat(100),
      classicalSkHex: 'c'.repeat(64),
      pqSkHex: 'd'.repeat(200),
      keyIdHex: 'e'.repeat(64),
      ethAddress: '0x' + '7'.repeat(40),
    };
    const legacyEncrypted = await encryptSeed(secrets, 'migrate-pass', MIN_PBKDF2_ITERATIONS);
    // Attacker spoofed unauthenticated storage metadata (wrong scheme + wrong address)
    const legacyRecord: StoredWallet = {
      name: 'legacy-1',
      address: '0x' + '0'.repeat(40),
      scheme: 'hybrid-ed25519-mldsa65',
      encrypted: legacyEncrypted,
      schema: 3,
    };
    store.zekko_wallets = [legacyRecord];

    const loaded = await loadWalletsFromStorage('migrate-pass');
    expect(loaded).toHaveLength(1);
    expect(loaded[0]!.scheme).toBe('hybrid-secp256k1-mldsa65');
    expect(loaded[0]!.address).toBe(secrets.ethAddress);

    // Persisted record must now be upgraded to schema v4 with trusted metadata + AAD
    const persisted = (store.zekko_wallets as StoredWallet[])[0]!;
    expect(persisted.schema).toBe(WALLET_SCHEMA_VERSION);
    expect(persisted.scheme).toBe('hybrid-secp256k1-mldsa65');
    expect(persisted.address).toBe(secrets.ethAddress);
    expect(persisted.encrypted.iterations).toBe(PBKDF2_ITERATIONS);
  });
});

describe('extension security hygiene contracts', () => {
  test('WalletView clears passphrase state immediately in afterUnlock', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '..', 'components', 'WalletView.tsx'),
      'utf8'
    );
    expect(src).not.toMatch(/setPassphrase\(\s*pass\s*\)/);
    expect(src).toMatch(/afterUnlock[\s\S]*?setPassphrase\(['"]['"]\)/);
  });

  test('manifest.json enforces strict least-privilege CSP and origin allowlist', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', '..', 'manifest.json'), 'utf8')
    ) as {
      content_security_policy?: { extension_pages?: string };
      host_permissions?: string[];
      content_scripts?: Array<{ matches?: string[]; js?: string[] }>;
    };
    const csp = manifest.content_security_policy?.extension_pages ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain('https://*.zekko.network');
    expect(csp).toContain('http://127.0.0.1:*');
    expect(csp).toContain('http://localhost:*');
    const connectSrc = csp.match(/connect-src\s+([^;]+)/)?.[1] ?? '';
    const connectTokens = connectSrc.trim().split(/\s+/);
    for (const tok of connectTokens) {
      expect(['*', 'https:', 'http:', 'http://*:*', 'https://*:*', 'http://*', 'https://*']).not.toContain(tok);
    }

    const blob = JSON.stringify(manifest);
    expect(blob).not.toContain('<all_urls>');
    expect(blob).not.toContain('*://*/*');
    expect(manifest.content_scripts?.[0]?.js).toEqual(['content.js']);
  });
});
