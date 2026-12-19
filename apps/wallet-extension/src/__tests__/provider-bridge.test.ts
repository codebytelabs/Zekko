// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Unit tests for the `window.zekko` provider bridge, origin allowlist,
 * schema validation, explicit ApprovalGuard enforcement, and canonical `zk1...`
 * Bech32m address derivation.
 */

import { type HybridEnvelope, type ZekkoAccount } from '@zekko/provider';
import {
  ApprovalGuard,
  type ApprovalStore,
  type PendingApprovalRequest,
  ZEKKO_TESTNET_CHAIN_ID,
} from '../lib/approvalGuard';
import {
  MAX_PAYLOAD_UTF8_BYTES,
  PROVIDER_MESSAGE_FLAG,
  isAllowedDappOrigin,
  isValidRpcSwitchUrl,
  parseHumanReadablePayload,
  validateProviderRequest,
} from '../lib/providerBridge';
import { createLocalHybridWallet, signLocalMessage } from '../lib/sign';
import {
  getExplorerTxUrl,
  isAllowedRpcUrl,
  isValidZkAddress,
  keyIdHexToZkAddress,
  toPublicZekkoAccount,
} from '../lib/testnet';

function createMemoryApprovalHarness() {
  let approvedOrigins: string[] = [];
  let pendingApprovals: PendingApprovalRequest[] = [];
  let switchedRpc: string | null = null;
  let activeAccount: ZekkoAccount | null = {
    address: keyIdHexToZkAddress('ab'.repeat(32)),
    scheme: 'hybrid-ed25519-mldsa65',
    keyIdHex: 'ab'.repeat(32),
  };
  const openedPrompts: PendingApprovalRequest[] = [];

  const store: ApprovalStore = {
    getApprovedOrigins: async () => [...approvedOrigins],
    setApprovedOrigins: async (next) => {
      approvedOrigins = [...next];
    },
    getActiveAccount: async () => activeAccount,
    getPendingApprovals: async () => [...pendingApprovals],
    setPendingApprovals: async (next) => {
      pendingApprovals = [...next];
    },
    switchRpcUrl: async (url) => {
      switchedRpc = url;
    },
    openApprovalPopup: async (req) => {
      openedPrompts.push(req);
    },
  };

  return {
    store,
    guard: new ApprovalGuard(store, 5_000),
    openedPrompts,
    getSwitchedRpc: () => switchedRpc,
    setActiveAccount: (acc: ZekkoAccount | null) => {
      activeAccount = acc;
    },
    getPendingSnapshot: () => [...pendingApprovals],
  };
}

describe('dApp origin allowlist & RPC URL validation', () => {
  test('accepts Zekko production, Vercel preview, and localhost origins', () => {
    expect(isAllowedDappOrigin('https://zekko.network')).toBe(true);
    expect(isAllowedDappOrigin('https://testnet.zekko.network')).toBe(true);
    expect(isAllowedDappOrigin('https://zekko-web-git-main.vercel.app')).toBe(true);
    expect(isAllowedDappOrigin('http://localhost:3000')).toBe(true);
    expect(isAllowedDappOrigin('http://127.0.0.1:8080')).toBe(true);
  });

  test('rejects untrusted, spoofed, opaque, or insecure non-local origins', () => {
    expect(isAllowedDappOrigin('https://evil.com')).toBe(false);
    expect(isAllowedDappOrigin('https://zekko.network.evil.com')).toBe(false);
    expect(isAllowedDappOrigin('https://notvercel.app')).toBe(false);
    expect(isAllowedDappOrigin('http://zekko.network')).toBe(false);
    expect(isAllowedDappOrigin('http://evil.localhost.com')).toBe(false);
    expect(isAllowedDappOrigin('file://')).toBe(false);
    expect(isAllowedDappOrigin('null')).toBe(false);
    expect(isAllowedDappOrigin('')).toBe(false);
  });

  test('isAllowedRpcUrl & isValidRpcSwitchUrl permit HTTPS and localhost HTTP only', () => {
    expect(isAllowedRpcUrl('https://testnet-rpc.zekko.network')).toBe(true);
    expect(isAllowedRpcUrl('http://127.0.0.1:26657')).toBe(true);
    expect(isAllowedRpcUrl('http://localhost:26657')).toBe(true);
    expect(isAllowedRpcUrl('http://remote-node.example.com:26657')).toBe(false);
    expect(isAllowedRpcUrl('ws://127.0.0.1:26657')).toBe(false);

    expect(isValidRpcSwitchUrl('https://zekko-node.up.railway.app')).toBe(true);
    expect(isValidRpcSwitchUrl('http://127.0.0.1:26657')).toBe(true);
    expect(isValidRpcSwitchUrl('http://attacker.com:26657')).toBe(false);
  });
});

describe('provider postMessage schema validation', () => {
  test('validates permitted methods and signEnvelope payload bounds', () => {
    const validReq = validateProviderRequest({
      [PROVIDER_MESSAGE_FLAG]: true,
      direction: 'inpage-to-content',
      id: 'req-1',
      method: 'zekko_requestAccounts',
    });
    expect(validReq.ok).toBe(true);

    const validSign = validateProviderRequest({
      [PROVIDER_MESSAGE_FLAG]: true,
      direction: 'inpage-to-content',
      id: 'req-2',
      method: 'zekko_signEnvelope',
      params: {
        domain: 'zekko-testnet-1:tx:v1',
        payloadUtf8: '{"to":"zk1..."}',
      },
    });
    expect(validSign.ok).toBe(true);
  });

  test('rejects unknown methods, missing sign params, and oversized payloads', () => {
    const badMethod = validateProviderRequest({
      [PROVIDER_MESSAGE_FLAG]: true,
      direction: 'inpage-to-content',
      id: 'req-3',
      method: 'eth_sendTransaction',
    });
    expect(badMethod.ok).toBe(false);

    const oversized = validateProviderRequest({
      [PROVIDER_MESSAGE_FLAG]: true,
      direction: 'inpage-to-content',
      id: 'req-4',
      method: 'zekko_signEnvelope',
      params: {
        domain: 'zekko-testnet-1:tx:v1',
        payloadUtf8: 'x'.repeat(MAX_PAYLOAD_UTF8_BYTES + 1),
      },
    });
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) {
      expect(oversized.error).toMatch(/exceeds maximum/);
    }
  });

  test('parseHumanReadablePayload extracts transfer & swap summaries', () => {
    const transfer = parseHumanReadablePayload(
      'zekko-testnet-1:tx:v1',
      JSON.stringify({
        chain_id: 'zekko-testnet-1',
        from: 'zk1sender',
        to: 'zk1recipient',
        asset: 'tZKO',
        amount: '1000000000000000000',
        fee_zek: '1000000000000000',
        nonce: 3,
      })
    );
    expect(transfer.kind).toBe('transfer');
    expect(transfer.summaryLines.some((l) => l.value === 'Transfer Intent')).toBe(true);
    expect(transfer.summaryLines.some((l) => l.label === 'Nonce' && l.value === '3')).toBe(true);

    const swap = parseHumanReadablePayload(
      'zekko-testnet-1:swap:v1',
      JSON.stringify({
        chain_id: 'zekko-testnet-1',
        pool_id: 'tZKO-tUSDC',
        token_in: 'tZKO',
        amount_in: '5000000000000000000',
        min_amount_out: '1000000',
        nonce: 4,
      })
    );
    expect(swap.kind).toBe('swap');
    expect(swap.summaryLines.some((l) => l.value === 'AMM Swap Intent')).toBe(true);
  });
});

describe('ApprovalGuard security invariants', () => {
  test('rejects untrusted origin before processing any method', async () => {
    const { guard } = createMemoryApprovalHarness();
    const res = await guard.handleRequest('https://evil.example', {
      id: 'req-evil',
      method: 'zekko_chainId',
    });
    expect(res.error?.code).toBe(4100);
    expect(res.result).toBeUndefined();
  });

  test('returns canonical chainId and gates zekko_accounts on origin approval', async () => {
    const { guard } = createMemoryApprovalHarness();
    const chainRes = await guard.handleRequest('https://zekko.network', {
      id: 'c1',
      method: 'zekko_chainId',
    });
    expect(chainRes.result).toBe(ZEKKO_TESTNET_CHAIN_ID);

    const accBefore = await guard.handleRequest('https://zekko.network', {
      id: 'a1',
      method: 'zekko_accounts',
    });
    expect(accBefore.result).toEqual([]);
  });

  test('zekko_requestAccounts opens prompt and resolves/rejects only on explicit user action', async () => {
    const { guard, openedPrompts, store } = createMemoryApprovalHarness();
    const origin = 'https://zekko.network';

    // Rejection path
    const rejectPromise = guard.handleRequest(origin, {
      id: 'conn-reject',
      method: 'zekko_requestAccounts',
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(openedPrompts).toHaveLength(1);
    expect(openedPrompts[0]!.type).toBe('connect');

    await guard.resolveDecision({
      id: 'conn-reject',
      approved: false,
      reason: 'User denied origin',
    });
    const rejected = await rejectPromise;
    expect(rejected.error?.code).toBe(4001);
    expect(await store.getApprovedOrigins()).toEqual([]);

    // Approval path
    const approvePromise = guard.handleRequest(origin, {
      id: 'conn-ok',
      method: 'zekko_requestAccounts',
    });
    await new Promise((r) => setTimeout(r, 10));
    const account = await store.getActiveAccount();
    await guard.resolveDecision({
      id: 'conn-ok',
      approved: true,
      accounts: account ? [account] : [],
    });
    const approved = await approvePromise;
    expect(approved.error).toBeUndefined();
    expect(approved.result).toEqual([account]);
    expect(await store.getApprovedOrigins()).toEqual([origin]);
  });

  test('zekko_signEnvelope rejects unapproved origins and NEVER signs silently even when approved', async () => {
    const { guard, openedPrompts, store, getPendingSnapshot } = createMemoryApprovalHarness();
    const origin = 'http://localhost:3000';

    // Unapproved origin cannot request signature
    const unauth = await guard.handleRequest(origin, {
      id: 'sign-unauth',
      method: 'zekko_signEnvelope',
      params: { domain: 'zekko-testnet-1:tx:v1', payloadUtf8: '{"amount":"1"}' },
    });
    expect(unauth.error?.code).toBe(4100);
    expect(openedPrompts).toHaveLength(0);

    // Connect origin first
    const connPromise = guard.handleRequest(origin, {
      id: 'conn-1',
      method: 'zekko_requestAccounts',
    });
    await new Promise((r) => setTimeout(r, 10));
    const account = await store.getActiveAccount();
    await guard.resolveDecision({
      id: 'conn-1',
      approved: true,
      accounts: account ? [account] : [],
    });
    await connPromise;

    // Now request signature -> MUST enqueue pending prompt and wait
    const signPromise = guard.handleRequest(origin, {
      id: 'sign-1',
      method: 'zekko_signEnvelope',
      params: { domain: 'zekko-testnet-1:tx:v1', payloadUtf8: '{"amount":"100"}' },
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(getPendingSnapshot()).toHaveLength(1);
    expect(getPendingSnapshot()[0]!.type).toBe('signEnvelope');

    // Explicit approval supplies locally WASM-signed HybridEnvelope
    const wallet = await createLocalHybridWallet('hybrid-ed25519-mldsa65');
    const signed = await signLocalMessage(wallet, 'zekko-testnet-1:tx:v1', '{"amount":"100"}');

    await guard.resolveDecision({
      id: 'sign-1',
      approved: true,
      envelope: signed.envelope,
    });
    const signResult = await signPromise;
    expect(signResult.error).toBeUndefined();
    expect((signResult.result as HybridEnvelope).domain).toBe('zekko-testnet-1:tx:v1');
    expect(getPendingSnapshot()).toHaveLength(0);

    // Revoking origin blocks subsequent accounts & sign requests
    await guard.revokeOrigin(origin);
    const accAfter = await guard.handleRequest(origin, {
      id: 'acc-after',
      method: 'zekko_accounts',
    });
    expect(accAfter.result).toEqual([]);
  });
});

describe('canonical zk1 address derivation & explorer links', () => {
  test('derives valid Bech32m zk1... address from keyIdHex and builds explorer tx URLs', async () => {
    const localWallet = await createLocalHybridWallet('hybrid-secp256k1-mldsa65');
    const zkAddress = keyIdHexToZkAddress(localWallet.keyIdHex);
    expect(zkAddress.startsWith('zk1')).toBe(true);
    expect(isValidZkAddress(zkAddress)).toBe(true);

    const pub = toPublicZekkoAccount({
      name: 'test-1',
      address: localWallet.address,
      scheme: localWallet.scheme,
      classicalPkHex: localWallet.classicalPkHex,
      pqPkHex: localWallet.pqPkHex,
      classicalSkHex: localWallet.classicalSkHex,
      pqSkHex: localWallet.pqSkHex,
      keyIdHex: localWallet.keyIdHex,
      ethAddress: localWallet.ethAddress,
    });
    expect(pub.address).toBe(zkAddress);
    expect(pub.ethAddress).toBe(localWallet.ethAddress);
    expect(Object.keys(pub)).not.toContain('classicalSkHex');
    expect(Object.keys(pub)).not.toContain('pqSkHex');

    expect(getExplorerTxUrl('https://testnet-rpc.zekko.network', 'abc123')).toBe(
      'https://zekko.network/explorer/tx/abc123'
    );
    expect(getExplorerTxUrl('http://127.0.0.1:26657', 'abc123')).toBe(
      'http://localhost:3000/explorer/tx/abc123'
    );
  });
});
