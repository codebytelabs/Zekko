// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DecryptedWallet,
  DecryptError,
  deleteWalletFromStorage,
  hasStoredWallets,
  loadWalletsFromStorage,
  scrubWallet,
} from '../lib/wallet';
import { errMessage } from '../lib/format';
import { CreateWalletModal } from './CreateWalletModal';
import { DevnetBanner } from './DevnetBanner';
import { LockedView } from './LockedView';
import { RestoreWalletModal } from './RestoreWalletModal';
import { styles } from './styles';
import { UnlockedView } from './UnlockedView';

const IDLE_LOCK_MS = 5 * 60 * 1000;

export const WalletView: React.FC = () => {
  const [hasWallets, setHasWallets] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [wallets, setWallets] = useState<DecryptedWallet[]>([]);
  const [selectedWalletIndex, setSelectedWalletIndex] = useState(0);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerToast = useCallback((text: string, isError = false) => {
    setToastMessage({ text, isError });
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  const lock = useCallback(() => {
    setWallets((prev) => {
      prev.forEach(scrubWallet);
      return [];
    });
    setIsUnlocked(false);
    setPassphrase('');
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
    void hasStoredWallets().then(setHasWallets);
  }, []);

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
      triggerToast('Unlocked');
    } catch (err: unknown) {
      if (err instanceof DecryptError) {
        setUnlockError('Incorrect passphrase.');
      } else {
        setUnlockError(errMessage(err, 'Unlock failed'));
      }
    }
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
          <span style={styles.pqMark} aria-hidden="true">PQ</span>
          <span style={styles.logoText}>Zekko PQ</span>
        </div>
        <div style={styles.statusRow}>
          <span style={styles.heightTag}>WASM Local</span>
          {isUnlocked && (
            <button type="button" onClick={lock} style={styles.logoutBtn} aria-label="Lock wallet">
              Lock
            </button>
          )}
        </div>
      </header>

      <main style={styles.mainViewport}>
        <DevnetBanner />
        {!isUnlocked ? (
          <LockedView
            passphrase={passphrase}
            setPassphrase={setPassphrase}
            unlockError={unlockError}
            onUnlock={handleUnlock}
            onCreate={() => setShowCreate(true)}
            onRestore={() => setShowRestore(true)}
            hasWallets={hasWallets}
          />
        ) : (
          <UnlockedView
            wallets={wallets}
            selectedIndex={selectedWalletIndex}
            setSelectedIndex={setSelectedWalletIndex}
            onDelete={handleDelete}
            onCreate={() => setShowCreate(true)}
            onRestore={() => setShowRestore(true)}
            toast={triggerToast}
          />
        )}
      </main>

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
