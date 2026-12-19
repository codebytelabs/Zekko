/* SPDX-License-Identifier: MIT OR Apache-2.0 */
/** @type {import('tailwindcss').Config} */
module.exports = {
  theme: {
    extend: {
      colors: {
        void: 'var(--bg-void)',
        surface: 'var(--bg-surface)',
        raised: 'var(--bg-raised)',
        hairline: 'var(--border-hairline)',
        'border-strong': 'var(--border-strong)',
        ink: {
          primary: 'var(--ink-primary)',
          secondary: 'var(--ink-secondary)',
          muted: 'var(--ink-muted)',
          'on-brand': 'var(--ink-on-brand)',
        },
        brand: {
          primary: 'var(--brand-primary)',
          'primary-strong': 'var(--brand-primary-strong)',
          'primary-subtle': 'var(--brand-primary-subtle)',
          signal: 'var(--brand-signal)',
          'signal-subtle': 'var(--brand-signal-subtle)',
        },
        semantic: {
          ok: 'var(--semantic-ok)',
          'ok-subtle': 'var(--semantic-ok-subtle)',
          danger: 'var(--semantic-danger)',
          'danger-subtle': 'var(--semantic-danger-subtle)',
        },
      },
      fontFamily: {
        display: ['var(--font-display)'],
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      borderRadius: {
        xs: 'var(--radius-xs)',
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        pill: 'var(--radius-pill)',
      },
      boxShadow: {
        panel: 'var(--shadow-panel)',
      },
    },
  },
};
