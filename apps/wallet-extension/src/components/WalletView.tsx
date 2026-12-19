// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { RpcPingResult, ZekkoAccount } from '@zekko/provider';
import type { ApprovalDecision, PendingApprovalRequest } from '../lib/approvalGuard';
import { errMessage } from '../lib/format';
import {
  ZekkoRpcClient,
  getDefaultRpcConfig,
  loadRpcConfig,
  saveRpcConfig,
  toPublicZekkoAccount,
} from '../lib/testnet';
import {
  DecryptedWallet,
  DecryptError,
  deleteWalletFromStorage,
  hasStoredWallets,
  loadWalletsFromStorage,
  scrubWallet,
} from '../lib/wallet';
import { ApprovalModal } from './ApprovalModal';
import { CreateWalletModal } from './CreateWalletModal';
import { DevnetBanner } from './DevnetBanner';
import { LockedView } from './LockedView';
import { RestoreWalletModal } from './RestoreWalletModal';
import { UnlockedView } from './UnlockedView';
import { ZekkoMark } from './ZekkoMark';
import { styles } from './styles';

const IDLE_LOCK_MS = 5 * 60 * 1000;
const APPROVED_ORIGINS_KEY = 'zekko_approved_origins';
const ACTIVE_ACCOUNT_KEY = 'zekko_active_account';
const PENDING_APPROVALS_KEY = 'zekko_pending_approvals';

function getSessionArea(): chrome.storage.StorageArea | null {
  if (typeof chrome === 'undefined' || !chrome.storage) return null;
  return chrome.storage.session ?? chrome.storage.local;
}

function syncActiveAccountMetadata(account: ZekkoAccount | null): void {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  chrome.storage.local.set({ [ACTIVE_ACCOUNT_KEY]: account }, () => {
    void chrome.runtime?.lastError;
  });
  chrome.runtime?.sendMessage?.(
    {
      type: 'ZEKKO_BROADCAST_EVENT',
      event: 'accountsChanged',
      payload: account ? [account] : [],
    },
    () => {
      void chrome.runtime?.lastError;
    }
  );
}

export const WalletView: React.FC = () => {
  const [hasWallets, setHasWallets] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [wallets, setWallets] = useState<DecryptedWallet[]>([]);
  const [selectedWalletIndex, setSelectedWalletIndex] = useState(0);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [rpcUrl, setRpcUrl] = useState(() => getDefaultRpcConfig().rpcUrl);
  const [rpcPing, setRpcPing] = useState<RpcPingResult | null>(null);
  const [approvedOrigins, setApprovedOrigins] = useState<string[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalRequest[]>([]);
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerToast = useCallback((text: string, isError = false) => {
    setToastMessage({ text, isError });
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  const refreshApprovalAndOriginState = useCallback(() => {
    if (typeof chrome === 'undefined' || !chrome.storage) return;
    chrome.storage.local.get([APPROVED_ORIGINS_KEY], (res) => {
      const list = res[APPROVED_ORIGINS_KEY];
      setApprovedOrigins(Array.isArray(list) ? (list as string[]) : []);
    });
    const sessionArea = getSessionArea();
    sessionArea?.get([PENDING_APPROVALS_KEY], (res) => {
      const list = res[PENDING_APPROVALS_KEY];
      setPendingApprovals(Array.isArray(list) ? (list as PendingApprovalRequest[]) : []);
    });
  }, []);

  const pingActiveRpc = useCallback(async (targetRpcUrl: string) => {
    setRpcPing(null);
    const client = new ZekkoRpcClient(targetRpcUrl);
    const res = await client.pingRpc(targetRpcUrl);
    setRpcPing(res);
  }, []);

  useEffect(() => {
    void hasStoredWallets().then(setHasWallets);
    void loadRpcConfig().then((cfg) => {
      setRpcUrl(cfg.rpcUrl);
      void pingActiveRpc(cfg.rpcUrl);
    });
    refreshApprovalAndOriginState();

    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      const onStorageChanged = (
        changes: Record<string, chrome.storage.StorageChange>
      ) => {
        if (changes[PENDING_APPROVALS_KEY] || changes[APPROVED_ORIGINS_KEY]) {
          refreshApprovalAndOriginState();
        }
      };
      chrome.storage.onChanged.addListener(onStorageChanged);
      return () => chrome.storage.onChanged.removeListener(onStorageChanged);
    }
    return undefined;
  }, [pingActiveRpc, refreshApprovalAndOriginState]);

  const lock = useCallback(() => {
    setWallets((prev) => {
      prev.forEach(scrubWallet);
      return [];
    });
    setIsUnlocked(false);
    setPassphrase('');
    syncActiveAccountMetadata(null);
  }, []);

  const resetIdle = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (!isUnlocked) return;
    idleTimer.current = setTimeout(() => {
      lock();
      triggerToast('Locked after idle');
    }, IDLE_LOCK_MS);
  }, [isUnlocked, lock, triggerToast]);

  useEffect(() => {
    if (!isUnlocked) {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      return;
    }
    resetIdle();
    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'keydown',
      'click',
      'scroll',
      'touchstart',
    ];
    const onActivity = () => resetIdle();
    events.forEach((ev) => window.addEventListener(ev, onActivity));
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, onActivity));
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  }, [isUnlocked, resetIdle]);

  useEffect(() => {
    if (!isUnlocked) return;
    const active = wallets[selectedWalletIndex];
    if (active) {
      syncActiveAccountMetadata(toPublicZekkoAccount(active));
    }
  }, [isUnlocked, wallets, selectedWalletIndex]);

  const afterUnlock = async (pass: string, preferName?: string) => {
    const decrypted = await loadWalletsFromStorage(pass);
    setWallets(decrypted);
    setPassphrase('');
    setIsUnlocked(true);
    setHasWallets(true);
    const idx = preferName
      ? Math.max(
          0,
          decrypted.findIndex((w) => w.name === preferName)
        )
      : 0;
    setSelectedWalletIndex(idx);
    const chosen = decrypted[idx];
    if (chosen) {
      syncActiveAccountMetadata(toPublicZekkoAccount(chosen));
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError(null);
    if (!passphrase) {
      setUnlockError('Passphrase is required.');
      return;
    }
    try {
      await afterUnlock(passphrase);
      triggerToast('Vault unlocked');
    } catch (err: unknown) {
      if (err instanceof DecryptError) {
        setUnlockError('Incorrect passphrase.');
      } else {
        setUnlockError(errMessage(err, 'Unlock failed'));
      }
    }
  };

  const handleChangeRpcUrl = async (nextUrl: string, presetId: string) => {
    await saveRpcConfig({ presetId, rpcUrl: nextUrl });
    const normalized = (await loadRpcConfig()).rpcUrl;
    setRpcUrl(normalized);
    void pingActiveRpc(normalized);
  };

  const handleRevokeOrigin = async (origin: string) => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ type: 'ZEKKO_REVOKE_ORIGIN', origin }, () => {
        void chrome.runtime?.lastError;
        refreshApprovalAndOriginState();
        triggerToast(`Disconnected ${origin}`);
      });
    }
  };

  const handleResolveApproval = async (decision: ApprovalDecision) => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      await new Promise<void>((resolve) => {
        chrome.runtime.sendMessage(
          { type: 'ZEKKO_APPROVAL_DECISION', decision },
          () => {
            void chrome.runtime?.lastError;
            resolve();
          }
        );
      });
    }
    setPendingApprovals((prev) => prev.filter((item) => item.id !== decision.id));
    refreshApprovalAndOriginState();
    triggerToast(decision.approved ? 'Request approved' : 'Request rejected', !decision.approved);
  };

  const handleDelete = async (name: string) => {
    if (
      !window.confirm(
        `Delete "${name}" from this device? Ensure you have a seed backup.`
      )
    ) {
      return;
    }
    try {
      await deleteWalletFromStorage(name);
      const updated = wallets.filter((w) => w.name !== name);
      setWallets(updated);
      setSelectedWalletIndex(0);
      if (updated.length === 0) {
        lock();
        setHasWallets(false);
      }
      triggerToast('Wallet deleted');
    } catch (err: unknown) {
      triggerToast(errMessage(err, 'Delete failed'), true);
    }
  };

  const activeWallet = wallets[selectedWalletIndex];
  const currentApproval = pendingApprovals[0] ?? null;

  return (
    <div style={styles.container} className="zekko-root">
      {toastMessage && (
        <div
          role="status"
          className="zekko-fade-in"
          style={{
            ...styles.toast,
            ...(toastMessage.isError ? styles.toastError : {}),
          }}
        >
          {toastMessage.text}
        </div>
      )}

      <header style={styles.header}>
        <div style={styles.logoRow}>
          <ZekkoMark size={20} />
          <span style={styles.logoText}>Zekko</span>
          <span style={styles.pqMark}>FIPS 204</span>
        </div>
        <div style={styles.statusRow}>
          <span style={styles.heightTag}>Testnet</span>
          {isUnlocked && (
            <button
              type="button"
              onClick={lock}
              style={styles.logoutBtn}
              aria-label="Lock wallet"
            >
              Lock
            </button>
          )}
        </div>
      </header>

      <main style={styles.mainViewport}>
        <DevnetBanner rpcUrl={rpcUrl} ping={rpcPing} />
        {!isUnlocked ? (
          <LockedView
            passphrase={passphrase}
            setPassphrase={setPassphrase}
            unlockError={unlockError}
            onUnlock={handleUnlock}
            onCreate={() => setShowCreate(true)}
            onRestore={() => setShowRestore(true)}
            hasWallets={hasWallets}
            pendingApprovalOrigin={currentApproval?.origin ?? null}
          />
        ) : (
          <UnlockedView
            wallets={wallets}
            selectedIndex={selectedWalletIndex}
            setSelectedIndex={setSelectedWalletIndex}
            rpcUrl={rpcUrl}
            onChangeRpcUrl={handleChangeRpcUrl}
            approvedOrigins={approvedOrigins}
            onRevokeOrigin={handleRevokeOrigin}
            onDelete={handleDelete}
            onCreate={() => setShowCreate(true)}
            onRestore={() => setShowRestore(true)}
            toast={triggerToast}
          />
        )}
      </main>

      {isUnlocked && activeWallet && currentApproval && (
        <ApprovalModal
          request={currentApproval}
          wallet={activeWallet}
          zkAddress={toPublicZekkoAccount(activeWallet).address}
          onResolve={handleResolveApproval}
        />
      )}

      {showCreate && (
        <CreateWalletModal
          onClose={() => setShowCreate(false)}
          onCreated={async (pass, name) => {
            await afterUnlock(pass, name);
            setShowCreate(false);
            triggerToast('PQ wallet created');
          }}
        />
      )}
      {showRestore && (
        <RestoreWalletModal
          onClose={() => setShowRestore(false)}
          onRestored={async (pass, name) => {
            await afterUnlock(pass, name);
            setShowRestore(false);
            triggerToast('PQ wallet restored');
          }}
        />
      )}
    </div>
  );
};
