// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';

interface ZekkoMarkProps {
  size?: number;
  color?: string;
}

/** Canonical Zekko Dual-Lattice geometric SVG mark from `@zekko/design-tokens`. */
export const ZekkoMark: React.FC<ZekkoMarkProps> = ({
  size = 20,
  color = 'var(--brand-primary)',
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 100 100"
    width={size}
    height={size}
    aria-hidden="true"
    style={{ color, display: 'block', flexShrink: 0 }}
  >
    <path
      fill="currentColor"
      fillRule="evenodd"
      d="M24,4 H76 L96,24 V76 L76,96 H24 L4,76 V24 Z M27,11 L11,27 V73 L27,89 H73 L89,73 V27 L73,11 Z"
    />
    <polygon fill="currentColor" points="25,25 61,25 50,36 25,36" />
    <polygon fill="currentColor" points="50,64 75,64 75,75 39,75" />
    <polygon fill="currentColor" points="67,25 75,25 75,33 33,75 25,75 25,67" />
  </svg>
);
