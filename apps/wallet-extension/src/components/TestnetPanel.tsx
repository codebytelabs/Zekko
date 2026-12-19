// SPDX-License-Identifier: MIT OR Apache-2.0
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type AddressBalances,
  type TransferIntent,
  type TxRecord,
  ZekkoRpcError,
} from '@zekko/provider';
import { shortenAddress } from '../lib/address';
import { errMessage } from '../lib/format';
import { signLocalMessage } from '../lib/sign';
import {
  ZEKKO_CHAIN_ID,
  ZEKKO_MIN_TX_FEE_ZEK,
  ZEKKO_TX_DOMAIN,
  ZekkoRpcClient,
  formatAssetAmount,
  getExplorerTxUrl,
  isValidZkAddress,
  parseAssetAmount,
} from '../lib/testnet';
import type { DecryptedWallet } from '../lib/wallet';
import { styles } from './styles';

interface TestnetPanelProps {
  wallet: DecryptedWallet;
  zkAddress: string;
  rpcUrl: string;
  toast: (text: string, isError?: boolean) => void;
}

const EMPTY_BALANCES: AddressBalances = {
  tZKO: '0',
  tUSDC: '0',
  tWBTC: '0',
};

export const TestnetPanel: React.FC<TestnetPanelProps> = ({
  wallet,
  zkAddress,
  rpcUrl,
  toast,
}) => {
  const rpcClient = useMemo(() => new ZekkoRpcClient(rpcUrl), [rpcUrl]);
  const [balances, setBalances] = useState<AddressBalances>(EMPTY_BALANCES);
  const [nonce, setNonce] = useState(0);
  const [recentTxs, setRecentTxs] = useState<TxRecord[]>([]);
  const [loadingBalances, setLoadingBalances] = useState(false);
  const [faucetBusy, setFaucetBusy] = useState(false);
  const [sendBusy, setSendBusy] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [lastTxId, setLastTxId] = useState<string | null>(null);
  const [rpcError, setRpcError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const refreshAccount = useCallback(async () => {
    setLoadingBalances(true);
    setRpcError(null);
    try {
      const summary = await rpcClient.getAddress(zkAddress);
      setBalances(summary.balances);
      setNonce(summary.nonce);
      setRecentTxs(summary.txs.slice(0, 3));
    } catch (err: unknown) {
      if (err instanceof ZekkoRpcError && err.status === 404) {
        setBalances(EMPTY_BALANCES);
        setNonce(0);
        setRecentTxs([]);
      } else {
        setRpcError(errMessage(err, 'Unable to reach testnet RPC'));
      }
    } finally {
      setLoadingBalances(false);
    }
  }, [rpcClient, zkAddress]);

  useEffect(() => {
    void refreshAccount();
  }, [refreshAccount]);

  const handleClaimFaucet = async () => {
    setFaucetBusy(true);
    setRpcError(null);
    try {
      const res = await rpcClient.requestFaucet(zkAddress);
      setLastTxId(res.tx_id);
      toast('Faucet drip submitted (100 tZKO + 500 tUSDC)');
      await refreshAccount();
    } catch (err: unknown) {
      if (err instanceof ZekkoRpcError && err.retryAfterSecs !== undefined) {
        const msg = `Faucet rate-limited. Retry in ${err.retryAfterSecs}s.`;
        setRpcError(msg);
        toast(msg, true);
      } else {
        const msg = errMessage(err, 'Faucet request failed');
        setRpcError(msg);
        toast(msg, true);
      }
    } finally {
      setFaucetBusy(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendError(null);
    const cleanTo = recipient.trim();
    if (!isValidZkAddress(cleanTo)) {
      setSendError('Enter a valid recipient zk1... Bech32m address.');
      return;
    }

    let amountBase: bigint;
    try {
      amountBase = parseAssetAmount(amountInput, 'tZKO');
    } catch (err: unknown) {
      setSendError(errMessage(err, 'Invalid tZKO amount'));
      return;
    }
    if (amountBase <= 0n) {
      setSendError('Amount must be greater than zero.');
      return;
    }

    setSendBusy(true);
    try {
      let activeNonce = nonce;
      try {
        const fresh = await rpcClient.getAddress(zkAddress);
        activeNonce = Math.max(fresh.nonce, nonce);
      } catch {
        // Keep current nonce if address is freshly funded in mempool
      }

      const intent: TransferIntent = {
        chain_id: ZEKKO_CHAIN_ID,
        from: zkAddress,
        to: cleanTo,
        asset: 'tZKO',
        amount: amountBase.toString(),
        fee_zek: ZEKKO_MIN_TX_FEE_ZEK.toString(),
        nonce: activeNonce,
        expires_at_unix: Math.floor(Date.now() / 1000) + 300,
      };

      const signed = await signLocalMessage(
        wallet,
        ZEKKO_TX_DOMAIN,
        JSON.stringify(intent)
      );
      const submitted = await rpcClient.submitTransfer(signed.envelope);
      setLastTxId(submitted.tx_id);
      setNonce(activeNonce + 1);
      setRecipient('');
      setAmountInput('');
      toast(`Transfer sent (${signed.latencyMs.toFixed(1)} ms WASM sig)`);
      await refreshAccount();
    } catch (err: unknown) {
      setSendError(errMessage(err, 'Transfer failed'));
    } finally {
      setSendBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span
          style={{
            fontSize: '11px',
            fontFamily: 'var(--font-mono)',
            fontVariantNumeric: 'tabular-nums',
            color: 'var(--ink-secondary)',
          }}
        >
          Nonce: {nonce}
        </span>
        <button
          type="button"
          onClick={() => void refreshAccount()}
          disabled={loadingBalances}
          style={styles.refreshBtn}
        >
          {loadingBalances ? 'Syncing...' : 'Refresh'}
        </button>
      </div>

      <div style={styles.balanceGrid}>
        <div style={styles.balanceCard}>
          <span style={styles.balanceAsset}>tZKO</span>
          <span style={styles.balanceAmount}>
            {formatAssetAmount(balances.tZKO, 'tZKO', 4)}
          </span>
        </div>
        <div style={styles.balanceCard}>
          <span style={styles.balanceAsset}>tUSDC</span>
          <span style={styles.balanceAmount}>
            {formatAssetAmount(balances.tUSDC, 'tUSDC', 2)}
          </span>
        </div>
        <div style={styles.balanceCard}>
          <span style={styles.balanceAsset}>tWBTC</span>
          <span style={styles.balanceAmount}>
            {formatAssetAmount(balances.tWBTC, 'tWBTC', 6)}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => void handleClaimFaucet()}
        disabled={faucetBusy}
        style={{ ...styles.faucetBtn, ...(faucetBusy ? styles.btnDisabled : {}) }}
      >
        {faucetBusy ? 'Requesting Faucet...' : 'Claim Testnet Faucet (100 tZKO)'}
      </button>

      {rpcError && (
        <div role="alert" style={styles.signalBox}>
          {rpcError}
        </div>
      )}

      {lastTxId && (
        <div role="status" style={styles.okBox}>
          <div style={{ fontWeight: 600, marginBottom: '2px' }}>Transaction Submitted</div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontVariantNumeric: 'tabular-nums',
                fontSize: '11px',
              }}
            >
              {shortenAddress(lastTxId, 10, 8)}
            </span>
            <a
              href={getExplorerTxUrl(rpcUrl, lastTxId)}
              target="_blank"
              rel="noopener noreferrer"
              style={styles.link}
            >
              Explorer
            </a>
          </div>
        </div>
      )}

      <form onSubmit={(e) => void handleSend(e)} style={styles.walletManagerBox}>
        <div style={styles.managerHeader}>Send tZKO (Local WASM Sign)</div>

        {sendError && (
          <div role="alert" style={styles.errorBox}>
            {sendError}
          </div>
        )}

        <div style={styles.inputGroup}>
          <label htmlFor="send-to" style={styles.label}>
            Recipient (zk1...)
          </label>
          <input
            id="send-to"
            type="text"
            placeholder="zk1..."
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            disabled={sendBusy}
            style={{ ...styles.input, fontFamily: 'var(--font-mono)', fontSize: '11px' }}
          />
        </div>

        <div style={styles.inputGroup}>
          <label htmlFor="send-amount" style={styles.label}>
            Amount (tZKO · min fee 0.001 tZKO)
          </label>
          <input
            id="send-amount"
            type="text"
            inputMode="decimal"
            placeholder="1.5"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            disabled={sendBusy}
            style={{
              ...styles.input,
              fontFamily: 'var(--font-mono)',
              fontVariantNumeric: 'tabular-nums',
            }}
          />
        </div>

        <button
          type="submit"
          disabled={sendBusy}
          style={{ ...styles.primaryBtn, ...(sendBusy ? styles.btnDisabled : {}) }}
        >
          {sendBusy ? 'Signing & Sending...' : 'Sign & Send tZKO'}
        </button>
      </form>

      {recentTxs.length > 0 && (
        <div style={styles.walletManagerBox}>
          <div style={styles.managerHeader}>Recent Activity</div>
          {recentTxs.map((tx) => (
            <div key={tx.tx_id} style={styles.managerItem}>
              <div style={{ minWidth: 0 }}>
                <div style={styles.managerName}>
                  {tx.tx_type.toUpperCase()} · {tx.status}
                </div>
                <div style={styles.managerAddr}>
                  <span>{shortenAddress(tx.tx_id, 8, 6)}</span>
                </div>
              </div>
              <a
                href={getExplorerTxUrl(rpcUrl, tx.tx_id)}
                target="_blank"
                rel="noopener noreferrer"
                style={styles.link}
              >
                View
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
