/** Jest — unit tests for local PQ WASM crypto / vault storage / UI a11y. */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/__tests__/**/*.test.ts'],
  moduleNameMapper: {
    '^@zekko/pq-sdk$': '<rootDir>/../../packages/pq-sdk/src/index.ts',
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
