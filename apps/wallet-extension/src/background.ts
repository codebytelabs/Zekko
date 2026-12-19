// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Zekko Wallet MV3 Service Worker.
 * Coordinates least-privilege `window.zekko` provider requests and approval prompts.
 * Zero private keys or raw secrets are ever stored or processed here.
 */

import type { ZekkoAccount } from '@zekko/provider';
import {
  ApprovalGuard,
  type ApprovalDecision,
  type ApprovalStore,
  type PendingApprovalRequest,
} from './lib/approvalGuard';
import { isAllowedDappOrigin, type ValidatedProviderRequest } from './lib/providerBridge';

export const APPROVED_ORIGINS_KEY = 'zekko_approved_origins';
export const ACTIVE_ACCOUNT_KEY = 'zekko_active_account';
export const PENDING_APPROVALS_KEY = 'zekko_pending_approvals';
export const RPC_CONFIG_KEY = 'zekko_rpc_config';

let approvalWindowId: number | null = null;

function getSessionArea(): chrome.storage.StorageArea {
  return chrome.storage.session ?? chrome.storage.local;
}

function readStorage<T>(
  area: chrome.storage.StorageArea,
  key: string,
  fallback: T
): Promise<T> {
  return new Promise((resolve) => {
    area.get([key], (res) => {
      const val = res[key] as T | undefined;
      resolve(val === undefined ? fallback : val);
    });
  });
}

function writeStorage(
  area: chrome.storage.StorageArea,
  key: string,
  value: unknown
): Promise<void> {
  return new Promise((resolve, reject) => {
    area.set({ [key]: value }, () => {
      if (chrome.runtime.lastError) {
        reject(chrome.runtime.lastError);
      } else {
        resolve();
      }
    });
  });
}

function resolveSenderOrigin(sender: chrome.runtime.MessageSender): string {
  if (typeof sender.origin === 'string' && sender.origin.length > 0) {
    return sender.origin;
  }
  if (typeof sender.url === 'string' && sender.url.length > 0) {
    try {
      return new URL(sender.url).origin;
    } catch {
      return '';
    }
  }
  return '';
}

function isInternalExtensionSender(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id) return false;
  if (!sender.url) return true;
  return sender.url.startsWith(chrome.runtime.getURL(''));
}

async function openOrFocusApprovalPopup(): Promise<void> {
  const popupUrl = chrome.runtime.getURL('popup.html');
  if (approvalWindowId !== null) {
    try {
      await chrome.windows.update(approvalWindowId, { focused: true });
      return;
    } catch {
      approvalWindowId = null;
    }
  }

  const created = await chrome.windows.create({
    url: popupUrl,
    type: 'popup',
    width: 396,
    height: 610,
    focused: true,
  });
  approvalWindowId = created.id ?? null;
}

function broadcastEventToOrigins(
  targetOrigins: readonly string[],
  event: 'accountsChanged' | 'chainChanged' | 'disconnect',
  payload: unknown
): void {
  if (!chrome.tabs?.query) return;
  const originSet = new Set(targetOrigins);
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id === undefined || !tab.url) continue;
      let tabOrigin = '';
      try {
        tabOrigin = new URL(tab.url).origin;
      } catch {
        continue;
      }
      if (!isAllowedDappOrigin(tabOrigin) || !originSet.has(tabOrigin)) continue;
      chrome.tabs.sendMessage(
        tab.id,
        { type: 'ZEKKO_PROVIDER_EVENT', event, payload },
        () => {
          // Ignore tabs without active content listener
          void chrome.runtime.lastError;
        }
      );
    }
  });
}

const store: ApprovalStore = {
  getApprovedOrigins: () => readStorage<string[]>(chrome.storage.local, APPROVED_ORIGINS_KEY, []),
  setApprovedOrigins: (origins) => writeStorage(chrome.storage.local, APPROVED_ORIGINS_KEY, origins),
  getActiveAccount: () => readStorage<ZekkoAccount | null>(chrome.storage.local, ACTIVE_ACCOUNT_KEY, null),
  getPendingApprovals: () =>
    readStorage<PendingApprovalRequest[]>(getSessionArea(), PENDING_APPROVALS_KEY, []),
  setPendingApprovals: (list) => writeStorage(getSessionArea(), PENDING_APPROVALS_KEY, list),
  switchRpcUrl: async (rpcUrl) => {
    await writeStorage(chrome.storage.local, RPC_CONFIG_KEY, {
      presetId: 'dapp-switched',
      rpcUrl,
    });
    const origins = await readStorage<string[]>(chrome.storage.local, APPROVED_ORIGINS_KEY, []);
    broadcastEventToOrigins(origins, 'chainChanged', 'zekko-testnet-1');
  },
  openApprovalPopup: async () => {
    await openOrFocusApprovalPopup();
  },
};

const guard = new ApprovalGuard(store);

chrome.windows.onRemoved.addListener((windowId) => {
  if (windowId === approvalWindowId) {
    approvalWindowId = null;
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('zekko-idle-hint', { periodInMinutes: 5 });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'zekko-idle-hint') {
    // Popup owns seed scrubbing; SW keeps alarm schedule lightweight.
  }
});

interface IncomingMessage {
  type?: unknown;
  request?: ValidatedProviderRequest;
  decision?: ApprovalDecision;
  origin?: unknown;
  event?: unknown;
  payload?: unknown;
}

chrome.runtime.onMessage.addListener((rawMessage: unknown, sender, sendResponse) => {
  if (!rawMessage || typeof rawMessage !== 'object') return false;
  const message = rawMessage as IncomingMessage;

  if (message.type === 'PING') {
    sendResponse({ type: 'PONG' });
    return false;
  }

  if (message.type === 'ZEKKO_PROVIDER_REQUEST' && message.request) {
    const senderOrigin = resolveSenderOrigin(sender);
    void guard.handleRequest(senderOrigin, message.request).then((res) => {
      sendResponse(res);
    });
    return true;
  }

  if (message.type === 'ZEKKO_APPROVAL_DECISION' && message.decision) {
    if (!isInternalExtensionSender(sender)) {
      sendResponse({ ok: false, error: 'Unauthorized approval sender' });
      return false;
    }
    const decision = message.decision;
    void guard.resolveDecision(decision).then(async (resolved) => {
      if (decision.approved && decision.accounts && decision.accounts.length > 0) {
        const origins = await store.getApprovedOrigins();
        broadcastEventToOrigins(origins, 'accountsChanged', decision.accounts);
      }
      sendResponse({ ok: resolved });
    });
    return true;
  }

  if (message.type === 'ZEKKO_REVOKE_ORIGIN' && typeof message.origin === 'string') {
    if (!isInternalExtensionSender(sender)) {
      sendResponse({ ok: false, error: 'Unauthorized sender' });
      return false;
    }
    const targetOrigin = message.origin;
    void guard.revokeOrigin(targetOrigin).then((next) => {
      broadcastEventToOrigins([targetOrigin], 'accountsChanged', []);
      sendResponse({ ok: true, origins: next });
    });
    return true;
  }

  if (
    message.type === 'ZEKKO_BROADCAST_EVENT' &&
    (message.event === 'accountsChanged' ||
      message.event === 'chainChanged' ||
      message.event === 'disconnect')
  ) {
    if (!isInternalExtensionSender(sender)) {
      return false;
    }
    const evtName = message.event;
    void store.getApprovedOrigins().then((origins) => {
      broadcastEventToOrigins(origins, evtName, message.payload);
    });
    return false;
  }

  return false;
});
