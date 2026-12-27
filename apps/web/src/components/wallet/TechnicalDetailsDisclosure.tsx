// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react';
import type { ZekkoAccount } from '@zekko/provider';
import { DualSealBadge } from '@/components/layout/DualSealBadge';
import { getSchemeOption } from './walletHelpers';

export interface TechnicalDetailsDisclosureProps {
  account: ZekkoAccount;
  compact?: boolean;
}

export function TechnicalDetailsDisclosure({
  account,
  compact = false,
}: TechnicalDetailsDisclosureProps): React.ReactElement {
  const [open, setOpen] = useState<boolean>(false);
  const [copiedEth, setCopiedEth] = useState<boolean>(false);
  const schemeMeta = getSchemeOption(account.scheme);

  const handleCopyEth = async (): Promise<void> => {
    if (!account.ethAddress) return;
    try {
      await navigator.clipboard.writeText(account.ethAddress);
      setCopiedEth(true);
      window.setTimeout(() => setCopiedEth(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="border-t border-hairline pt-2.5">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="inline-flex w-full items-center justify-between gap-2 font-mono text-xs text-ink-secondary hover:text-ink-primary"
      >
        <span>Technical Details</span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="mt-2.5 space-y-2.5 rounded-sm border border-hairline bg-void p-3 text-xs">
          <dl className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-secondary">Account type</dt>
              <dd className="text-right font-medium text-ink-primary">
                {schemeMeta.label}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-secondary">Signature scheme</dt>
              <dd className="font-mono text-ink-primary">
                {schemeMeta.technicalLabel}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-secondary">Public key / sig size</dt>
              <dd className="font-mono tabular-nums text-ink-primary">
                {schemeMeta.publicKeyBytes} / {schemeMeta.signatureBytes}
              </dd>
            </div>
            <div className="space-y-0.5 pt-1">
              <dt className="text-ink-secondary">Key ID hash</dt>
              <dd className="break-all font-mono text-[11px] tabular-nums text-ink-muted">
                {account.keyIdHex}
              </dd>
            </div>
            {account.ethAddress && (
              <div className="space-y-1 border-t border-hairline pt-2">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-secondary">
                    Companion 0x key hash (does not work in MetaMask)
                  </dt>
                  <button
                    type="button"
                    onClick={() => void handleCopyEth()}
                    aria-label="Copy companion 0x key hash"
                    className="inline-flex shrink-0 items-center gap-1 rounded-xs border border-hairline bg-raised px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:text-ink-primary"
                  >
                    {copiedEth ? (
                      <Check className="h-3 w-3 text-semantic-ok" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{copiedEth ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <dd className="break-all font-mono text-[11px] tabular-nums text-ink-primary">
                  {account.ethAddress}
                </dd>
              </div>
            )}
          </dl>

          {!compact && (
            <div className="pt-1">
              <DualSealBadge scheme={account.scheme} compact />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
