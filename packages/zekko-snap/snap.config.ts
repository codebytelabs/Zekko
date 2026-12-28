// SPDX-License-Identifier: MIT OR Apache-2.0
import type { SnapConfig } from '@metamask/snaps-cli';
import { resolve } from 'node:path';

const config: SnapConfig = {
  input: resolve(__dirname, 'src/index.ts'),
  sourceMap: false,
  evaluate: true,
  output: {
    path: resolve(__dirname, 'dist'),
    filename: 'bundle.js',
    clean: true,
    minimize: true,
  },
  server: {
    port: 8080,
  },
};

export default config;
