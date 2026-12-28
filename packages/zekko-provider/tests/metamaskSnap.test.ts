// SPDX-License-Identifier: MIT OR Apache-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addNetworkToSnap,
  DEFAULT_ZEKKO_SNAP_ID,
  detectMetaMaskSnapSupport,
  getDefaultSnapId,
  getMetaMaskProvider,
  getSnapAccount,
  getSnapNetwork,
  invokeZekkoSnap,
  mapMetaMaskSnapError,
  NPM_ZEKKO_SNAP_ID,
  requestZekkoSnap,
  resolveAddNetworkTarget,
  resolveHybridScheme,
  runGuardedSubmission,
  signEnvelopeWithSnap,
  toZekkoAccount,
  verifyEnvelopeWithSnap,
  ZEKKO_CHAIN_ID,
  ZEKKO_CHAIN_NAME,
  ZEKKO_DEFAULT_SCHEME,
  ZEKKO_MIN_TX_FEE_ZEK,
  ZEKKO_SWAP_DOMAIN,
  ZEKKO_TESTNET_EXPLORER_URL,
  ZEKKO_TX_DOMAIN,
  ZekkoRpcClient,
  ZekkoSnapError,
  type Eip1193Provider,
  type Eip6963ProviderDetail,
  type HybridEnvelope,
  type SnapAccountResponse,
  type SwapIntent,
  type TransferIntent,
  type ZekkoAccount,
  type ZekkoInjectedProvider,
} from '../src/index.js';
import {
  buildSwapIntent,
  buildTransferIntent,
  executeAddTestnetToWallet,
  type AddTestnetOrchestrationDeps,
} from '../src/react.js';

const MOCK_ADDRESS = 'zk1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqp0l89s';
const MOCK_RECIPIENT = 'zk1pgqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqp4a36d';
const MOCK_KEY_ID_HEX = '11'.repeat(32);

const MOCK_ENVELOPE: HybridEnvelope = {
  version: 1,
  scheme: 'hybrid-ed25519-mldsa65',
  domain: ZEKKO_TX_DOMAIN,
  payload: [1, 2, 3],
  classical_pk: [10],
  pq_pk: [20],
  classical_sig: [30],
  pq_sig: [40],
};

const MOCK_SNAP_ACCOUNT: SnapAccountResponse = {
  address: MOCK_ADDRESS,
  scheme: 'hybrid-ed25519-mldsa65',
  keyIdHex: MOCK_KEY_ID_HEX,
  classicalPkHex: 'aa'.repeat(32),
  pqPkHex: 'bb'.repeat(64),
  ethAddress: '0x1234567890abcdef1234567890abcdef12345678',
  network: {
    chainId: ZEKKO_CHAIN_ID,
    chainName: ZEKKO_CHAIN_NAME,
    rpcUrl: 'https://testnet-rpc.zekko.network',
    explorerUrl: ZEKKO_TESTNET_EXPLORER_URL,
  },
};

function installMockWindow(props: {
  ethereum?: unknown;
  zekko?: ZekkoInjectedProvider;
  eip6963?: readonly Eip6963ProviderDetail[];
}): void {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const mockWindow = {
    ethereum: props.ethereum,
    zekko: props.zekko,
    addEventListener(type: string, listener: (event: Event) => void): void {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: (event: Event) => void): void {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent(event: Event): boolean {
      if (event.type === 'eip6963:requestProvider' && props.eip6963) {
        const announceListeners = listeners.get('eip6963:announceProvider');
        if (announceListeners) {
          for (const detail of props.eip6963) {
            const customEvent = Object.assign(new Event('eip6963:announceProvider'), {
              detail,
            });
            for (const fn of announceListeners) {
              fn(customEvent);
            }
          }
        }
      }
      return true;
    },
  };
  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
}

function makeMockProvider(
  impl: (args: { method: string; params?: unknown[] | Record<string, unknown> }) => Promise<unknown>,
  flags: Partial<Eip1193Provider> = {}
): Eip1193Provider {
  return {
    isMetaMask: true,
    request: vi.fn(impl) as Eip1193Provider['request'],
    ...flags,
  };
}

function makeDeps(
  overrides: Partial<AddTestnetOrchestrationDeps> = {}
): AddTestnetOrchestrationDeps {
  return {
    mode: null,
    account: null,
    hasExtension: false,
    hasMetaMask: false,
    hasMetaMaskSnaps: false,
    hasWebVault: false,
    rpcUrl: 'https://testnet-rpc.zekko.network',
    snapId: DEFAULT_ZEKKO_SNAP_ID,
    applyRpcUrl: vi.fn(),
    setRpcUrl: vi.fn(async () => undefined),
    applySnapSession: vi.fn(async () => undefined),
    connectExtension: vi.fn(async (): Promise<ZekkoAccount> => ({
      address: MOCK_ADDRESS,
      scheme: ZEKKO_DEFAULT_SCHEME,
      keyIdHex: MOCK_KEY_ID_HEX,
    })),
    refreshBalancesForAddress: vi.fn(async () => null),
    ...overrides,
  };
}

describe('Snap ID defaults and environment overrides', () => {
  const originalSnapEnv = process.env['NEXT_PUBLIC_ZEKKO_SNAP_ID'];

  afterEach(() => {
    if (originalSnapEnv === undefined) {
      delete process.env['NEXT_PUBLIC_ZEKKO_SNAP_ID'];
    } else {
      process.env['NEXT_PUBLIC_ZEKKO_SNAP_ID'] = originalSnapEnv;
    }
  });

  it('exposes canonical local and npm Snap IDs and respects NEXT_PUBLIC_ZEKKO_SNAP_ID', () => {
    expect(DEFAULT_ZEKKO_SNAP_ID).toBe('local:http://localhost:8080');
    expect(NPM_ZEKKO_SNAP_ID).toBe('npm:@zekko/snap');

    delete process.env['NEXT_PUBLIC_ZEKKO_SNAP_ID'];
    expect(getDefaultSnapId()).toBe(DEFAULT_ZEKKO_SNAP_ID);

    process.env['NEXT_PUBLIC_ZEKKO_SNAP_ID'] = '  npm:@zekko/snap  ';
    expect(getDefaultSnapId()).toBe(NPM_ZEKKO_SNAP_ID);

    process.env['NEXT_PUBLIC_ZEKKO_SNAP_ID'] = '   ';
    expect(getDefaultSnapId()).toBe(DEFAULT_ZEKKO_SNAP_ID);
  });
});

describe('MetaMask & Flask discovery (EIP-1193, providers[], EIP-6963)', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('returns false detection when window.ethereum is absent', async () => {
    installMockWindow({});
    expect(getMetaMaskProvider()).toBeNull();
    await expect(detectMetaMaskSnapSupport()).resolves.toEqual({
      hasMetaMask: false,
      supportsSnaps: false,
      isFlask: false,
      providerName: null,
    });
  });

  it('ignores Phantom, Rabby, and Trust impersonators setting isMetaMask: true', async () => {
    const phantom = makeMockProvider(async () => 'Phantom/1.0', { isPhantom: true });
    const rabby = makeMockProvider(async () => 'Rabby/1.0', { isRabby: true });
    const trust = makeMockProvider(async () => 'Trust/1.0', { isTrustWallet: true });

    installMockWindow({ ethereum: phantom });
    expect(getMetaMaskProvider()).toBeNull();

    installMockWindow({
      ethereum: {
        isMetaMask: true,
        providers: [phantom, rabby, trust],
        request: phantom.request,
      },
    });
    expect(getMetaMaskProvider()).toBeNull();
    await expect(detectMetaMaskSnapSupport()).resolves.toEqual({
      hasMetaMask: false,
      supportsSnaps: false,
      isFlask: false,
      providerName: null,
    });
  });

  it('selects genuine MetaMask Flask inside providers[] alongside impersonators', async () => {
    const phantom = makeMockProvider(async () => 'Phantom', { isPhantom: true });
    const rabby = makeMockProvider(async () => 'Rabby', { isRabby: true });
    const flask = makeMockProvider(async ({ method }) => {
      if (method === 'web3_clientVersion') return 'MetaMask/v11.16.0-flask.0';
      if (method === 'wallet_getSnaps') return {};
      return null;
    });

    installMockWindow({
      ethereum: {
        isMetaMask: true,
        isPhantom: true,
        providers: [phantom, rabby, flask],
        request: phantom.request,
      },
    });

    expect(getMetaMaskProvider()).toBe(flask);
    await expect(detectMetaMaskSnapSupport()).resolves.toEqual({
      hasMetaMask: true,
      supportsSnaps: true,
      isFlask: true,
      providerName: 'MetaMask Flask',
    });
  });

  it('gracefully reports supportsSnaps: false on standard MetaMask without throwing', async () => {
    const regularMetaMask = makeMockProvider(async ({ method }) => {
      if (method === 'web3_clientVersion') return 'MetaMask/v11.14.0';
      if (method === 'wallet_getSnaps') {
        throw { code: -32601, message: 'Method wallet_getSnaps not supported' };
      }
      return null;
    });

    installMockWindow({ ethereum: regularMetaMask });

    await expect(detectMetaMaskSnapSupport()).resolves.toEqual({
      hasMetaMask: true,
      supportsSnaps: false,
      isFlask: false,
      providerName: 'MetaMask',
    });
  });

  it('prefers EIP-6963 io.metamask.flask over standard io.metamask and ignores spoofed RDNS', async () => {
    const spoof = makeMockProvider(async () => 'Spoof/1.0');
    const standardMm = makeMockProvider(async ({ method }) => {
      if (method === 'web3_clientVersion') return 'MetaMask/v12.0.0';
      if (method === 'wallet_getSnaps') return {};
      return null;
    });
    const flaskMm = makeMockProvider(async ({ method }) => {
      if (method === 'web3_clientVersion') return 'MetaMask/v12.1.0-flask.0';
      if (method === 'wallet_getSnaps') return { [DEFAULT_ZEKKO_SNAP_ID]: {} };
      return null;
    });

    installMockWindow({
      eip6963: [
        {
          info: { uuid: '1', name: 'Phantom', icon: '', rdns: 'app.phantom' },
          provider: spoof,
        },
        {
          info: { uuid: '2', name: 'MetaMask', icon: '', rdns: 'io.metamask' },
          provider: standardMm,
        },
        {
          info: { uuid: '3', name: 'MetaMask Flask', icon: '', rdns: 'io.metamask.flask' },
          provider: flaskMm,
        },
      ],
    });

    expect(getMetaMaskProvider()).toBe(flaskMm);
    await expect(detectMetaMaskSnapSupport()).resolves.toEqual({
      hasMetaMask: true,
      supportsSnaps: true,
      isFlask: true,
      providerName: 'MetaMask Flask',
    });
  });
});

describe('Snap RPC wrappers, connectMetaMaskSnap & signing', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('invokes wallet_requestSnaps and all 5 @zekko/snap RPC methods with exact wire shapes', async () => {
    const calls: Array<{ method: string; params?: unknown }> = [];
    const provider = makeMockProvider(async ({ method, params }) => {
      calls.push({ method, params });
      if (method === 'wallet_requestSnaps') {
        return { [DEFAULT_ZEKKO_SNAP_ID]: { id: DEFAULT_ZEKKO_SNAP_ID, enabled: true } };
      }
      if (method === 'wallet_invokeSnap') {
        const req = (params as { request: { method: string } }).request;
        if (req.method === 'zekko_getAccount') return MOCK_SNAP_ACCOUNT;
        if (req.method === 'zekko_getNetwork') return MOCK_SNAP_ACCOUNT.network;
        if (req.method === 'zekko_addNetwork') {
          return { added: true, network: MOCK_SNAP_ACCOUNT.network };
        }
        if (req.method === 'zekko_signEnvelope') {
          return {
            envelope: MOCK_ENVELOPE,
            address: MOCK_ADDRESS,
            scheme: ZEKKO_DEFAULT_SCHEME,
          };
        }
        if (req.method === 'zekko_verifyEnvelope') {
          return { valid: true };
        }
      }
      return null;
    });

    installMockWindow({ ethereum: provider });

    await requestZekkoSnap();
    const account = await getSnapAccount('hybrid-secp256k1-mldsa65');
    expect(account.address).toBe(MOCK_ADDRESS);
    expect(toZekkoAccount(account)).toEqual({
      address: MOCK_ADDRESS,
      scheme: 'hybrid-ed25519-mldsa65',
      keyIdHex: MOCK_KEY_ID_HEX,
      ethAddress: MOCK_SNAP_ACCOUNT.ethAddress,
    });

    const network = await getSnapNetwork();
    expect(network.chainId).toBe(ZEKKO_CHAIN_ID);

    const addRes = await addNetworkToSnap({
      chainId: ZEKKO_CHAIN_ID,
      chainName: ZEKKO_CHAIN_NAME,
      rpcUrl: 'https://testnet-rpc.zekko.network',
      explorerUrl: ZEKKO_TESTNET_EXPLORER_URL,
    });
    expect(addRes.added).toBe(true);

    const signRes = await signEnvelopeWithSnap(
      ZEKKO_TX_DOMAIN,
      '{"hello":"world"}',
      ZEKKO_DEFAULT_SCHEME
    );
    expect(signRes.envelope).toEqual(MOCK_ENVELOPE);

    const verifyRes = await verifyEnvelopeWithSnap(MOCK_ENVELOPE);
    expect(verifyRes.valid).toBe(true);

    expect(calls[0]).toEqual({
      method: 'wallet_requestSnaps',
      params: { [DEFAULT_ZEKKO_SNAP_ID]: {} },
    });
    expect(calls[1]).toEqual({
      method: 'wallet_invokeSnap',
      params: {
        snapId: DEFAULT_ZEKKO_SNAP_ID,
        request: {
          method: 'zekko_getAccount',
          params: { scheme: 'hybrid-secp256k1-mldsa65' },
        },
      },
    });
    expect(calls[2]).toEqual({
      method: 'wallet_invokeSnap',
      params: {
        snapId: DEFAULT_ZEKKO_SNAP_ID,
        request: { method: 'zekko_getNetwork', params: {} },
      },
    });
    expect(calls[3]).toEqual({
      method: 'wallet_invokeSnap',
      params: {
        snapId: DEFAULT_ZEKKO_SNAP_ID,
        request: {
          method: 'zekko_addNetwork',
          params: {
            chainId: ZEKKO_CHAIN_ID,
            chainName: ZEKKO_CHAIN_NAME,
            rpcUrl: 'https://testnet-rpc.zekko.network',
            explorerUrl: ZEKKO_TESTNET_EXPLORER_URL,
          },
        },
      },
    });
    expect(calls[4]).toEqual({
      method: 'wallet_invokeSnap',
      params: {
        snapId: DEFAULT_ZEKKO_SNAP_ID,
        request: {
          method: 'zekko_signEnvelope',
          params: {
            domain: ZEKKO_TX_DOMAIN,
            payload: '{"hello":"world"}',
            scheme: ZEKKO_DEFAULT_SCHEME,
          },
        },
      },
    });
    expect(calls[5]).toEqual({
      method: 'wallet_invokeSnap',
      params: {
        snapId: DEFAULT_ZEKKO_SNAP_ID,
        request: {
          method: 'zekko_verifyEnvelope',
          params: { envelope: MOCK_ENVELOPE },
        },
      },
    });
  });

  it('signs transfer & swap intents via zekko_signEnvelope and submits returned HybridEnvelope to RPC', async () => {
    const invoked: Array<{ method: string; params: Record<string, unknown> }> = [];
    const provider = makeMockProvider(async ({ method, params }) => {
      if (method === 'wallet_invokeSnap') {
        const req = (params as { request: { method: string; params: Record<string, unknown> } })
          .request;
        invoked.push(req);
        return {
          envelope: {
            ...MOCK_ENVELOPE,
            domain: req.params['domain'] as string,
          },
          address: MOCK_ADDRESS,
          scheme: ZEKKO_DEFAULT_SCHEME,
        };
      }
      return null;
    });
    installMockWindow({ ethereum: provider });

    const submittedUrls: Array<{ url: string; envelope: HybridEnvelope }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = JSON.parse((init?.body as string) ?? '{}') as { envelope: HybridEnvelope };
      submittedUrls.push({ url, envelope: body.envelope });
      return new Response(
        JSON.stringify({ tx_id: 'cc'.repeat(32), status: 'pending' }),
        { status: 200 }
      );
    });
    const rpcClient = new ZekkoRpcClient('https://testnet-rpc.zekko.network', {
      fetchImpl: mockFetch,
    });

    const session = {
      gen: 1,
      rpcUrl: 'https://testnet-rpc.zekko.network',
      address: MOCK_ADDRESS,
    };

    const txOut = await runGuardedSubmission({
      getSession: () => session,
      resolveNonce: async () => 5,
      sign: async (activeNonce) => {
        const intent = buildTransferIntent(
          MOCK_ADDRESS,
          { to: MOCK_RECIPIENT, asset: 'ZKO', amount: '1000000000000000000' },
          activeNonce
        );
        const signed = await signEnvelopeWithSnap(
          ZEKKO_TX_DOMAIN,
          JSON.stringify(intent),
          resolveHybridScheme('hybrid-ed25519-mldsa65'),
          DEFAULT_ZEKKO_SNAP_ID
        );
        return signed.envelope;
      },
      submit: (_url, envelope) => rpcClient.submitTransfer(envelope),
    });

    expect(txOut.result.tx_id).toBe('cc'.repeat(32));
    expect(invoked[0]?.method).toBe('zekko_signEnvelope');
    expect(invoked[0]?.params['domain']).toBe(ZEKKO_TX_DOMAIN);
    const decodedTx = JSON.parse(invoked[0]?.params['payload'] as string) as TransferIntent;
    expect(decodedTx.nonce).toBe(5);
    expect(decodedTx.to).toBe(MOCK_RECIPIENT);
    expect(decodedTx.fee_zek).toBe(ZEKKO_MIN_TX_FEE_ZEK.toString());
    expect(submittedUrls[0]?.url).toBe('https://testnet-rpc.zekko.network/v1/tx/submit');
    expect(submittedUrls[0]?.envelope.domain).toBe(ZEKKO_TX_DOMAIN);

    const swapOut = await runGuardedSubmission({
      getSession: () => session,
      resolveNonce: async () => 6,
      sign: async (activeNonce) => {
        const intent = buildSwapIntent(
          MOCK_ADDRESS,
          {
            poolId: 'ZKO-USDC',
            tokenIn: 'ZKO',
            amountIn: '10000000000000000000',
            minAmountOut: '1000000',
          },
          activeNonce
        );
        const signed = await signEnvelopeWithSnap(
          ZEKKO_SWAP_DOMAIN,
          JSON.stringify(intent),
          resolveHybridScheme('unknown-scheme'),
          DEFAULT_ZEKKO_SNAP_ID
        );
        return signed.envelope;
      },
      submit: (_url, envelope) => rpcClient.submitSwap(envelope),
    });

    expect(swapOut.result.tx_id).toBe('cc'.repeat(32));
    expect(invoked[1]?.method).toBe('zekko_signEnvelope');
    expect(invoked[1]?.params['domain']).toBe(ZEKKO_SWAP_DOMAIN);
    expect(invoked[1]?.params['scheme']).toBe(ZEKKO_DEFAULT_SCHEME);
    const decodedSwap = JSON.parse(invoked[1]?.params['payload'] as string) as SwapIntent;
    expect(decodedSwap.nonce).toBe(6);
    expect(decodedSwap.pool_id).toBe('ZKO-USDC');
    expect(submittedUrls[1]?.url).toBe('https://testnet-rpc.zekko.network/v1/swap/submit');
    expect(submittedUrls[1]?.envelope.domain).toBe(ZEKKO_SWAP_DOMAIN);

    expect(() =>
      buildTransferIntent(
        MOCK_ADDRESS,
        { to: MOCK_RECIPIENT, amount: '1', feeZek: '1' },
        0
      )
    ).toThrow(/below minimum/);
  });
});

describe('addTestnetToWallet smart dispatch', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('resolves auto target by active mode, then extension, then metamask-snap, then web-vault', () => {
    expect(
      resolveAddNetworkTarget('auto', {
        mode: 'web-vault',
        hasExtension: true,
        hasMetaMask: true,
        hasMetaMaskSnaps: true,
      })
    ).toBe('web-vault');

    expect(
      resolveAddNetworkTarget('auto', {
        mode: 'metamask-snap',
        hasExtension: true,
        hasMetaMask: true,
        hasMetaMaskSnaps: true,
      })
    ).toBe('metamask-snap');

    expect(
      resolveAddNetworkTarget('auto', {
        mode: null,
        hasExtension: true,
        hasMetaMask: true,
        hasMetaMaskSnaps: true,
      })
    ).toBe('extension');

    expect(
      resolveAddNetworkTarget('auto', {
        mode: null,
        hasExtension: false,
        hasMetaMask: true,
        hasMetaMaskSnaps: false,
      })
    ).toBe('metamask-snap');

    expect(
      resolveAddNetworkTarget('auto', {
        mode: null,
        hasExtension: false,
        hasMetaMask: false,
        hasMetaMaskSnaps: false,
      })
    ).toBe('web-vault');
  });

  it('executes wallet_requestSnaps -> zekko_addNetwork -> zekko_getAccount for metamask-snap target', async () => {
    const order: string[] = [];
    const customRpc = 'https://custom-rpc.zekko.network';
    const provider = makeMockProvider(async ({ method, params }) => {
      if (method === 'wallet_requestSnaps') {
        order.push('wallet_requestSnaps');
        return { [NPM_ZEKKO_SNAP_ID]: {} };
      }
      if (method === 'wallet_invokeSnap') {
        const req = (params as { request: { method: string } }).request;
        order.push(req.method);
        if (req.method === 'zekko_addNetwork') {
          return {
            added: true,
            network: {
              chainId: ZEKKO_CHAIN_ID,
              chainName: ZEKKO_CHAIN_NAME,
              rpcUrl: customRpc,
              explorerUrl: ZEKKO_TESTNET_EXPLORER_URL,
            },
          };
        }
        if (req.method === 'zekko_getAccount') {
          return MOCK_SNAP_ACCOUNT;
        }
      }
      return null;
    });
    installMockWindow({ ethereum: provider });

    const deps = makeDeps({ hasMetaMask: true, hasMetaMaskSnaps: true });
    const result = await executeAddTestnetToWallet(
      'metamask-snap',
      { rpcUrl: customRpc, snapId: NPM_ZEKKO_SNAP_ID, scheme: 'hybrid-ed25519-mldsa87' },
      deps
    );

    expect(order).toEqual(['wallet_requestSnaps', 'zekko_addNetwork', 'zekko_getAccount']);
    expect(result.target).toBe('metamask-snap');
    expect(result.added).toBe(true);
    expect(result.connected).toBe(true);
    expect(result.rpcUrl).toBe(customRpc);
    expect(result.account?.address).toBe(MOCK_ADDRESS);
    expect(deps.applySnapSession).toHaveBeenCalledWith(
      toZekkoAccount(MOCK_SNAP_ACCOUNT),
      customRpc,
      NPM_ZEKKO_SNAP_ID
    );
  });

  it('handles declined zekko_addNetwork gracefully without connecting', async () => {
    const provider = makeMockProvider(async ({ method, params }) => {
      if (method === 'wallet_requestSnaps') return {};
      if (method === 'wallet_invokeSnap') {
        const req = (params as { request: { method: string } }).request;
        if (req.method === 'zekko_addNetwork') {
          return { added: false, network: MOCK_SNAP_ACCOUNT.network };
        }
      }
      return null;
    });
    installMockWindow({ ethereum: provider });

    const deps = makeDeps({ hasMetaMask: true, hasMetaMaskSnaps: true });
    const result = await executeAddTestnetToWallet('metamask-snap', undefined, deps);

    expect(result.added).toBe(false);
    expect(result.connected).toBe(false);
    expect(result.account).toBeNull();
    expect(deps.applySnapSession).not.toHaveBeenCalled();
  });

  it('triggers zekko_switchRpc then connects extension when target is extension', async () => {
    const calls: string[] = [];
    const mockExt: ZekkoInjectedProvider = {
      isZekko: true,
      version: '1.0.0',
      request: vi.fn(async ({ method }) => {
        calls.push(method);
        return true;
      }) as ZekkoInjectedProvider['request'],
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    installMockWindow({ zekko: mockExt });

    const connectExtension = vi.fn(async (): Promise<ZekkoAccount> => {
      calls.push('connectExtension');
      return {
        address: MOCK_ADDRESS,
        scheme: ZEKKO_DEFAULT_SCHEME,
        keyIdHex: MOCK_KEY_ID_HEX,
      };
    });
    const deps = makeDeps({ hasExtension: true, connectExtension });

    const result = await executeAddTestnetToWallet(
      'auto',
      { rpcUrl: 'https://rpc2.zekko.network/' },
      deps
    );

    expect(calls).toEqual(['zekko_switchRpc', 'connectExtension']);
    expect(result.target).toBe('extension');
    expect(result.added).toBe(true);
    expect(result.connected).toBe(true);
    expect(result.rpcUrl).toBe('https://rpc2.zekko.network');
    expect(deps.applyRpcUrl).toHaveBeenCalledWith('https://rpc2.zekko.network');
  });

  it('configures web-vault RPC and reports locked vs connected status cleanly', async () => {
    installMockWindow({});

    const lockedDeps = makeDeps({ hasWebVault: true });
    const lockedResult = await executeAddTestnetToWallet(
      'auto',
      { rpcUrl: 'http://127.0.0.1:26657' },
      lockedDeps
    );
    expect(lockedResult.target).toBe('web-vault');
    expect(lockedResult.added).toBe(true);
    expect(lockedResult.connected).toBe(false);
    expect(lockedResult.account).toBeNull();
    expect(lockedResult.message).toMatch(/Unlock/i);
    expect(lockedDeps.setRpcUrl).toHaveBeenCalledWith('http://127.0.0.1:26657');

    const activeAccount = toZekkoAccount(MOCK_SNAP_ACCOUNT);
    const unlockedDeps = makeDeps({
      mode: 'web-vault',
      account: activeAccount,
      hasWebVault: true,
    });
    const unlockedResult = await executeAddTestnetToWallet('web-vault', undefined, unlockedDeps);
    expect(unlockedResult.connected).toBe(true);
    expect(unlockedResult.account).toEqual(activeAccount);
  });
});

describe('MetaMask Snap error mapping', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('maps user rejection (code 4001) to a clear ZekkoSnapError', async () => {
    const provider = makeMockProvider(async () => {
      throw { code: 4001, message: 'User rejected the request.' };
    });
    installMockWindow({ ethereum: provider });

    await expect(requestZekkoSnap()).rejects.toMatchObject({
      name: 'ZekkoSnapError',
      code: 4001,
      message: 'MetaMask request rejected by user.',
    });
  });

  it('maps unsupported Snap method on regular MetaMask to Flask installation guidance', () => {
    const err = mapMetaMaskSnapError(
      { code: -32601, message: 'The method "wallet_requestSnaps" does not exist' },
      DEFAULT_ZEKKO_SNAP_ID
    );
    expect(err).toBeInstanceOf(ZekkoSnapError);
    expect(err.message).toBe(
      'MetaMask Flask is required for Developer Preview Snaps until snaps.metamask.io audit listing is complete.'
    );
  });

  it('maps unreachable local Snap server errors to actionable serve command', async () => {
    const provider = makeMockProvider(async () => {
      throw new Error('Failed to fetch');
    });
    installMockWindow({ ethereum: provider });

    await expect(requestZekkoSnap(DEFAULT_ZEKKO_SNAP_ID)).rejects.toThrow(
      "Local Snap server not running at http://localhost:8080. Run 'cd packages/zekko-snap && npm run serve' or switch Snap ID."
    );

    const npmErr = mapMetaMaskSnapError(new Error('Failed to fetch'), NPM_ZEKKO_SNAP_ID);
    expect(npmErr.message).toBe('Failed to fetch');
  });

  it('throws clear error when MetaMask is missing during invokeZekkoSnap', async () => {
    installMockWindow({});
    await expect(invokeZekkoSnap('zekko_getNetwork', {})).rejects.toThrow(/MetaMask/i);
  });
});
