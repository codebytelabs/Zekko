// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useEffect, useMemo, useState } from 'react';
import type { ApprovalDecision, PendingApprovalRequest } from '../lib/approvalGuard';
import { errMessage } from '../lib/format';
import { parseHumanReadablePayload } from '../lib/providerBridge';
import { signLocalMessage } from '../lib/sign';
import { toPublicZekkoAccount } from '../lib/testnet';
import type { DecryptedWallet } from '../lib/wallet';
import { styles } from './styles';

interface ApprovalModalProps {
  request: PendingApprovalRequest;
  wallet: DecryptedWallet;
  zkAddress: string;
  onResolve: (decision: ApprovalDecision) => Promise<void>;
}

/** Explicit dApp connection / FIPS 204 WASM signature approval modal. */
export const ApprovalModal: React.FC<ApprovalModalProps> = ({
  request,
  wallet,
  zkAddress,
  onResolve,
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = useMemo(() => {
    if (request.type !== 'signEnvelope') return null;
    return parseHumanReadablePayload(request.domain, request.payloadUtf8);
  }, [request]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        void onResolve({
          id: request.id,
          approved: false,
          reason: 'User dismissed approval prompt',
        });
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onResolve, request.id]);

  const handleReject = async () => {
    setBusy(true);
    try {
      await onResolve({
        id: request.id,
        approved: false,
        reason:
          request.type === 'connect'
            ? 'User rejected connection request'
            : 'User rejected signing request',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    setError(null);
    setBusy(true);
    try {
      if (request.type === 'connect') {
        await onResolve({
          id: request.id,
          approved: true,
          accounts: [toPublicZekkoAccount(wallet)],
        });
        return;
      }

      const signed = await signLocalMessage(
        wallet,
        request.domain,
        request.payloadUtf8
      );
      await onResolve({
        id: request.id,
        approved: true,
        envelope: signed.envelope,
      });
    } catch (err: unknown) {
      setError(errMessage(err, 'Failed to process approval'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="zekko-modal-fade-in"
      style={styles.modalOverlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="approval-title"
    >
      <div style={styles.modalContent}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 id="approval-title" style={styles.modalTitle}>
            {request.type === 'connect'
              ? 'Connect dApp Request'
              : 'Approve PQ Signature'}
          </h3>
          <span style={styles.pqMark}>window.zekko</span>
        </div>

        <div style={styles.addressBox}>
          <div style={styles.addressLabel}>Requesting Origin</div>
          <div
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '12px',
              color: 'var(--brand-signal)',
              wordBreak: 'break-all',
            }}
          >
            {request.origin}
          </div>
        </div>

        {request.type === 'connect' ? (
          <>
            <p style={styles.modalDesc}>
              This origin requests permission to view your public Zekko account address and
              request explicit signature approvals. Private keys never leave this extension.
            </p>
            <div style={styles.addressBox}>
              <div style={styles.addressLabel}>Account to Share ({wallet.name})</div>
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontVariantNumeric: 'tabular-nums',
                  fontSize: '11px',
                  color: 'var(--brand-primary)',
                  wordBreak: 'break-all',
                }}
              >
                {zkAddress}
              </div>
              <div style={{ fontSize: '10px', color: 'var(--ink-secondary)', marginTop: '4px' }}>
                Scheme: {wallet.scheme}
              </div>
            </div>
          </>
        ) : (
          <>
            <div style={styles.addressBox}>
              <div style={styles.addressLabel}>Domain Separator</div>
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '11px',
                  color: 'var(--ink-primary)',
                  wordBreak: 'break-all',
                }}
              >
                {request.domain}
              </div>
            </div>

            {preview && (
              <div style={styles.walletManagerBox}>
                <div style={styles.managerHeader}>Human-Readable Payload</div>
                {preview.summaryLines.map((line) => (
                  <div
                    key={line.label}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: '8px',
                      fontSize: '11px',
                      borderBottom: '1px solid var(--border-hairline)',
                      paddingBottom: '4px',
                    }}
                  >
                    <span style={{ color: 'var(--ink-secondary)', flexShrink: 0 }}>
                      {line.label}
                    </span>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontVariantNumeric: 'tabular-nums',
                        color: 'var(--ink-primary)',
                        textAlign: 'right',
                        wordBreak: 'break-all',
                      }}
                    >
                      {line.value}
                    </span>
                  </div>
                ))}
                <textarea
                  readOnly
                  aria-label="Raw signing payload"
                  rows={4}
                  value={preview.rawText}
                  style={{
                    ...styles.textarea,
                    fontFamily: 'var(--font-mono)',
                    fontSize: '10px',
                  }}
                />
              </div>
            )}
          </>
        )}

        {error && (
          <div role="alert" style={styles.errorBox}>
            {error}
          </div>
        )}

        <div style={styles.modalActions}>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReject()}
            style={{ ...styles.modalCancelBtn, ...(busy ? styles.btnDisabled : {}) }}
          >
            Reject
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleApprove()}
            style={{ ...styles.modalSubmitBtn, ...(busy ? styles.btnDisabled : {}) }}
          >
            {busy
              ? 'Signing (WASM)...'
              : request.type === 'connect'
                ? 'Approve Connection'
                : 'Approve & Sign (WASM)'}
          </button>
        </div>
      </div>
    </div>
  );
};
