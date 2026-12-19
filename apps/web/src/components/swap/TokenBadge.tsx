// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React from 'react';
import type { TestnetAsset } from '@zekko/provider';
import { ASSET_META } from './swapMath';

export interface TokenBadgeProps {
  asset: TestnetAsset;
  size?: 'sm' | 'md';
}

function getTokenAccentClasses(asset: TestnetAsset): string {
  switch (asset) {
    case 'tZKO':
      return 'border-brand-primary/50 bg-brand-primary-subtle text-brand-primary';
    case 'tUSDC':
      return 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok';
    case 'tWBTC':
      return 'border-brand-signal/50 bg-brand-signal-subtle text-brand-signal';
  }
}

export function TokenBadge({
  asset,
  size = 'md',
}: TokenBadgeProps): React.ReactElement {
  const meta = ASSET_META[asset];
  const dims = size === 'sm' ? 'h-5 w-5 text-[11px]' : 'h-7 w-7 text-xs';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-sm border font-mono font-semibold ${dims} ${getTokenAccentClasses(asset)}`}
    >
      {meta.glyph}
    </span>
  );
}
