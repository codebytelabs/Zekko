// SPDX-License-Identifier: MIT OR Apache-2.0
/** Jest — unit tests for local PQ WASM crypto / vault storage / provider bridge / UI a11y. */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/__tests__/**/*.test.ts'],
  moduleNameMapper: {
    '^@zekko/pq-sdk$': '<rootDir>/../../packages/pq-sdk/src/index.ts',
    '^@zekko/provider$': '<rootDir>/../../packages/zekko-provider/src/index.ts',
    '^@zekko/design-tokens$': '<rootDir>/../../packages/design-tokens/src/index.ts',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transformIgnorePatterns: ['/node_modules/(?!(@scure|@noble)/)'],
  transform: {
    '^.+\\.[tj]sx?$': [
      'ts-jest',
      {
        tsconfig: {
          module: 'commonjs',
          allowJs: true,
          esModuleInterop: true,
          strict: true,
        },
      },
    ],
  },
};
