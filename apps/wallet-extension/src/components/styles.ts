// SPDX-License-Identifier: MIT OR Apache-2.0
/** Shared inline styles — @zekko/design token CSS vars. */

const surface = 'var(--zekko-surface)';
const raised = 'var(--zekko-surface-raised)';
const hair = 'var(--zekko-hairline)';
const muted = 'var(--zekko-text-muted)';
const accent = 'var(--zekko-accent)';
const rmd = 'var(--zekko-radius-md)';
const rlg = 'var(--zekko-radius-lg)';
const mono = 'var(--zekko-font-mono)';

export const styles = {
  container: {
    display: 'flex', flexDirection: 'column' as const, width: '360px', height: '520px',
    backgroundColor: 'var(--zekko-bg)', color: 'var(--zekko-text)',
    fontFamily: 'var(--zekko-font-sans)', position: 'relative' as const,
  },
  toast: {
    position: 'absolute' as const, top: '12px', left: '12px', right: '12px',
    backgroundColor: accent, color: '#fff', padding: '8px 12px', borderRadius: rmd,
    fontSize: '13px', fontWeight: 500, zIndex: 999, textAlign: 'center' as const,
  },
  toastError: { backgroundColor: 'var(--zekko-negative)' },
  header: {
    display: 'flex', justifyContent: 'space-between' as const, alignItems: 'center' as const,
    padding: '12px 16px', borderBottom: `1px solid ${hair}`,
  },
  logoRow: { display: 'flex', alignItems: 'center' as const, gap: '8px' },
  pqMark: {
    fontSize: '10px', fontWeight: 700, fontFamily: mono, letterSpacing: '0.06em',
    padding: '2px 6px', borderRadius: 'var(--zekko-radius-sm)',
    backgroundColor: 'rgba(62, 142, 110, 0.16)', color: 'var(--zekko-positive)',
    border: '1px solid rgba(62, 142, 110, 0.45)',
  },
  logoText: { fontSize: '18px', fontWeight: 700, letterSpacing: '-0.02em' },
  statusRow: { display: 'flex', alignItems: 'center' as const, gap: '6px' },
  heightTag: {
    fontSize: '11px', backgroundColor: surface, color: muted, padding: '3px 8px',
    borderRadius: 'var(--zekko-radius-sm)', fontFamily: mono,
  },
  logoutBtn: {
    background: 'none', border: `1px solid ${hair}`, borderRadius: 'var(--zekko-radius-sm)',
    cursor: 'pointer', fontSize: '11px', padding: '4px 8px', color: muted,
  },
  mainViewport: {
    flex: 1, padding: '16px', overflowY: 'auto' as const,
    display: 'flex', flexDirection: 'column' as const,
  },
  banner: {
    backgroundColor: 'rgba(192, 138, 46, 0.15)', border: '1px solid var(--zekko-warning)',
    borderRadius: rmd, color: 'var(--zekko-warning)', padding: '8px 10px',
    fontSize: '11px', lineHeight: 1.4, marginBottom: '12px',
  },
  lockPanel: {
    display: 'flex', flexDirection: 'column' as const, alignItems: 'center' as const,
    justifyContent: 'center' as const, flex: 1, textAlign: 'center' as const,
  },
  welcomeMark: {
    width: '48px', height: '48px', borderRadius: '50%', border: `2px solid ${accent}`,
    marginBottom: '16px',
  },
  panelTitle: { fontSize: '20px', fontWeight: 700, marginBottom: '8px' },
  panelDesc: { fontSize: '13px', color: muted, marginBottom: '20px', lineHeight: '1.4' },
  form: { width: '100%', display: 'flex', flexDirection: 'column' as const, gap: '10px' },
  input: {
    backgroundColor: raised, border: `1px solid ${hair}`, borderRadius: rmd,
    padding: '10px 12px', color: 'var(--zekko-text)', fontSize: '14px',
    width: '100%', fontFamily: 'inherit',
  },
  textarea: {
    backgroundColor: raised, border: `1px solid ${hair}`, borderRadius: rmd,
    padding: '10px 12px', color: 'var(--zekko-text)', fontSize: '13px',
    resize: 'none' as const, fontFamily: 'inherit', width: '100%',
  },
  primaryBtn: {
    backgroundColor: accent, color: '#fff', border: 'none', borderRadius: rmd,
    padding: '11px 0', fontSize: '14px', fontWeight: 600, cursor: 'pointer', width: '100%',
  },
  secondaryBtn: {
    backgroundColor: 'transparent', color: muted, border: `1px solid ${hair}`,
    borderRadius: rmd, padding: '10px 0', fontSize: '14px', fontWeight: 500,
    cursor: 'pointer', width: '100%',
  },
  divider: { color: muted, fontSize: '12px', margin: '12px 0', textTransform: 'uppercase' as const },
  walletPickerRow: { display: 'flex', gap: '8px', marginBottom: '12px' },
  walletSelect: {
    flex: 1, backgroundColor: surface, border: `1px solid ${hair}`, borderRadius: rmd,
    color: 'var(--zekko-text)', fontSize: '14px', padding: '8px 10px',
  },
  refreshBtn: {
    backgroundColor: surface, border: `1px solid ${hair}`, borderRadius: rmd,
    color: muted, padding: '0 12px', fontSize: '13px', cursor: 'pointer',
  },
  addressBox: {
    backgroundColor: surface, border: `1px solid ${hair}`, borderRadius: rlg,
    padding: '10px 12px', marginBottom: '12px',
  },
  addressLabel: {
    fontSize: '11px', color: muted, textTransform: 'uppercase' as const, marginBottom: '2px',
  },
  addressText: {
    fontSize: '13px', fontFamily: mono, color: 'var(--zekko-positive)', cursor: 'pointer',
    display: 'flex', justifyContent: 'space-between' as const, alignItems: 'center' as const,
  },
  schemeBadge: {
    fontSize: '10px', padding: '2px 6px', borderRadius: 'var(--zekko-radius-sm)',
    backgroundColor: raised, color: muted, marginBottom: '12px', display: 'inline-block' as const,
  },
  tabsRow: { display: 'flex', borderBottom: `1px solid ${hair}`, marginBottom: '16px' },
  tabBtn: {
    flex: 1, background: 'none', border: 'none', borderBottom: '2px solid transparent',
    padding: '8px 0', color: muted, fontSize: '14px', fontWeight: 500, cursor: 'pointer',
  },
  tabBtnActive: { color: accent, borderBottomColor: accent, fontWeight: 600 },
  tabContent: { flex: 1 },
  faucetBtn: {
    backgroundColor: 'var(--zekko-positive)', color: '#fff', border: 'none', borderRadius: rmd,
    padding: '11px 0', fontSize: '14px', fontWeight: 600, cursor: 'pointer', width: '100%',
  },
  btnDisabled: { opacity: 0.6, cursor: 'not-allowed' },
  settingsPanel: { display: 'flex', flexDirection: 'column' as const, gap: '12px' },
  settingLabel: { fontSize: '12px', color: muted, fontWeight: 500 },
  walletManagerBox: {
    backgroundColor: surface, border: `1px solid ${hair}`, borderRadius: rlg,
    padding: '12px', display: 'flex', flexDirection: 'column' as const, gap: '8px',
  },
  managerHeader: {
    fontSize: '12px', fontWeight: 600, color: muted, textTransform: 'uppercase' as const,
  },
  managerItem: {
    display: 'flex', justifyContent: 'space-between' as const, alignItems: 'center' as const,
    padding: '6px 0', borderBottom: `1px solid ${hair}`,
  },
  managerName: { fontSize: '13px', fontWeight: 500 },
  managerAddr: {
    fontSize: '11px', fontFamily: mono, color: muted,
    display: 'flex', flexWrap: 'wrap' as const, gap: '8px',
  },
  deleteBtn: {
    background: 'none', border: '1px solid var(--zekko-negative)',
    borderRadius: 'var(--zekko-radius-sm)', color: 'var(--zekko-negative)',
    cursor: 'pointer', fontSize: '11px', padding: '4px 8px',
  },
  modalOverlay: {
    position: 'absolute' as const, inset: 0, backgroundColor: 'rgba(0,0,0,0.75)',
    display: 'flex', alignItems: 'center' as const, justifyContent: 'center' as const,
    zIndex: 1000, padding: '16px',
  },
  modalContent: {
    backgroundColor: surface, border: `1px solid ${hair}`, borderRadius: rlg, padding: '16px',
    width: '100%', maxWidth: '320px', display: 'flex', flexDirection: 'column' as const, gap: '12px',
  },
  modalTitle: { fontSize: '16px', fontWeight: 600 },
  modalDesc: { fontSize: '12px', color: muted, lineHeight: '1.4' },
  mnemonicDisplay: {
    backgroundColor: 'var(--zekko-bg)', border: `1px solid ${hair}`, borderRadius: rlg,
    padding: '12px', fontSize: '13px', fontFamily: mono, color: 'var(--zekko-positive)',
    lineHeight: '1.5', textAlign: 'center' as const, wordSpacing: '4px',
  },
  modalActions: { display: 'flex', gap: '8px', marginTop: '4px' },
  modalCancelBtn: {
    flex: 1, backgroundColor: 'transparent', color: muted, border: `1px solid ${hair}`,
    borderRadius: rmd, padding: '10px 0', fontSize: '13px', cursor: 'pointer',
  },
  modalSubmitBtn: {
    flex: 1, backgroundColor: accent, color: '#fff', border: 'none', borderRadius: rmd,
    padding: '10px 0', fontSize: '13px', fontWeight: 600, cursor: 'pointer',
  },
  errorBox: {
    backgroundColor: 'rgba(180, 69, 58, 0.12)', border: '1px solid var(--zekko-negative)',
    borderRadius: rmd, color: 'var(--zekko-negative)', padding: '8px 10px', fontSize: '12px',
  },
  inputGroup: { display: 'flex', flexDirection: 'column' as const, gap: '4px', width: '100%' },
  label: { fontSize: '12px', color: muted, fontWeight: 500 },
  toggleRow: { display: 'flex', gap: '8px' },
  toggleBtn: {
    flex: 1, backgroundColor: raised, border: `1px solid ${hair}`, borderRadius: rmd,
    padding: '8px', color: muted, fontSize: '12px', cursor: 'pointer',
  },
  toggleBtnActive: {
    backgroundColor: 'var(--zekko-accent-muted)', color: '#fff', borderColor: accent,
  },
};
