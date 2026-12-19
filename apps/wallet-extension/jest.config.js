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
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: {
          module: 'commonjs',
          esModuleInterop: true,
          strict: true,
        },
      },
    ],
  },
};
