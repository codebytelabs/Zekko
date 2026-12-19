// SPDX-License-Identifier: MIT OR Apache-2.0
import type { Config } from 'tailwindcss';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const zekkoPreset = require('@zekko/design-tokens/tailwind-preset') as Partial<Config>;

const config: Config = {
  presets: [zekkoPreset],
  content: [
    './src/app/**/*.{ts,tsx}',
    './src/components/**/*.{ts,tsx}',
  ],
};

export default config;
