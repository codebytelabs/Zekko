// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import { styles } from './styles';

/** Local WASM custody status banner. */
export const DevnetBanner: React.FC = () => (
  <div
    role="status"
    style={{
      ...styles.banner,
      backgroundColor: 'rgba(62, 142, 110, 0.12)',
      borderColor: 'var(--zekko-positive)',
      color: 'var(--zekko-positive)',
    }}
  >
    LOCAL WASM CUSTODY — FIPS 204 ML-DSA-65 + Ed25519/secp256k1 hybrid signing runs 100%
    offline in WebAssembly. Zero server keys, zero network calls.
  </div>
);
