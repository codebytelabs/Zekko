// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Real MetaMask SES simulator integration suite for `@zekko/snap`.
 *
 * Serves the REAL built `dist/bundle.js` + `snap.manifest.json` on an ephemeral
 * loopback HTTP port, installs it via `@metamask/snaps-simulation` (`installSnap`),
 * and verifies real FIPS 204 ML-DSA-65 WASM execution inside the hardened SES sandbox.
 */

import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, normalize, resolve } from 'node:path';
import { installSnap } from '@metamask/snaps-simulation';
import { getSnapChecksum, SnapManifestStruct, VirtualFile } from '@metamask/snaps-utils';
import { assert } from '@metamask/superstruct';

type SimSnapId = Parameters<typeof installSnap>[0];

type RpcEnvelope<T> = {
  response: { result: T } | { error: { code?: number; message: string } };
};

function unwrapResult<T>(outcome: unknown): T {
  const res = (outcome as RpcEnvelope<T>).response;
  if (!('result' in res)) {
    throw new Error(`Expected RPC result, got error: ${res.error.message}`);
  }
  return res.result;
}

function unwrapErrorMessage(outcome: unknown): string {
  const res = (outcome as RpcEnvelope<unknown>).response;
  if (!('error' in res)) {
    throw new Error(`Expected RPC error, got result: ${JSON.stringify(res.result)}`);
  }
  expect('result' in res).toBe(false);
  return res.error.message;
}
import { initPqSdk, verifyEnvelope as sdkVerifyEnvelope } from '@zekko/pq-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keyIdHexToZkAddress, zkAddressToKeyIdHex } from '../src/address';
import type {
  AddNetworkResponse,
  HybridEnvelope,
  SignEnvelopeResponse,
  VerifyEnvelopeResponse,
  ZekkoAccountResponse,
  ZekkoNetworkConfig,
} from '../src/types';

const SNAP_ROOT = resolve(__dirname, '..');
const MANIFEST_PATH = resolve(SNAP_ROOT, 'snap.manifest.json');
const BUNDLE_PATH = resolve(SNAP_ROOT, 'dist/bundle.js');

const MIME_TYPES: Record<string, string> = {
  '.json': 'application/json',
  '.js': 'application/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function startSnapServer(): Promise<{ server: Server; snapId: SimSnapId }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer((req, res) => {
      const rawPath = (req.url ?? '/').split('?')[0] ?? '/';
      const safeRel = normalize(rawPath).replace(/^(\.\.(\/|\\|$))+/, '');
      const fullPath = resolve(SNAP_ROOT, `.${safeRel}`);
      if (!fullPath.startsWith(SNAP_ROOT)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      try {
        const data = readFileSync(fullPath);
        const contentType = MIME_TYPES[extname(fullPath)] ?? 'application/octet-stream';
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
        });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end('Not found');
      }
    });

    server.on('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        rejectPromise(new Error('Failed to bind ephemeral snap server port'));
        return;
      }
      resolvePromise({
        server,
        snapId: `local:http://127.0.0.1:${addr.port}` as SimSnapId,
      });
    });
  });
}

function stopSnapServer(server: Server): Promise<void> {
  return new Promise((resolvePromise) => {
    server.close(() => resolvePromise());
  });
}

/** Recursively extract all visible text strings and labels from a Snaps JSX UI tree. */
function collectUiText(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectUiText(item, out);
    }
    return out;
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (obj.props && typeof obj.props === 'object') {
      const props = obj.props as Record<string, unknown>;
      if (typeof props.label === 'string') {
        out.push(props.label);
      }
      if (typeof props.value === 'string') {
        out.push(props.value);
      }
      if (props.children !== undefined) {
        collectUiText(props.children, out);
      }
    }
  }
  return out;
}

describe('@zekko/snap real MetaMask SES simulator suite', () => {
  let server: Server;
  let snapId: SimSnapId;

  beforeAll(async () => {
    await initPqSdk();
    const started = await startSnapServer();
    server = started.server;
    snapId = started.snapId;
  });

  afterAll(async () => {
    if (server) {
      await stopSnapServer(server);
    }
  });

  it('derives deterministic zk1... accounts inside SES without leaking secret keys', async () => {
    const snap = await installSnap(snapId);
    try {
      const first = await snap.request({
        origin: 'https://testnet.zekko.network',
        method: 'zekko_getAccount',
      });
      const second = await snap.request({
        origin: 'https://testnet.zekko.network',
        method: 'zekko_getAccount',
        params: { scheme: 'hybrid-ed25519-mldsa65' },
      });

      const acct1 = unwrapResult<ZekkoAccountResponse>(first);
      const acct2 = unwrapResult<ZekkoAccountResponse>(second);

      // Valid BIP-350 Bech32m zk1... address round-trips back to exact keyIdHex
      expect(acct1.address.startsWith('zk1')).toBe(true);
      expect(zkAddressToKeyIdHex(acct1.address)).toBe(acct1.keyIdHex);
      expect(keyIdHexToZkAddress(acct1.keyIdHex)).toBe(acct1.address);

      // Deterministic across repeated invocations
      expect(acct1).toEqual(acct2);
      expect(acct1.scheme).toBe('hybrid-ed25519-mldsa65');
      expect(acct1.classicalPkHex.length).toBe(64); // 32-byte Ed25519 PK
      expect(acct1.pqPkHex.length).toBe(1952 * 2); // 1,952-byte ML-DSA-65 PK
      expect(acct1.ethAddress).toBeUndefined();
      expect(acct1.network.chainId).toBe('zekko-testnet-2');

      // Zero secret material leaked
      const rawAcct = acct1 as unknown as Record<string, unknown>;
      expect(rawAcct.seedHex).toBeUndefined();
      expect(rawAcct.classicalSkHex).toBeUndefined();
      expect(rawAcct.pqSkHex).toBeUndefined();

      // secp256k1 hybrid scheme returns Ethereum 0x... address
      const evmRes = await snap.request({
        origin: 'https://testnet.zekko.network',
        method: 'zekko_getAccount',
        params: { scheme: 'hybrid-secp256k1-mldsa65' },
      });
      const evmAcct = unwrapResult<ZekkoAccountResponse>(evmRes);
      expect(evmAcct.scheme).toBe('hybrid-secp256k1-mldsa65');
      expect(evmAcct.address.startsWith('zk1')).toBe(true);
      expect(evmAcct.classicalPkHex.length).toBe(33 * 2); // compressed secp256k1 PK
      expect(evmAcct.ethAddress).toMatch(/^0x[0-9a-f]{40}$/);
      expect((evmAcct as unknown as Record<string, unknown>).seedHex).toBeUndefined();
      expect((evmAcct as unknown as Record<string, unknown>).classicalSkHex).toBeUndefined();
      expect((evmAcct as unknown as Record<string, unknown>).pqSkHex).toBeUndefined();
    } finally {
      await snap.close();
    }
  });

  it('validates, confirms, persists, and rejects zekko_addNetwork requests properly', async () => {
    const snap = await installSnap(snapId);
    try {
      // Default network is zekko-testnet-2
      const initial = await snap.request({
        origin: 'https://testnet.zekko.network',
        method: 'zekko_getNetwork',
      });
      expect(unwrapResult<ZekkoNetworkConfig>(initial).chainId).toBe('zekko-testnet-2');

      // Invalid RPC URL (javascript:alert(1)) must fail immediately WITHOUT showing dialog
      const invalidRes = await snap.request({
        origin: 'https://evil.example',
        method: 'zekko_addNetwork',
        params: {
          chainId: 'zekko-evil-1',
          chainName: 'Evil Network',
          rpcUrl: 'javascript:alert(1)',
        },
      });
      expect(unwrapErrorMessage(invalidRes)).toMatch(/rpcUrl/i);

      // Approve valid custom network
      const customNet: ZekkoNetworkConfig = {
        chainId: 'zekko-devnet-9',
        chainName: 'Zekko Local Devnet',
        rpcUrl: 'http://127.0.0.1:8545',
        explorerUrl: 'http://localhost:3000',
      };
      const addReq = snap.request({
        origin: 'https://devnet.zekko.network',
        method: 'zekko_addNetwork',
        params: customNet as unknown as Record<string, string>,
      });

      const ui = await addReq.getInterface();
      expect(ui.type).toBe('confirmation');
      const dialogText = collectUiText(ui.content).join(' ');
      expect(dialogText).toContain('devnet.zekko.network');
      expect(dialogText).toContain('zekko-devnet-9');
      expect(dialogText).toContain('http://127.0.0.1:8545');
      expect(dialogText).toContain('Zekko Local Devnet');
      await (ui as { ok(): Promise<void> }).ok();

      const addRes = await addReq;
      const added = unwrapResult<AddNetworkResponse>(addRes);
      expect(added.added).toBe(true);
      expect(added.network).toEqual(customNet);

      // Persisted across zekko_getNetwork
      const afterApprove = await snap.request({
        origin: 'https://devnet.zekko.network',
        method: 'zekko_getNetwork',
      });
      expect(unwrapResult<ZekkoNetworkConfig>(afterApprove)).toEqual(customNet);

      // Rejecting another network leaves previous network unchanged
      const rejectReq = snap.request({
        origin: 'https://other.example',
        method: 'zekko_addNetwork',
        params: {
          chainId: 'zekko-rejected-1',
          chainName: 'Should Not Persist',
          rpcUrl: 'https://rejected.zekko.network',
        },
      });
      const rejectUi = await rejectReq.getInterface();
      await (rejectUi as { cancel(): Promise<void> }).cancel();

      const rejectRes = await rejectReq;
      expect(unwrapErrorMessage(rejectRes)).toContain('User rejected adding Zekko network');

      const afterReject = await snap.request({
        origin: 'https://devnet.zekko.network',
        method: 'zekko_getNetwork',
      });
      expect(unwrapResult<ZekkoNetworkConfig>(afterReject)).toEqual(customNet);
    } finally {
      await snap.close();
    }
  });

  it('signs a real FIPS 204 ML-DSA-65 HybridEnvelope verified by both Snap WASM and @zekko/pq-sdk, and rejects tampered envelopes', async () => {
    const snap = await installSnap(snapId);
    try {
      const transferPayload = JSON.stringify({
        chain_id: 'zekko-testnet-2',
        from: 'zk1sender',
        to: 'zk1recipient0000000000000000000000000000000000000000000000000000',
        asset: 'ZKO',
        amount: '2500000000000000000',
        fee_zek: '1000000000000000',
        nonce: 7,
      });

      const signReq = snap.request({
        origin: 'https://wallet.zekko.network',
        method: 'zekko_signEnvelope',
        params: {
          domain: 'zekko-testnet-2:tx:v1',
          payload: transferPayload,
          scheme: 'hybrid-ed25519-mldsa65',
        },
      });

      const ui = await signReq.getInterface();
      expect(ui.type).toBe('confirmation');
      const dialogText = collectUiText(ui.content).join(' ');
      expect(dialogText).toContain('wallet.zekko.network');
      expect(dialogText).toContain('Transfer');
      expect(dialogText).toContain('zekko-testnet-2');
      expect(dialogText).toContain('zk1recipient');
      expect(dialogText).toContain('2.5 ZKO');
      expect(dialogText).toContain('0.001 ZKO');
      expect(dialogText).toContain('7');
      expect(dialogText).toContain('Ed25519 + ML-DSA-65');

      await (ui as { ok(): Promise<void> }).ok();

      const signRes = await signReq;
      const signed = unwrapResult<SignEnvelopeResponse>(signRes);

      expect(signed.scheme).toBe('hybrid-ed25519-mldsa65');
      expect(signed.address.startsWith('zk1')).toBe(true);

      const env: HybridEnvelope = signed.envelope;
      expect(env.version).toBe(1);
      expect(env.domain).toBe('zekko-testnet-2:tx:v1');
      expect(env.classical_sig.length).toBe(64); // Ed25519 signature
      expect(env.pq_sig.length).toBe(3309); // FIPS 204 ML-DSA-65 signature
      expect(env.classical_pk.length).toBe(32);
      expect(env.pq_pk.length).toBe(1952);

      // Verify inside Snap WASM
      const verifyOkRes = await snap.request({
        origin: 'https://wallet.zekko.network',
        method: 'zekko_verifyEnvelope',
        params: { envelope: env } as unknown as Record<string, never>,
      });
      expect(unwrapResult<VerifyEnvelopeResponse>(verifyOkRes)).toEqual({ valid: true });

      // Independently verify via @zekko/pq-sdk (separate WASM instance!)
      expect(sdkVerifyEnvelope(env)).toBe(true);

      // Tamper 1 byte in PQ signature -> must fail verification
      const tamperedSig: HybridEnvelope = {
        ...env,
        pq_sig: env.pq_sig.map((b, idx) => (idx === 0 ? b ^ 0x01 : b)),
      };
      const verifyTamperedSig = await snap.request({
        origin: 'https://wallet.zekko.network',
        method: 'zekko_verifyEnvelope',
        params: { envelope: tamperedSig } as unknown as Record<string, never>,
      });
      expect(unwrapResult<VerifyEnvelopeResponse>(verifyTamperedSig)).toEqual({ valid: false });
      expect(sdkVerifyEnvelope(tamperedSig)).toBe(false);

      // Tamper 1 byte in payload -> must fail verification
      const tamperedPayload: HybridEnvelope = {
        ...env,
        payload: env.payload.map((b, idx) => (idx === 0 ? b ^ 0x01 : b)),
      };
      const verifyTamperedPayload = await snap.request({
        origin: 'https://wallet.zekko.network',
        method: 'zekko_verifyEnvelope',
        params: { envelope: tamperedPayload } as unknown as Record<string, never>,
      });
      expect(unwrapResult<VerifyEnvelopeResponse>(verifyTamperedPayload)).toEqual({
        valid: false,
      });
      expect(sdkVerifyEnvelope(tamperedPayload)).toBe(false);
    } finally {
      await snap.close();
    }
  });

  it('rejects zekko_signEnvelope cleanly when the user cancels the dialog', async () => {
    const snap = await installSnap(snapId);
    try {
      const signReq = snap.request({
        origin: 'https://dapp.example',
        method: 'zekko_signEnvelope',
        params: {
          domain: 'zekko-testnet-2:swap:v1',
          payload: JSON.stringify({
            chain_id: 'zekko-testnet-2',
            pool_id: 'ZKO-USDC',
            token_in: 'USDC',
            amount_in: '1000000',
            min_amount_out: '500000000000000000',
            fee_zek: '1000000000000000',
            nonce: 1,
          }),
        },
      });

      const ui = await signReq.getInterface();
      const text = collectUiText(ui.content).join(' ');
      expect(text).toContain('Swap');
      expect(text).toContain('ZKO-USDC');
      expect(text).toContain('1 USDC');
      await (ui as { cancel(): Promise<void> }).cancel();

      const res = await signReq;
      expect(unwrapErrorMessage(res)).toContain('User rejected signature request');
    } finally {
      await snap.close();
    }
  });

  it('returns a JSON-RPC error for unknown methods', async () => {
    const snap = await installSnap(snapId);
    try {
      const res = await snap.request({
        origin: 'https://dapp.example',
        method: 'zekko_nonExistentMethod',
      });
      expect(unwrapErrorMessage(res)).toContain('Unsupported RPC method');
    } finally {
      await snap.close();
    }
  });

  it('passes snap.manifest.json least-authority permission and shasum audit', async () => {
    const manifestRaw = readFileSync(MANIFEST_PATH, 'utf8');
    const manifestJson = JSON.parse(manifestRaw) as Record<string, unknown>;
    assert(manifestJson, SnapManifestStruct);

    const permissions = manifestJson.initialPermissions as Record<string, unknown>;
    // ZERO network access — Snap stays air-gapped!
    expect(permissions['endowment:network-access']).toBeUndefined();
    expect(Object.keys(permissions).sort()).toEqual([
      'endowment:rpc',
      'endowment:webassembly',
      'snap_dialog',
      'snap_getEntropy',
      'snap_manageState',
    ]);
    expect(permissions['endowment:rpc']).toEqual({ dapps: true, snaps: false });

    const bundleContent = readFileSync(BUNDLE_PATH, 'utf8');
    const computedShasum = await getSnapChecksum({
      manifest: new VirtualFile({
        path: MANIFEST_PATH,
        value: manifestRaw,
        result: manifestJson,
      }),
      sourceCode: new VirtualFile({
        path: BUNDLE_PATH,
        value: bundleContent,
        result: bundleContent,
      }),
      auxiliaryFiles: [],
      localizationFiles: [],
    });

    expect((manifestJson.source as { shasum: string }).shasum).toBe(computedShasum);
  });
});
