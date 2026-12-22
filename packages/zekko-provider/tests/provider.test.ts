// SPDX-License-Identifier: MIT OR Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import { initPqSdk, verifyEnvelope } from '@zekko/pq-sdk';
import {
  buildVaultAad,
  createMemoryStorage,
  decodeBech32m,
  encodeBech32m,
  formatAssetAmount,
  isValidZkAddress,
  keyIdHexToZkAddress,
  normalizeAssetSymbol,
  normalizeBalances,
  normalizeFaucetAmounts,
  normalizePoolId,
  normalizePoolState,
  normalizeTxRecord,
  parseAssetAmount,
  shortenZkAddress,
  VaultDecryptError,
  WEB_VAULT_PBKDF2_ITERATIONS,
  WEB_VAULT_STORAGE_KEY,
  ZEKKO_CHAIN_ID,
  ZEKKO_MIN_TX_FEE_ZEK,
  ZEKKO_SWAP_DOMAIN,
  ZEKKO_TX_DOMAIN,
  ZekkoRpcClient,
  ZekkoRpcError,
  ZekkoWebVault,
  zkAddressToKeyIdHex,
  type StoredWebVault,
  type SwapIntent,
  type TransferIntent,
  type WebSocketLike,
  type WsEvent,
} from '../src/index.js';

describe('Bech32m zk1... address derivation & validation', () => {
  it('enforces BIP-350 Bech32m checksum and rejects BIP-173 Bech32 v1 & mixed case', () => {
    const zeroBytes = new Uint8Array(32);
    const validZk = encodeBech32m('zk', zeroBytes);
    expect(validZk).toMatch(/^zk1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$/);
    const decoded = decodeBech32m(validZk);
    expect(decoded.hrp).toBe('zk');
    expect(decoded.bytes).toEqual(zeroBytes);

    // Uppercase uniform is valid per BIP-350, mixed case is forbidden
    expect(decodeBech32m(validZk.toUpperCase()).bytes).toEqual(zeroBytes);
    const mixed = validZk.slice(0, 1).toUpperCase() + validZk.slice(1);
    expect(() => decodeBech32m(mixed)).toThrow(/Mixed case/);

    // Classic BIP-173 Bech32 v1 address for 32 zero bytes under HRP "zk" must be rejected
    // (BIP-173 checksum for zk + 52 zero words is "4735cs")
    const classicBech32 = `zk1${'q'.repeat(52)}4735cs`;
    expect(() => decodeBech32m(classicBech32)).toThrow(/checksum/);
    expect(isValidZkAddress(classicBech32)).toBe(false);
  });

  it('roundtrips keyIdHex <-> zk1... address deterministically', () => {
    const zeroHex = '00'.repeat(32);
    const zeroAddr = keyIdHexToZkAddress(zeroHex);
    expect(zeroAddr).toHaveLength(61);
    expect(zeroAddr.startsWith('zk1')).toBe(true);
    expect(isValidZkAddress(zeroAddr)).toBe(true);
    expect(zkAddressToKeyIdHex(zeroAddr)).toBe(zeroHex);

    const sampleHex = '0123456789abcdef'.repeat(4);
    const sampleAddr = keyIdHexToZkAddress(`0x${sampleHex}`);
    expect(isValidZkAddress(sampleAddr)).toBe(true);
    expect(zkAddressToKeyIdHex(sampleAddr)).toBe(sampleHex);
  });

  it('rejects EVM addresses, raw hex, wrong HRP, typos, and classic bech32', () => {
    expect(isValidZkAddress('0xfab1a9814d7f51312078b669f2f9e35179196772')).toBe(false);
    expect(isValidZkAddress('00'.repeat(32))).toBe(false);

    const btcAddr = encodeBech32m('btc', new Uint8Array(32));
    expect(isValidZkAddress(btcAddr)).toBe(false);

    const valid = keyIdHexToZkAddress('ab'.repeat(32));
    const mid = Math.floor(valid.length / 2);
    const mutated =
      valid.slice(0, mid) +
      (valid[mid] === 'q' ? 'p' : 'q') +
      valid.slice(mid + 1);
    expect(isValidZkAddress(mutated)).toBe(false);

    expect(shortenZkAddress(valid)).toBe(`${valid.slice(0, 8)}...${valid.slice(-6)}`);
  });
});

describe('BigInt asset formatting and parsing', () => {
  it('formats and parses ZKO (18 decimals) without floating-point rounding', () => {
    expect(formatAssetAmount(1_000_000_000_000_000_000n, 'ZKO')).toBe('1');
    expect(formatAssetAmount(ZEKKO_MIN_TX_FEE_ZEK, 'ZKO')).toBe('0.001');
    expect(formatAssetAmount('123456789012345678901', 'ZKO')).toBe('123.456789012345678901');
    expect(formatAssetAmount(21_000_000_000_000n * 10n ** 18n, 'ZKO')).toBe('21000000000000');

    expect(parseAssetAmount('0.001', 'ZKO')).toBe(ZEKKO_MIN_TX_FEE_ZEK);
    expect(parseAssetAmount('123.456789012345678901', 'ZKO')).toBe(123456789012345678901n);
  });

  it('formats and parses USDC (6 decimals) and WBTC (8 decimals)', () => {
    expect(formatAssetAmount(500_000_000n, 'USDC')).toBe('500');
    expect(formatAssetAmount(1_234_567n, 'USDC')).toBe('1.234567');
    expect(parseAssetAmount('12.34', 'USDC')).toBe(12_340_000n);
    expect(() => parseAssetAmount('1.1234567', 'USDC')).toThrow();

    expect(formatAssetAmount(100_000_000n, 'WBTC')).toBe('1');
    expect(formatAssetAmount(1n, 'WBTC')).toBe('0.00000001');
    expect(parseAssetAmount('0.00000001', 'WBTC')).toBe(1n);
  });
});

describe('ZekkoWebVault encryption, AAD binding & WASM HybridEnvelope signing', () => {
  it('enforces 600,000 PBKDF2 iterations by default and creates/locks/unlocks vault', async () => {
    const storage = createMemoryStorage();
    const vault = new ZekkoWebVault({ storage });
    expect(vault.hasVault()).toBe(false);

    const account = await vault.createWallet('correct-horse-battery-staple');
    expect(vault.hasVault()).toBe(true);
    expect(vault.isUnlocked()).toBe(true);
    expect(isValidZkAddress(account.address)).toBe(true);
    expect(account.scheme).toBe('hybrid-ed25519-mldsa65');
    expect(keyIdHexToZkAddress(account.keyIdHex)).toBe(account.address);

    const persistedRaw = storage.getItem(WEB_VAULT_STORAGE_KEY);
    expect(persistedRaw).not.toBeNull();
    const persisted = JSON.parse(persistedRaw as string) as StoredWebVault;
    expect(persisted.encrypted.iterations).toBe(WEB_VAULT_PBKDF2_ITERATIONS);
    expect(new TextDecoder().decode(buildVaultAad(persisted.scheme, persisted.address))).toBe(
      `zekko-web-vault:v1:${persisted.scheme}:${persisted.address}`
    );

    vault.lock();
    expect(vault.isUnlocked()).toBe(false);
    expect(vault.getAccount()).toBeNull();
    expect(vault.getStoredAccount()?.address).toBe(account.address);

    await expect(vault.unlock('wrong-passphrase')).rejects.toBeInstanceOf(VaultDecryptError);

    const unlocked = await vault.unlock('correct-horse-battery-staple');
    expect(unlocked).toEqual(account);
    expect(vault.isUnlocked()).toBe(true);
  }, 30_000);

  it('rejects AAD metadata tampering and ciphertext tampering', async () => {
    const storage = createMemoryStorage();
    const vault = new ZekkoWebVault({ storage, iterations: 100_000 });
    const account = await vault.createWallet('vault-secret-15');
    vault.lock();

    const originalRaw = storage.getItem(WEB_VAULT_STORAGE_KEY) as string;
    const tamperedAad = JSON.parse(originalRaw) as StoredWebVault;
    tamperedAad.address = keyIdHexToZkAddress('ff'.repeat(32));
    storage.setItem(WEB_VAULT_STORAGE_KEY, JSON.stringify(tamperedAad));
    await expect(vault.unlock('vault-secret-15')).rejects.toBeInstanceOf(VaultDecryptError);

    const tamperedCipher = JSON.parse(originalRaw) as StoredWebVault;
    const firstByte = tamperedCipher.encrypted.ciphertext[0] ?? 0;
    tamperedCipher.encrypted.ciphertext[0] = firstByte ^ 0xff;
    storage.setItem(WEB_VAULT_STORAGE_KEY, JSON.stringify(tamperedCipher));
    await expect(vault.unlock('vault-secret-15')).rejects.toBeInstanceOf(VaultDecryptError);

    // Restore valid vault and verify backup roundtrip without exposing private keys
    storage.setItem(WEB_VAULT_STORAGE_KEY, originalRaw);
    const backupJson = vault.exportEncryptedBackup();
    expect(backupJson).not.toContain('classicalSkHex');
    expect(backupJson).not.toContain('pqSkHex');

    const freshVault = new ZekkoWebVault({
      storage: createMemoryStorage(),
      iterations: 100_000,
    });
    const imported = await freshVault.importEncryptedBackup(backupJson, 'vault-secret-15');
    expect(imported.address).toBe(account.address);
  }, 30_000);

  it('derives deterministic seed wallets and signs real verifiable TransferIntent & SwapIntent envelopes', async () => {
    await initPqSdk();
    const seedHex = '42'.repeat(32);
    const vaultA = new ZekkoWebVault({ storage: createMemoryStorage(), iterations: 100_000 });
    const vaultB = new ZekkoWebVault({ storage: createMemoryStorage(), iterations: 100_000 });

    const acctA = await vaultA.importSeedHex(seedHex, 'passphrase-seed-a', 'hybrid-secp256k1-mldsa65');
    const acctB = await vaultB.importSeedHex(seedHex, 'passphrase-seed-b', 'hybrid-secp256k1-mldsa65');
    expect(acctA.address).toBe(acctB.address);
    expect(acctA.ethAddress).toMatch(/^0x[0-9a-f]{40}$/);

    const recipient = keyIdHexToZkAddress('11'.repeat(32));
    const { intent: txIntent, envelope: txEnv } = await vaultA.signTransferIntent({
      to: recipient,
      asset: 'ZKO',
      amount: parseAssetAmount('5', 'ZKO'),
      nonce: 0,
    });

    expect(txEnv.domain).toBe(ZEKKO_TX_DOMAIN);
    expect(verifyEnvelope(txEnv)).toBe(true);
    const decodedTx = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(txEnv.payload))
    ) as TransferIntent;
    expect(decodedTx).toEqual(txIntent);
    expect(decodedTx.chain_id).toBe(ZEKKO_CHAIN_ID);
    expect(decodedTx.from).toBe(acctA.address);
    expect(decodedTx.to).toBe(recipient);

    const { intent: swapIntent, envelope: swapEnv } = await vaultA.signSwapIntent({
      poolId: 'ZKO-USDC',
      tokenIn: 'ZKO',
      amountIn: parseAssetAmount('10', 'ZKO'),
      minAmountOut: parseAssetAmount('1.95', 'USDC'),
      nonce: 1,
    });

    expect(swapEnv.domain).toBe(ZEKKO_SWAP_DOMAIN);
    expect(verifyEnvelope(swapEnv)).toBe(true);
    const decodedSwap = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(swapEnv.payload))
    ) as SwapIntent;
    expect(decodedSwap).toEqual(swapIntent);
    expect(decodedSwap.pool_id).toBe('ZKO-USDC');

    vaultA.lock();
    await expect(
      vaultA.signTransferIntent({ to: recipient, amount: '1000', nonce: 2 })
    ).rejects.toThrow(/locked/i);
  }, 30_000);
});

describe('ZekkoRpcClient REST, JSON-RPC & WebSocket client', () => {
  it('calls info, faucet (including 429 retryAfterSecs), transfer, quote, and swap endpoints', async () => {
    const calls: Array<{ url: string; method: string; body: string | undefined }> = [];

    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? init.body : undefined;
      calls.push({ url, method, body });

      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            chain_id: 'zekko-testnet-1',
            height: 42,
            uptime_secs: 120,
            version: '0.1.0',
          }),
          { status: 200 }
        );
      }

      if (url.endsWith('/v1/info')) {
        return new Response(
          JSON.stringify({
            chain_id: 'zekko-testnet-1',
            chain_name: 'Zekko PQ Public Testnet',
            height: 42,
            state_root: 'ab'.repeat(32),
            total_issued_zek: '1000',
            max_supply_zek: '21000000000000000000000000000000',
            total_txs: 10,
            pq_verified_txs: 10,
            avg_block_time_ms: 2000,
            mempool_depth: 1,
            faucet_treasury_zek: '9999900000000000000000000',
          }),
          { status: 200 }
        );
      }

      if (url.endsWith('/v1/faucet')) {
        const parsed = JSON.parse(body ?? '{}') as { address: string };
        if (parsed.address.endsWith('rate')) {
          return new Response(
            JSON.stringify({ error: 'faucet cooldown active', retry_after_secs: 580 }),
            { status: 429 }
          );
        }
        return new Response(
          JSON.stringify({
            tx_id: 'cc'.repeat(32),
            height_hint: 43,
            amounts: {
              ZKO: '100000000000000000000',
              USDC: '500000000',
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith('/v1/tx/submit') || url.endsWith('/v1/swap/submit')) {
        return new Response(
          JSON.stringify({ tx_id: 'dd'.repeat(32), status: 'pending' }),
          { status: 200 }
        );
      }

      if (url.includes('/v1/swap/quote')) {
        return new Response(
          JSON.stringify({
            pool_id: 'ZKO-USDC',
            token_in: 'ZKO',
            token_out: 'USDC',
            amount_in: '10000000000000000000',
            amount_out: '1993000',
            price_impact_bps: 20,
            fee_amount: '30000000000000000',
            min_amount_out_1pct: '1973070',
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    });

    const client = new ZekkoRpcClient('http://127.0.0.1:26657', { fetchImpl: mockFetch });

    const ping = await client.pingRpc();
    expect(ping.ok).toBe(true);
    expect(ping.chainId).toBe('zekko-testnet-1');
    expect(ping.height).toBe(42);

    const info = await client.getInfo();
    expect(info.chain_id).toBe('zekko-testnet-1');
    expect(info.height).toBe(42);

    const faucetOk = await client.requestFaucet('zk1validaddr');
    expect(faucetOk.tx_id).toBe('cc'.repeat(32));

    let caughtRateLimit: unknown = null;
    try {
      await client.requestFaucet('zk1rate');
    } catch (err) {
      caughtRateLimit = err;
    }
    expect(caughtRateLimit).toBeInstanceOf(ZekkoRpcError);
    expect((caughtRateLimit as ZekkoRpcError).status).toBe(429);
    expect((caughtRateLimit as ZekkoRpcError).retryAfterSecs).toBe(580);

    const quote = await client.quoteSwap('ZKO-USDC', 'ZKO', '10000000000000000000');
    expect(quote.amount_out).toBe('1993000');

    const dummyEnvelope = {
      version: 1,
      scheme: 'hybrid-ed25519-mldsa65',
      domain: ZEKKO_TX_DOMAIN,
      payload: [1, 2, 3],
      classical_pk: [1],
      pq_pk: [2],
      classical_sig: [3],
      pq_sig: [4],
    };

    const txRes = await client.submitTransfer(dummyEnvelope);
    expect(txRes.status).toBe('pending');
    expect(calls.some((c) => c.url.endsWith('/v1/tx/submit') && c.body?.includes('"envelope"'))).toBe(
      true
    );

    const swapRes = await client.submitSwap(dummyEnvelope);
    expect(swapRes.tx_id).toBe('dd'.repeat(32));
  });

  it('normalizes JSON and Prometheus /metrics plus T03 pool/quote/swap optional fields', async () => {
    let mode: 'json' | 'prom' = 'json';
    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/metrics')) {
        if (mode === 'json') {
          return new Response(
            JSON.stringify({
              height: 77,
              uptime_seconds: 912,
              mempool_depth: 2,
              total_txs: 15,
              pq_verified_txs: 15,
              avg_block_time_ms: 2000,
              total_issued_zek: '5000',
              max_supply_zek: '21000000000000000000000000000000',
              faucet_treasury_zko: '9999900',
            }),
            { status: 200 }
          );
        }
        return new Response(
          [
            '# TYPE zekko_chain_height gauge',
            'zekko_chain_height 88',
            'zekko_uptime_seconds 1024',
            'zekko_mempool_depth 3',
            'zekko_total_txs 20',
            'zekko_pq_verified_txs 20',
          ].join('\n'),
          { status: 200 }
        );
      }
      if (url.endsWith('/v1/pools')) {
        return new Response(
          JSON.stringify([
            {
              pool_id: 'ZKO-USDC',
              token_a: 'ZKO',
              token_b: 'USDC',
              reserve_a: '500000',
              reserve_b: '100000',
              fee_bps: 30,
              volume_a: '1000',
              swap_count: 1,
              spot_price_b_per_a: '0.20',
              spot_price_a_per_b: '5.00',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/v1/swap/quote')) {
        return new Response(
          JSON.stringify({
            pool_id: 'ZKO-USDC',
            token_in: 'ZKO',
            token_out: 'USDC',
            amount_in: '1000',
            amount_out: '199',
            price_impact_bps: 10,
            fee_amount: '3',
            min_amount_out_1pct: '197',
            fee_bps: 30,
            reserve_in: '500000',
            reserve_out: '100000',
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          tx_id: 'ee'.repeat(32),
          status: 'pending',
          quoted_amount_out: '199',
        }),
        { status: 200 }
      );
    });

    const client = new ZekkoRpcClient('http://127.0.0.1:26657', { fetchImpl: mockFetch });
    const jsonMetrics = await client.getMetrics();
    expect(jsonMetrics.height).toBe(77);
    expect(jsonMetrics.uptime_secs).toBe(912);
    expect(jsonMetrics.uptime_seconds).toBe(912);
    expect(jsonMetrics.faucet_treasury_zko).toBe('9999900');

    mode = 'prom';
    const promMetrics = await client.getMetrics();
    expect(promMetrics.height).toBe(88);
    expect(promMetrics.uptime_secs).toBe(1024);
    expect(promMetrics.uptime_seconds).toBe(1024);
    expect(promMetrics.mempool_depth).toBe(3);

    const pools = await client.getPools();
    expect(pools[0]?.spot_price_b_per_a).toBe('0.20');
    expect(pools[0]?.spot_price_a_per_b).toBe('5.00');

    const quote = await client.quoteSwap('ZKO-USDC', 'ZKO', '1000');
    expect(quote.fee_bps).toBe(30);
    expect(quote.reserve_in).toBe('500000');

    const swapRes = await client.submitSwap({
      version: 1,
      scheme: 'hybrid-ed25519-mldsa65',
      domain: ZEKKO_SWAP_DOMAIN,
      payload: [1],
      classical_pk: [1],
      pq_pk: [2],
      classical_sig: [3],
      pq_sig: [4],
    });
    expect(swapRes.quoted_amount_out).toBe('199');
  });

  it('subscribes to live WebSocket events and cleans up on unsubscribe', () => {
    let createdSocket: MockWs | null = null;

    class MockWs implements WebSocketLike {
      readyState = 1;
      onopen: ((ev: unknown) => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      onclose: ((ev: unknown) => void) | null = null;
      closed = false;

      constructor(public readonly url: string) {
        createdSocket = this;
      }

      close(): void {
        this.closed = true;
      }
    }

    const client = new ZekkoRpcClient('https://testnet-rpc.zekko.network', {
      fetchImpl: vi.fn() as unknown as typeof fetch,
      webSocketImpl: MockWs,
    });

    const events: WsEvent[] = [];
    const statuses: string[] = [];
    const unsubscribe = client.subscribeLiveEvents(
      (ev) => events.push(ev),
      (st) => statuses.push(st)
    );

    expect(createdSocket).not.toBeNull();
    expect(createdSocket!.url).toBe('wss://testnet-rpc.zekko.network/ws');
    createdSocket!.onopen?.({});
    createdSocket!.onmessage?.({
      data: JSON.stringify({
        type: 'block',
        data: {
          height: 5,
          hash: 'aa'.repeat(32),
          prev_hash: '00'.repeat(32),
          state_root: 'bb'.repeat(32),
          timestamp_unix: 1700000000,
          tx_count: 1,
          pq_tx_count: 1,
          block_reward_zek: '100',
        },
      }),
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('block');
    expect(statuses).toEqual(['connecting', 'connected']);

    unsubscribe();
    expect(createdSocket!.closed).toBe(true);
    expect(statuses[statuses.length - 1]).toBe('disconnected');
  });

  it('normalizes legacy t-prefixed asset symbols, pool IDs, balances, faucet amounts, metrics, and tx records', async () => {
    expect(normalizeAssetSymbol('tZKO')).toBe('ZKO');
    expect(normalizeAssetSymbol('tUSDC')).toBe('USDC');
    expect(normalizeAssetSymbol('tWBTC')).toBe('WBTC');
    expect(normalizeAssetSymbol('ZKO')).toBe('ZKO');

    expect(normalizePoolId('tZKO-tUSDC')).toBe('ZKO-USDC');
    expect(normalizePoolId('tZKO-tWBTC')).toBe('ZKO-WBTC');
    expect(normalizePoolId('ZKO-USDC')).toBe('ZKO-USDC');

    expect(
      normalizeBalances({ tZKO: '100', tUSDC: '200', tWBTC: '300' })
    ).toEqual({ ZKO: '100', USDC: '200', WBTC: '300' });

    expect(
      normalizeFaucetAmounts({ tZKO: '100', tUSDC: '500' })
    ).toEqual({ ZKO: '100', USDC: '500' });

    const normalizedPool = normalizePoolState({
      pool_id: 'tZKO-tWBTC',
      token_a: 'tZKO',
      token_b: 'tWBTC',
      reserve_a: '1',
      reserve_b: '2',
      fee_bps: 30,
      volume_a: '0',
      swap_count: 0,
    });
    expect(normalizedPool.pool_id).toBe('ZKO-WBTC');
    expect(normalizedPool.token_a).toBe('ZKO');
    expect(normalizedPool.token_b).toBe('WBTC');

    const legacyTx = {
      tx_id: 'ff'.repeat(32),
      tx_type: 'swap',
      status: 'confirmed',
      block_height: 9,
      timestamp_unix: 1_700_000_000,
      from: 'zk1a',
      to: 'zk1b',
      asset: 'tZKO',
      amount: '10',
      fee_zek: '1000',
      nonce: 1,
      scheme: 'hybrid-ed25519-mldsa65',
      pq_verified: true,
      classical_pk_bytes: 32,
      pq_pk_bytes: 1952,
      classical_sig_bytes: 64,
      pq_sig_bytes: 3309,
      envelope: {
        version: 1,
        scheme: 'hybrid-ed25519-mldsa65',
        domain: ZEKKO_SWAP_DOMAIN,
        payload: [1],
        classical_pk: [1],
        pq_pk: [2],
        classical_sig: [3],
        pq_sig: [4],
      },
      swap_details: {
        pool_id: 'tZKO-tUSDC',
        token_in: 'tZKO',
        amount_in: '10',
        token_out: 'tUSDC',
        amount_out: '2',
        fee_amount: '1',
      },
    };
    const normalizedTx = normalizeTxRecord(legacyTx);
    expect(normalizedTx.asset).toBe('ZKO');
    expect(normalizedTx.swap_details?.pool_id).toBe('ZKO-USDC');
    expect(normalizedTx.swap_details?.token_in).toBe('ZKO');
    expect(normalizedTx.swap_details?.token_out).toBe('USDC');

    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/v1/address/')) {
        return new Response(
          JSON.stringify({
            address: 'zk1addr',
            nonce: 1,
            balances: { tZKO: '111', tUSDC: '222', tWBTC: '333' },
            tx_count: 1,
            txs: [legacyTx],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/v1/faucet')) {
        return new Response(
          JSON.stringify({
            tx_id: 'aa'.repeat(32),
            amounts: { tZKO: '100', tUSDC: '500' },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/v1/pools')) {
        return new Response(JSON.stringify([normalizedPool]), { status: 200 });
      }
      if (url.includes('/v1/swap/quote')) {
        return new Response(
          JSON.stringify({
            pool_id: 'tZKO-tUSDC',
            token_in: 'tZKO',
            token_out: 'tUSDC',
            amount_in: '10',
            amount_out: '2',
            price_impact_bps: 10,
            fee_amount: '1',
            min_amount_out_1pct: '1',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/metrics')) {
        return new Response(
          JSON.stringify({
            height: 10,
            uptime_secs: 50,
            mempool_depth: 0,
            total_txs: 1,
            pq_verified_txs: 1,
            faucet_treasury_tzko: '999',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify(legacyTx), { status: 200 });
    });

    const client = new ZekkoRpcClient('http://127.0.0.1:26657', { fetchImpl: mockFetch });
    const addr = await client.getAddress('zk1addr');
    expect(addr.balances).toEqual({ ZKO: '111', USDC: '222', WBTC: '333' });
    expect(addr.txs[0]?.asset).toBe('ZKO');
    expect(addr.txs[0]?.swap_details?.pool_id).toBe('ZKO-USDC');

    const faucet = await client.requestFaucet('zk1addr');
    expect(faucet.amounts).toEqual({ ZKO: '100', USDC: '500' });

    const quote = await client.quoteSwap('tZKO-tUSDC', 'tZKO', '10');
    expect(quote.pool_id).toBe('ZKO-USDC');
    expect(quote.token_in).toBe('ZKO');
    expect(quote.token_out).toBe('USDC');

    const metrics = await client.getMetrics();
    expect(metrics.faucet_treasury_zko).toBe('999');
    expect('faucet_treasury_tzko' in metrics).toBe(false);

    const tx = await client.getTx(legacyTx.tx_id);
    expect(tx.asset).toBe('ZKO');
    expect(tx.swap_details?.pool_id).toBe('ZKO-USDC');
  });
});
