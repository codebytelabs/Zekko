// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React from 'react';
import {
  countCodePoints,
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  NEW_VAULT_PASSPHRASE_GUIDANCE,
} from '@zekko/provider';
import { evaluatePasswordStrength } from './walletHelpers';

export interface PasswordStrengthMeterProps {
  id: string;
  password: string;
}

const SEGMENT_TONE: readonly string[] = [
  'bg-hairline',
  'bg-semantic-danger',
  'bg-brand-signal',
  'bg-brand-primary',
  'bg-semantic-ok',
];

export function PasswordStrengthMeter({
  id,
  password,
}: PasswordStrengthMeterProps): React.ReactElement {
  const count = countCodePoints(password);
  const strength = evaluatePasswordStrength(password);
  const activeTone = SEGMENT_TONE[strength.score] ?? 'bg-hairline';

  const labelTone =
    strength.score === 4
      ? 'text-semantic-ok'
      : strength.score === 3
        ? 'text-brand-primary'
        : strength.score === 2
          ? 'text-brand-signal'
          : strength.score === 1
            ? 'text-semantic-danger'
            : 'text-ink-muted';

  return (
    <div id={id} className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div
          className="flex flex-1 items-center gap-1"
          aria-hidden="true"
        >
          {[1, 2, 3, 4].map((segment) => (
            <span
              key={segment}
              className={`h-1.5 flex-1 rounded-xs transition-colors duration-150 ${
                segment <= strength.score ? activeTone : 'bg-hairline'
              }`}
            />
          ))}
        </div>
        <span className="shrink-0 font-mono text-xs tabular-nums">
          <span className={labelTone}>
            {strength.score === 0 ? 'Min 12 chars' : strength.label}
          </span>
          <span className="ml-1.5 text-ink-muted">
            {count}/{MIN_NEW_VAULT_PASSPHRASE_LENGTH}
          </span>
        </span>
      </div>
      <p className="text-xs leading-relaxed text-ink-secondary">
        {NEW_VAULT_PASSPHRASE_GUIDANCE}
      </p>
    </div>
  );
}
