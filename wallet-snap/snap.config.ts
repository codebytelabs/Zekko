import { SnapConfig } from '@metamask/snaps-cli';

const config: SnapConfig = {
  bundler: 'webpack',
  input: './src/index.ts',
  server: {
    port: 9000,
  },
  polyfills: {
    buffer: true,
    crypto: true,
  },
};

export default config;
