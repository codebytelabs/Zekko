// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Cross-surface parity tests verifying that Chrome extension 24-word BIP-39
 * create/restore derives the exact same zk1... address as `@zekko/provider`
 * (`ZekkoWebVault`), plus recovery-word reveal, password strength, and jargon guards.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  type StorageLike,
  type TestnetHybridScheme,
  ZekkoWebVault,
} from '@zekko/provider';
import {
  ACCOUNT_SCHEME_OPTIONS,
  cleanSeedHexInput,
  evaluatePasswordStrength,
  generateRandomSeedHex,
  isValidMnemonic,
  mnemonicToSeedHex,
  pickConfirmPositions,
  resolveWalletName,
  seedHexToMnemonic,
  splitMnemonicWords,
  suggestMnemonicWords,
} from '../lib/recovery';
import { restoreLocalHybridWalletFromSeed } from '../lib/sign';
import { keyIdHexToZkAddress } from '../lib/testnet';
import {
  DecryptError,
  loadWalletSeedHexByName,
  MIN_PBKDF2_ITERATIONS,
  saveWalletToStorage,
  type StoredWallet,
} from '../lib/wallet';

function createMemoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe('BIP-39 24-word parity with @zekko/provider ZekkoWebVault', () => {
  const ALL_SCHEMES: readonly TestnetHybridScheme[] = [
    'hybrid-ed25519-mldsa65',
    'hybrid-ed25519-mldsa87',
    'hybrid-secp256k1-mldsa65',
    'hybrid-secp256k1-mldsa87',
  ];

  test.each(ALL_SCHEMES)(
    'extension create/restore round-trip matches ZekkoWebVault for %s',
    async (scheme) => {
      const freshSeed = generateRandomSeedHex();
      expect(freshSeed).toMatch(/^[0-9a-f]{64}$/);

      const mnemonic = seedHexToMnemonic(freshSeed);
      const words = splitMnemonicWords(mnemonic);
      expect(words).toHaveLength(24);
      expect(isValidMnemonic(mnemonic)).toBe(true);

      // Restore via extension path (handles extra whitespace + mixed case)
      const messyPhrase = `  ${words.slice(0, 12).join('   ').toUpperCase()}\n${words
        .slice(12)
        .join('\t')}  `;
      expect(isValidMnemonic(messyPhrase)).toBe(true);
      const restoredSeed = mnemonicToSeedHex(messyPhrase);
      expect(restoredSeed).toBe(freshSeed);

      const extWallet = await restoreLocalHybridWalletFromSeed(scheme, restoredSeed);
      const extZkAddress = keyIdHexToZkAddress(extWallet.keyIdHex);

      // Restore via @zekko/provider ZekkoWebVault with the exact same 24 words
      const webVault = new ZekkoWebVault({
        storage: createMemoryStorage(),
        iterations: MIN_PBKDF2_ITERATIONS,
      });
      const webAccount = await webVault.importMnemonic(
        messyPhrase,
        'correct horse battery staple',
        scheme,
        'Parity Test'
      );

      expect(extZkAddress).toBe(webAccount.address);
      expect(extWallet.keyIdHex).toBe(webAccount.keyIdHex);
      expect(extWallet.ethAddress).toBe(webAccount.ethAddress);
    }
  );

  test('known vector seed derives identical zk1 address on extension and web vault', async () => {
    const vectorSeed = '42'.repeat(32);
    const phrase = seedHexToMnemonic(vectorSeed);
    expect(isValidMnemonic(phrase)).toBe(true);
    expect(mnemonicToSeedHex(phrase)).toBe(vectorSeed);

    const extWallet = await restoreLocalHybridWalletFromSeed(
      'hybrid-ed25519-mldsa65',
      mnemonicToSeedHex(phrase)
    );
    const extZk = keyIdHexToZkAddress(extWallet.keyIdHex);

    const webVault = new ZekkoWebVault({
      storage: createMemoryStorage(),
      iterations: MIN_PBKDF2_ITERATIONS,
    });
    const webAccount = await webVault.importMnemonic(
      phrase,
      'vector-wallet-pw',
      'hybrid-ed25519-mldsa65'
    );
    expect(extZk).toBe(webAccount.address);
  });

  test('rejects invalid word count, unknown words, and broken checksums', () => {
    const valid = seedHexToMnemonic('11'.repeat(32));
    const words = splitMnemonicWords(valid);

    expect(isValidMnemonic(words.slice(0, 23).join(' '))).toBe(false);
    expect(() => mnemonicToSeedHex(words.slice(0, 12).join(' '))).toThrow(/24/);

    const badWord = [...words];
    badWord[0] = 'notabip39word';
    expect(isValidMnemonic(badWord.join(' '))).toBe(false);
    expect(() => mnemonicToSeedHex(badWord.join(' '))).toThrow();

    const swapped = [...words];
    const tmp = swapped[0]!;
    swapped[0] = swapped[1]!;
    swapped[1] = tmp;
    expect(isValidMnemonic(swapped.join(' '))).toBe(false);
    expect(() => mnemonicToSeedHex(swapped.join(' '))).toThrow();

    expect(suggestMnemonicWords('aban').length).toBeGreaterThan(0);
    expect(suggestMnemonicWords('aban')[0]).toBe('abandon');
  });
});

describe('recovery reveal storage round-trip & helpers', () => {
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

  test('saveWalletToStorage + loadWalletSeedHexByName round-trips 24 recovery words securely', async () => {
    const seedHex = generateRandomSeedHex();
    const expectedWords = seedHexToMnemonic(seedHex);
    const wallet = await restoreLocalHybridWalletFromSeed('hybrid-ed25519-mldsa65', seedHex);
    const password = 'my-secure-wallet-pw';

    await saveWalletToStorage(
      'Main Wallet',
      wallet.address,
      {
        scheme: wallet.scheme,
        classicalPkHex: wallet.classicalPkHex,
        pqPkHex: wallet.pqPkHex,
        classicalSkHex: wallet.classicalSkHex,
        pqSkHex: wallet.pqSkHex,
        keyIdHex: wallet.keyIdHex,
        seedHex,
      },
      password
    );

    const snapshot = JSON.stringify(store.zekko_wallets);

    // Wrong password throws DecryptError and leaves storage untouched
    await expect(loadWalletSeedHexByName('Main Wallet', 'wrong-password')).rejects.toBeInstanceOf(
      DecryptError
    );
    expect(JSON.stringify(store.zekko_wallets)).toBe(snapshot);

    // Correct password reveals exact seed -> exact 24 words
    const revealedSeed = await loadWalletSeedHexByName('Main Wallet', password);
    expect(revealedSeed).toBe(seedHex);
    expect(seedHexToMnemonic(revealedSeed)).toBe(expectedWords);
  });

  test('legacy wallet without seedHex reports clear recovery-phrase error', async () => {
    const wallet = await restoreLocalHybridWalletFromSeed(
      'hybrid-ed25519-mldsa65',
      '22'.repeat(32)
    );
    const password = 'legacy-wallet-pw';
    await saveWalletToStorage(
      'Legacy',
      wallet.address,
      {
        scheme: wallet.scheme,
        classicalPkHex: wallet.classicalPkHex,
        pqPkHex: wallet.pqPkHex,
        classicalSkHex: wallet.classicalSkHex,
        pqSkHex: wallet.pqSkHex,
        keyIdHex: wallet.keyIdHex,
      },
      password
    );

    await expect(loadWalletSeedHexByName('Legacy', password)).rejects.toThrow(
      /created before recovery phrase support/i
    );
    expect((store.zekko_wallets as StoredWallet[])[0]!.name).toBe('Legacy');
  });

  test('password strength, confirm positions, seed cleaning, and wallet naming', () => {
    expect(evaluatePasswordStrength('').score).toBe(0);
    expect(evaluatePasswordStrength('short123').label).toBe('Weak');
    expect(evaluatePasswordStrength('aaaaaaaaaaaa').label).toBe('Weak');
    expect(evaluatePasswordStrength('abcdefghijkl').label).toBe('Fair');
    expect(evaluatePasswordStrength('Abcdefghijkl1').label).toBe('Good');
    expect(evaluatePasswordStrength('correct horse battery staple').label).toBe('Strong');

    const pos = pickConfirmPositions();
    expect(pos).toHaveLength(3);
    expect(new Set(pos).size).toBe(3);
    expect(pos[0]).toBeLessThan(pos[1]);
    expect(pos[1]).toBeLessThan(pos[2]);
    for (const p of pos) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThan(24);
    }

    expect(cleanSeedHexInput('  0x' + 'ab'.repeat(32) + ' ')).toBe('ab'.repeat(32));
    expect(resolveWalletName('', [])).toBe('Wallet 1');
    expect(resolveWalletName('', ['Wallet 1', 'Wallet 2'])).toBe('Wallet 3');
    expect(resolveWalletName('  Savings  ', ['Wallet 1'])).toBe('Savings');
  });

  test('extension src/ contains zero banned jargon strings', () => {
    const srcRoot = path.join(__dirname, '..');
    const forbidden = new RegExp(
      [
        'EVM-' + 'Compatible',
        'EVM Key ' + 'Binding',
        'Cat ' + '3',
        'Cat ' + '5',
        'Web ' + 'Vault',
      ].join('|'),
      'i'
    );

    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== '__tests__') files.push(...walk(full));
        } else if (/\.(ts|tsx)$/.test(e.name)) {
          files.push(full);
        }
      }
      return files;
    };

    for (const file of walk(srcRoot)) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(forbidden);
    }

    expect(ACCOUNT_SCHEME_OPTIONS[0]?.label).toBe('Standard (recommended)');
  });
});
