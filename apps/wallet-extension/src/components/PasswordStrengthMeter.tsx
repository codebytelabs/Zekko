// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import { evaluatePasswordStrength } from '../lib/recovery';
import {
  countCodePoints,
  MIN_NEW_VAULT_PASSPHRASE_LENGTH,
  NEW_VAULT_PASSPHRASE_GUIDANCE,
} from '../lib/wallet';

interface PasswordStrengthMeterProps {
  id: string;
  password: string;
}

const SCORE_COLORS: readonly string[] = [
  'var(--border-hairline)',
  'var(--semantic-danger)',
  'var(--brand-signal)',
  'var(--brand-primary)',
  'var(--semantic-ok)',
];

export const PasswordStrengthMeter: React.FC<PasswordStrengthMeterProps> = ({
  id,
  password,
}) => {
  const count = countCodePoints(password);
  const strength = evaluatePasswordStrength(password);
  const activeColor = SCORE_COLORS[strength.score] ?? 'var(--border-hairline)';

  return (
    <div id={id} style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px' }}>
        <div
          aria-hidden="true"
          style={{ display: 'flex', flex: 1, alignItems: 'center', gap: '3px' }}
        >
          {[1, 2, 3, 4].map((segment) => (
            <span
              key={segment}
              style={{
                height: '4px',
                flex: 1,
                borderRadius: '2px',
                backgroundColor:
                  segment <= strength.score ? activeColor : 'var(--border-hairline)',
                transition: 'background-color 150ms ease',
              }}
            />
          ))}
        </div>
        <span
          style={{
            fontFamily: 'var(--font-mono)',
            fontVariantNumeric: 'tabular-nums',
            fontSize: '10px',
            flexShrink: 0,
          }}
        >
          <span
            style={{
              color: strength.score === 0 ? 'var(--ink-muted)' : activeColor,
              fontWeight: 600,
            }}
          >
            {strength.score === 0
              ? `Min ${MIN_NEW_VAULT_PASSPHRASE_LENGTH} chars`
              : strength.label}
          </span>
          <span style={{ color: 'var(--ink-muted)', marginLeft: '6px' }}>
            {count}/{MIN_NEW_VAULT_PASSPHRASE_LENGTH}
          </span>
        </span>
      </div>
      <div
        style={{
          fontSize: '11px',
          color: 'var(--ink-secondary)',
          lineHeight: 1.4,
        }}
      >
        {NEW_VAULT_PASSPHRASE_GUIDANCE}
      </div>
    </div>
  );
};
