// SPDX-License-Identifier: MIT OR Apache-2.0
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import wasm from 'vite-plugin-wasm';

export default defineConfig({
  plugins: [react(), wasm()],
  optimizeDeps: {
    exclude: ['@zekko/pq-sdk'],
  },
  build: {
    target: 'esnext',
  },
});
