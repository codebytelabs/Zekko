// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import { ACCOUNT_SCHEME_OPTIONS, getSchemeOption } from '../lib/recovery';
import type { LocalHybridScheme } from '../lib/sign';

interface AdvancedSchemeAccordionProps {
  namePrefix: string;
  scheme: LocalHybridScheme;
  onChangeScheme: (next: LocalHybridScheme) => void;
  open: boolean;
  onToggle: () => void;
}

export const AdvancedSchemeAccordion: React.FC<AdvancedSchemeAccordionProps> = ({
  namePrefix,
  scheme,
  onChangeScheme,
  open,
  onToggle,
}) => {
  const selected = getSchemeOption(scheme);
  const isDefault = scheme === 'hybrid-ed25519-mldsa65';

  return (
    <div
      style={{
        border: '1px solid var(--border-hairline)',
        borderRadius: 'var(--radius-md)',
        backgroundColor: 'var(--bg-void)',
      }}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        style={{
          width: '100%',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '8px',
          padding: '8px 10px',
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          textAlign: 'left',
          fontFamily: 'var(--font-mono)',
          fontSize: '11px',
          color: 'var(--ink-secondary)',
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          Advanced account options{!isDefault ? `: ${selected.label}` : ''}
        </span>
        <span aria-hidden="true" style={{ flexShrink: 0 }}>
          {open ? '▲' : '▼'}
        </span>
      </button>

      {open && (
        <div
          style={{
            borderTop: '1px solid var(--border-hairline)',
            padding: '8px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div style={{ fontSize: '11px', color: 'var(--ink-secondary)', lineHeight: 1.35 }}>
            Most users should keep{' '}
            <strong style={{ color: 'var(--ink-primary)' }}>Standard (recommended)</strong>.
          </div>
          <fieldset
            style={{
              border: 'none',
              padding: 0,
              margin: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            <legend className="sr-only">Account type</legend>
            {ACCOUNT_SCHEME_OPTIONS.map((opt) => {
              const active = scheme === opt.value;
              return (
                <label
                  key={opt.value}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '8px',
                    padding: '7px 8px',
                    borderRadius: 'var(--radius-sm)',
                    border: `1px solid ${active ? 'var(--brand-primary)' : 'var(--border-hairline)'}`,
                    backgroundColor: active ? 'var(--brand-primary-subtle)' : 'var(--bg-surface)',
                    cursor: 'pointer',
                    fontSize: '11px',
                    lineHeight: 1.35,
                  }}
                >
                  <input
                    type="radio"
                    name={`${namePrefix}-scheme`}
                    value={opt.value}
                    checked={active}
                    onChange={() => onChangeScheme(opt.value)}
                    style={{ marginTop: '2px', accentColor: 'var(--brand-primary)' }}
                  />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
                      {opt.label}
                    </span>
                    <span style={{ color: 'var(--ink-secondary)', fontSize: '10px' }}>
                      {opt.plainDescription}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        </div>
      )}
    </div>
  );
};
