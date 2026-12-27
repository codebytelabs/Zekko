// SPDX-License-Identifier: MIT OR Apache-2.0
import { describe, expect, it } from 'vitest';
import { deriveKeypairFromSeed, initPqSdk } from '@zekko/pq-sdk';
import {
  BIP39_WORDLIST,
  buildVaultAad,
  createMemoryStorage,
  isValidMnemonic,
  keyIdHexToZkAddress,
  MNEMONIC_WORD_COUNT,
  mnemonicToSeedHex,
  normalizeMnemonic,
  previewAccountFromMnemonic,
  seedHexToMnemonic,
  type StoredWebVault,
  suggestMnemonicWords,
  VaultDecryptError,
  WEB_VAULT_SCHEMA_VERSION,
  WEB_VAULT_STORAGE_KEY,
  ZekkoWebVault,
} from '../src/index.js';

const TEST_ITERATIONS = 100_000;

/**
 * Official BIP-39 256-bit entropy test vectors (trezor/python-mnemonic vectors.json).
 */
const BIP39_256_VECTORS: readonly { entropyHex: string; mnemonic: string }[] = [
  {
    entropyHex: '0000000000000000000000000000000000000000000000000000000000000000',
    mnemonic:
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art',
  },
  {
    entropyHex: '7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f',
    mnemonic:
      'legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title',
  },
  {
    entropyHex: '8080808080808080808080808080808080808080808080808080808080808080',
    mnemonic:
      'letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless',
  },
  {
    entropyHex: 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    mnemonic:
      'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo vote',
  },
  {
    entropyHex: '066dca1a2bb7e8a1db2832148ce9933eea0f3ac9548d793112d9a95c9407efad',
    mnemonic:
      'all hour make first leader extend hole alien behind guard gospel lava path output census museum junior mass reopen famous sing advance salt reform',
  },
  {
    entropyHex: 'f585c11aec520db57dd353c69554b21a89b20fb0650966fa0a9d6f74fd989d8f',
    mnemonic:
      'void come effort suffer camp survey warrior heavy shoot primary clutch crush open amazing screen patrol group space point ten exist slush involve unfold',
  },
];

describe('BIP-39 24-word mnemonic conversion', () => {
  it('exports the canonical 2,048-word English BIP-39 wordlist and suggestions helper', () => {
    expect(BIP39_WORDLIST).toHaveLength(2048);
    expect(BIP39_WORDLIST[0]).toBe('abandon');
    expect(BIP39_WORDLIST[2047]).toBe('zoo');
    expect(MNEMONIC_WORD_COUNT).toBe(24);
    expect(suggestMnemonicWords('aba', 5)).toEqual(['abandon']);
    expect(suggestMnemonicWords('AB', 3).length).toBeGreaterThanOrEqual(3);
    expect(suggestMnemonicWords('', 5)).toEqual([]);
  });

  it('matches official BIP-39 256-bit test vectors in both directions', () => {
    for (const vec of BIP39_256_VECTORS) {
      expect(seedHexToMnemonic(vec.entropyHex)).toBe(vec.mnemonic);
      expect(seedHexToMnemonic(`0x${vec.entropyHex.toUpperCase()}`)).toBe(vec.mnemonic);
      expect(isValidMnemonic(vec.mnemonic)).toBe(true);
      expect(mnemonicToSeedHex(vec.mnemonic)).toBe(vec.entropyHex);
    }
  });

  it('normalizes extra whitespace, newlines, tabs, and uppercase', () => {
    const vec = BIP39_256_VECTORS[4];
    if (!vec) throw new Error('missing vector');
    const messy = `  ${vec.mnemonic.toUpperCase().replaceAll(' ', '   \n\t ')}  `;
    expect(normalizeMnemonic(messy)).toBe(vec.mnemonic);
    expect(isValidMnemonic(messy)).toBe(true);
    expect(mnemonicToSeedHex(messy)).toBe(vec.entropyHex);
  });

  it('rejects wrong word count, unknown words, and bad checksum without leaking input', () => {
    const vec = BIP39_256_VECTORS[0];
    if (!vec) throw new Error('missing vector');
    const words = vec.mnemonic.split(' ');

    // 12 words is valid BIP-39 generally, but rejected for Zekko's 24-word (256-bit) seeds
    const twelveWords =
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    expect(isValidMnemonic(twelveWords)).toBe(false);
    expect(() => mnemonicToSeedHex(twelveWords)).toThrow(/24 words/);

    // Invalid word
    const badWord = [...words.slice(0, 23), 'notawordxyz'].join(' ');
    expect(isValidMnemonic(badWord)).toBe(false);
    let caughtBadWord = '';
    try {
      mnemonicToSeedHex(badWord);
    } catch (err) {
      caughtBadWord = err instanceof Error ? err.message : String(err);
    }
    expect(caughtBadWord).toMatch(/Invalid recovery phrase/i);
    expect(caughtBadWord).not.toContain('notawordxyz');

    // Invalid checksum (last word changed from 'art' to 'about')
    const badChecksum = [...words.slice(0, 23), 'about'].join(' ');
    expect(isValidMnemonic(badChecksum)).toBe(false);
    expect(() => mnemonicToSeedHex(badChecksum)).toThrow(/checksum/i);

    // Invalid seed hex
    expect(() => seedHexToMnemonic('deadbeef')).toThrow(/64-character/);
    let caughtSeed = '';
    try {
      seedHexToMnemonic('ab'.repeat(31) + 'zz');
    } catch (err) {
      caughtSeed = err instanceof Error ? err.message : String(err);
    }
    expect(caughtSeed).not.toContain('ababab');
  });

  it('round-trips identically with deriveKeypairFromSeed and ZekkoWebVault', async () => {
    await initPqSdk();
    const seedHex = '066dca1a2bb7e8a1db2832148ce9933eea0f3ac9548d793112d9a95c9407efad';
    const phrase = seedHexToMnemonic(seedHex);

    const directKp = deriveKeypairFromSeed('hybrid-ed25519-mldsa65', seedHex);
    const directAddr = keyIdHexToZkAddress(directKp.keyIdHex);

    // Live preview without persisting
    const preview = await previewAccountFromMnemonic(phrase, 'hybrid-ed25519-mldsa65');
    expect(preview.address).toBe(directAddr);

    // Import via seedHex on vault A, reveal 24 words, import via mnemonic on fresh vault B
    const storageA = createMemoryStorage();
    const vaultA = new ZekkoWebVault({ storage: storageA, iterations: TEST_ITERATIONS });
    const acctA = await vaultA.importSeedHex(seedHex, 'password-12+', 'hybrid-ed25519-mldsa65', 'Main');
    expect(acctA.address).toBe(directAddr);
    expect(acctA.label).toBe('Main');

    // Wrong password rejected by revealMnemonic
    await expect(vaultA.revealMnemonic('wrong-password')).rejects.toBeInstanceOf(VaultDecryptError);

    // Correct password reveals exact 24 words
    const revealed = await vaultA.revealMnemonic('password-12+');
    expect(revealed).toBe(phrase);

    // Plaintext mnemonic and seedHex never appear unencrypted in storage
    const rawStorage = storageA.getItem(WEB_VAULT_STORAGE_KEY) ?? '';
    expect(rawStorage).not.toContain('all hour make');
    expect(rawStorage).not.toContain(seedHex);

    // Fresh vault restores exact same address from 24 words
    const vaultB = new ZekkoWebVault({ storage: createMemoryStorage(), iterations: TEST_ITERATIONS });
    const acctB = await vaultB.importMnemonic(revealed, 'different-pass-12', 'hybrid-ed25519-mldsa65');
    expect(acctB.address).toBe(acctA.address);

    // createWallet now generates seed-backed vaults that can reveal their 24 words
    const vaultC = new ZekkoWebVault({ storage: createMemoryStorage(), iterations: TEST_ITERATIONS });
    const acctC = await vaultC.createWallet('fresh-wallet-pass');
    const createdWords = await vaultC.revealMnemonic('fresh-wallet-pass');
    expect(isValidMnemonic(createdWords)).toBe(true);

    const vaultD = new ZekkoWebVault({ storage: createMemoryStorage(), iterations: TEST_ITERATIONS });
    const acctD = await vaultD.importMnemonic(createdWords, 'restored-pass-12');
    expect(acctD.address).toBe(acctC.address);

    // exportEncryptedBackupFromSeed builds valid backup without persisting
    const emptyStorage = createMemoryStorage();
    const vaultE = new ZekkoWebVault({ storage: emptyStorage, iterations: TEST_ITERATIONS });
    const backupJson = await vaultE.exportEncryptedBackupFromSeed(
      seedHex,
      'backup-pass-12',
      'hybrid-secp256k1-mldsa65',
      'Backup'
    );
    expect(emptyStorage.getItem(WEB_VAULT_STORAGE_KEY)).toBeNull();
    expect(backupJson).not.toContain(seedHex);
    const restoredBackup = await vaultE.importEncryptedBackup(backupJson, 'backup-pass-12');
    expect(restoredBackup.label).toBe('Backup');
    expect(restoredBackup.ethAddress).toMatch(/^0x[0-9a-f]{40}$/);
  }, 45_000);

  it('reveals 24 words for a legacy v1 vault with seedHex and handles seedless v1 vaults cleanly', async () => {
    await initPqSdk();
    const seedHex = '77'.repeat(32);
    const scheme = 'hybrid-ed25519-mldsa65' as const;
    const kp = deriveKeypairFromSeed(scheme, seedHex);
    const address = keyIdHexToZkAddress(kp.keyIdHex);

    const makeLegacy = async (withSeed: boolean): Promise<string> => {
      const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const keyMaterial = await globalThis.crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode('legacy-pw'),
        'PBKDF2',
        false,
        ['deriveKey']
      );
      const aesKey = await globalThis.crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: TEST_ITERATIONS, hash: 'SHA-256' },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt']
      );
      const aad = buildVaultAad(scheme, address);
      const secrets: Record<string, string> = {
        scheme,
        classicalPkHex: kp.classicalPkHex,
        pqPkHex: kp.pqPkHex,
        classicalSkHex: kp.classicalSkHex,
        pqSkHex: kp.pqSkHex,
        keyIdHex: kp.keyIdHex,
      };
      if (withSeed) {
        secrets['seedHex'] = seedHex;
      }
      const ciphertextBuf = await globalThis.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aad as unknown as ArrayBuffer },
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
      return JSON.stringify(stored);
    };

    const withSeedStorage = createMemoryStorage();
    withSeedStorage.setItem(WEB_VAULT_STORAGE_KEY, await makeLegacy(true));
    const withSeedVault = new ZekkoWebVault({ storage: withSeedStorage, iterations: TEST_ITERATIONS });
    const unlocked = await withSeedVault.unlock('legacy-pw');
    expect(unlocked.address).toBe(address);
    const words = await withSeedVault.revealMnemonic('legacy-pw');
    expect(words).toBe(seedHexToMnemonic(seedHex));

    const seedlessStorage = createMemoryStorage();
    seedlessStorage.setItem(WEB_VAULT_STORAGE_KEY, await makeLegacy(false));
    const seedlessVault = new ZekkoWebVault({ storage: seedlessStorage, iterations: TEST_ITERATIONS });
    await seedlessVault.unlock('legacy-pw');
    await expect(seedlessVault.revealMnemonic('legacy-pw')).rejects.toThrow(/without a recovery seed/i);
  }, 30_000);
});
