// SPDX-License-Identifier: MIT OR Apache-2.0
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: 'forks',
    include: ['test/**/*.test.ts'],
  },
});
