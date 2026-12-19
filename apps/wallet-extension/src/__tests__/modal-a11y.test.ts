// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Escape-close contract for extension dialogs (Playwright popup e2e skipped — see e2e/README.md).
 * Source-level guard so Escape wiring cannot regress silently.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', 'components');

function read(name: string): string {
  return fs.readFileSync(path.join(root, name), 'utf8');
}

describe('modal Escape a11y', () => {
  test('CreateWalletModal listens for Escape and calls onClose', () => {
    const src = read('CreateWalletModal.tsx');
    expect(src).toMatch(/e\.key === ['"]Escape['"]/);
    expect(src).toMatch(/document\.addEventListener\(['"]keydown['"]/);
    expect(src).toMatch(/onClose\(\)/);
  });

  test('RestoreWalletModal listens for Escape and calls onClose', () => {
    const src = read('RestoreWalletModal.tsx');
    expect(src).toMatch(/e\.key === ['"]Escape['"]/);
    expect(src).toMatch(/document\.addEventListener\(['"]keydown['"]/);
    expect(src).toMatch(/onClose\(\)/);
  });

  test('ApprovalModal listens for Escape and calls onResolve reject', () => {
    const src = read('ApprovalModal.tsx');
    expect(src).toMatch(/e\.key === ['"]Escape['"]/);
    expect(src).toMatch(/document\.addEventListener\(['"]keydown['"]/);
    expect(src).toMatch(/approved:\s*false/);
  });
});
