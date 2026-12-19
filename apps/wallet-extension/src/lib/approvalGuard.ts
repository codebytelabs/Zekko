// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Least-privilege provider approval guard for `window.zekko` requests.
 * Enforces explicit origin approval for `zekko_requestAccounts` and
 * mandatory per-request approval for `zekko_signEnvelope` (never signs silently).
 */

import type { HybridEnvelope, ZekkoAccount } from '@zekko/provider';
import {
  isAllowedDappOrigin,
  type ValidatedProviderRequest,
} from './providerBridge';

export const ZEKKO_TESTNET_CHAIN_ID = 'zekko-testnet-1';
export const APPROVAL_TIMEOUT_MS = 120_000;

export type PendingApprovalRequest =
  | {
      id: string;
      type: 'connect';
      origin: string;
      createdAt: number;
    }
  | {
      id: string;
      type: 'signEnvelope';
      origin: string;
      domain: string;
      payloadUtf8: string;
      createdAt: number;
    };

export type ApprovalDecision =
  | {
      id: string;
      approved: true;
      accounts?: ZekkoAccount[];
      envelope?: HybridEnvelope;
    }
  | {
      id: string;
      approved: false;
      reason?: string;
    };

export interface ProviderRpcResponse {
  result?: unknown;
  error?: { code: number; message: string };
}

export interface ApprovalStore {
  getApprovedOrigins(): Promise<string[]>;
  setApprovedOrigins(origins: string[]): Promise<void>;
  getActiveAccount(): Promise<ZekkoAccount | null>;
  getPendingApprovals(): Promise<PendingApprovalRequest[]>;
  setPendingApprovals(list: PendingApprovalRequest[]): Promise<void>;
  switchRpcUrl(rpcUrl: string): Promise<void>;
  openApprovalPopup(request: PendingApprovalRequest): Promise<void>;
}

interface DeferredDecision {
  request: PendingApprovalRequest;
  resolve: (decision: ApprovalDecision) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Stateful coordinator for `window.zekko` requests in the MV3 service worker.
 * Never accesses or holds private keys; signing happens exclusively in the popup
 * after explicit user confirmation.
 */
export class ApprovalGuard {
  private readonly pending = new Map<string, DeferredDecision>();
  private readonly timeoutMs: number;

  constructor(
    private readonly store: ApprovalStore,
    timeoutMs = APPROVAL_TIMEOUT_MS
  ) {
    this.timeoutMs = timeoutMs;
  }

  /** Handle a validated provider request from an authenticated `senderOrigin`. */
  async handleRequest(
    senderOrigin: string,
    request: ValidatedProviderRequest
  ): Promise<ProviderRpcResponse> {
    if (!isAllowedDappOrigin(senderOrigin)) {
      return {
        error: {
          code: 4100,
          message: `Origin "${senderOrigin}" is not on the Zekko allowlist`,
        },
      };
    }

    if (request.method === 'zekko_chainId') {
      return { result: ZEKKO_TESTNET_CHAIN_ID };
    }

    if (request.method === 'zekko_switchRpc') {
      await this.store.switchRpcUrl(request.params.rpcUrl);
      return {
        result: {
          rpcUrl: request.params.rpcUrl,
          chainId: ZEKKO_TESTNET_CHAIN_ID,
        },
      };
    }

    if (request.method === 'zekko_accounts') {
      const approvedOrigins = await this.store.getApprovedOrigins();
      if (!approvedOrigins.includes(senderOrigin)) {
        return { result: [] };
      }
      const active = await this.store.getActiveAccount();
      return { result: active ? [active] : [] };
    }

    if (request.method === 'zekko_requestAccounts') {
      const approvedOrigins = await this.store.getApprovedOrigins();
      const active = await this.store.getActiveAccount();
      if (approvedOrigins.includes(senderOrigin) && active) {
        return { result: [active] };
      }

      const pendingReq: PendingApprovalRequest = {
        id: request.id,
        type: 'connect',
        origin: senderOrigin,
        createdAt: Date.now(),
      };
      const decision = await this.enqueueAndAwaitDecision(pendingReq);
      if (!decision.approved) {
        return {
          error: {
            code: 4001,
            message: decision.reason ?? 'User rejected connection request',
          },
        };
      }

      const accounts = decision.accounts ?? (active ? [active] : []);
      if (accounts.length === 0) {
        return {
          error: {
            code: 4100,
            message: 'No active Zekko account available',
          },
        };
      }

      const currentOrigins = await this.store.getApprovedOrigins();
      if (!currentOrigins.includes(senderOrigin)) {
        await this.store.setApprovedOrigins([...currentOrigins, senderOrigin]);
      }
      return { result: accounts };
    }

    // zekko_signEnvelope: ALWAYS requires explicit user approval and prior origin connection
    const approvedOrigins = await this.store.getApprovedOrigins();
    if (!approvedOrigins.includes(senderOrigin)) {
      return {
        error: {
          code: 4100,
          message: 'Origin is not connected. Call zekko_requestAccounts first.',
        },
      };
    }

    const signReq: PendingApprovalRequest = {
      id: request.id,
      type: 'signEnvelope',
      origin: senderOrigin,
      domain: request.params.domain,
      payloadUtf8: request.params.payloadUtf8,
      createdAt: Date.now(),
    };
    const decision = await this.enqueueAndAwaitDecision(signReq);
    if (!decision.approved) {
      return {
        error: {
          code: 4001,
          message: decision.reason ?? 'User rejected signing request',
        },
      };
    }
    if (!decision.envelope) {
      return {
        error: {
          code: -32603,
          message: 'Missing signed HybridEnvelope from approval prompt',
        },
      };
    }
    return { result: decision.envelope };
  }

  /** Resolve a pending request from the extension popup UI. */
  async resolveDecision(decision: ApprovalDecision): Promise<boolean> {
    const entry = this.pending.get(decision.id);
    if (!entry) {
      await this.removePendingFromStore(decision.id);
      return false;
    }
    clearTimeout(entry.timer);
    this.pending.delete(decision.id);
    await this.removePendingFromStore(decision.id);
    entry.resolve(decision);
    return true;
  }

  /** Revoke a previously connected dApp origin. */
  async revokeOrigin(origin: string): Promise<string[]> {
    const current = await this.store.getApprovedOrigins();
    const next = current.filter((o) => o !== origin);
    await this.store.setApprovedOrigins(next);
    return next;
  }

  private async enqueueAndAwaitDecision(
    req: PendingApprovalRequest
  ): Promise<ApprovalDecision> {
    const existing = await this.store.getPendingApprovals();
    const filtered = existing.filter((item) => item.id !== req.id);
    await this.store.setPendingApprovals([...filtered, req]);

    const decisionPromise = new Promise<ApprovalDecision>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(req.id);
        void this.removePendingFromStore(req.id);
        resolve({
          id: req.id,
          approved: false,
          reason: 'Approval request timed out',
        });
      }, this.timeoutMs);

      this.pending.set(req.id, { request: req, resolve, timer });
    });

    try {
      await this.store.openApprovalPopup(req);
    } catch {
      // Popup may already be open or user will click extension icon to review pending queue
    }

    return decisionPromise;
  }

  private async removePendingFromStore(id: string): Promise<void> {
    const existing = await this.store.getPendingApprovals();
    const next = existing.filter((item) => item.id !== id);
    await this.store.setPendingApprovals(next);
  }
}
