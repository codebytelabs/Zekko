// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Zekko Post-Quantum MetaMask Snap (`@zekko/snap`) entry point.
 *
 * Air-gapped (zero `endowment:network-access`) NIST FIPS 204 ML-DSA hybrid signer
 * backed by MetaMask's `snap_getEntropy` and real `zekko-wasm` running inside SES.
 */

import type { Json, OnRpcRequestHandler } from '@metamask/snaps-sdk';
import { keyIdHexToZkAddress } from './address';
import {
  DEFAULT_NETWORK_CONFIG,
  ENTROPY_SALT_PREFIX,
  type AddNetworkResponse,
  type SnapState,
  type TestnetHybridScheme,
  type VerifyEnvelopeResponse,
  type ZekkoAccountResponse,
  type ZekkoNetworkConfig,
} from './types';
import { buildAddNetworkDialog, buildSignEnvelopeDialog } from './ui';
import {
  summarizePayload,
  validateAddNetworkParams,
  validateGetAccountParams,
  validateSignEnvelopeParams,
  validateVerifyEnvelopeParams,
} from './validation';
import { deriveKeypairFromSeed, signEnvelope, verifyEnvelope } from './wasm';

async function readActiveNetwork(): Promise<ZekkoNetworkConfig> {
  const state = (await snap.request({
    method: 'snap_manageState',
    params: { operation: 'get', encrypted: false },
  })) as SnapState | null;

  if (
    state &&
    typeof state === 'object' &&
    state.network &&
    typeof state.network.chainId === 'string' &&
    typeof state.network.chainName === 'string' &&
    typeof state.network.rpcUrl === 'string'
  ) {
    return state.network;
  }

  return { ...DEFAULT_NETWORK_CONFIG };
}

async function persistActiveNetwork(network: ZekkoNetworkConfig): Promise<void> {
  const nextState: SnapState = { network };
  await snap.request({
    method: 'snap_manageState',
    params: {
      operation: 'update',
      newState: nextState as unknown as Record<string, never>,
      encrypted: false,
    },
  });
}

async function deriveEntropySeed(scheme: TestnetHybridScheme): Promise<string> {
  const entropy = await snap.request({
    method: 'snap_getEntropy',
    params: {
      version: 1,
      salt: `${ENTROPY_SALT_PREFIX}${scheme}`,
    },
  });
  if (typeof entropy !== 'string') {
    throw new Error('MetaMask snap_getEntropy returned an unexpected non-string value');
  }
  return entropy;
}

function buildPublicAccountResponse(
  scheme: TestnetHybridScheme,
  keyIdHex: string,
  classicalPkHex: string,
  pqPkHex: string,
  network: ZekkoNetworkConfig,
  ethAddress?: string,
): ZekkoAccountResponse {
  const account: ZekkoAccountResponse = {
    address: keyIdHexToZkAddress(keyIdHex),
    scheme,
    keyIdHex,
    classicalPkHex,
    pqPkHex,
    network,
  };
  if (ethAddress !== undefined) {
    account.ethAddress = ethAddress;
  }
  return account;
}

/** Handle incoming dApp JSON-RPC requests routed through `endowment:rpc`. */
export const onRpcRequest: OnRpcRequestHandler = async ({ origin, request }) => {
  switch (request.method) {
    case 'zekko_getAccount': {
      const { scheme } = validateGetAccountParams(request.params);
      const seedHex = await deriveEntropySeed(scheme);
      const kp = await deriveKeypairFromSeed(scheme, seedHex);
      const network = await readActiveNetwork();

      // Explicitly project only public fields; never expose seedHex, classicalSkHex, or pqSkHex.
      const response = buildPublicAccountResponse(
        kp.scheme,
        kp.keyIdHex,
        kp.classicalPkHex,
        kp.pqPkHex,
        network,
        kp.ethAddress,
      );
      kp.classicalSkHex = '';
      kp.pqSkHex = '';
      return response as unknown as Json;
    }

    case 'zekko_getNetwork': {
      const network = await readActiveNetwork();
      return network as unknown as Json;
    }

    case 'zekko_addNetwork': {
      // Strictly validate URL and chainId BEFORE showing the confirmation dialog.
      const network = validateAddNetworkParams(request.params);

      const approved = await snap.request({
        method: 'snap_dialog',
        params: {
          type: 'confirmation',
          content: buildAddNetworkDialog(origin, network),
        },
      });

      if (approved !== true) {
        throw new Error('User rejected adding Zekko network');
      }

      await persistActiveNetwork(network);
      const result: AddNetworkResponse = { added: true, network };
      return result as unknown as Json;
    }

    case 'zekko_signEnvelope': {
      const { domain, payload, payloadBytes, scheme } = validateSignEnvelopeParams(request.params);

      // Derive only the public key / address first? Actually we need keypair to show signer address
      // inside the dialog, then immediately clear secret material before awaiting user input.
      const previewSeedHex = await deriveEntropySeed(scheme);
      const previewKp = await deriveKeypairFromSeed(scheme, previewSeedHex);
      const signerAddress = keyIdHexToZkAddress(previewKp.keyIdHex);
      previewKp.classicalSkHex = '';
      previewKp.pqSkHex = '';

      const summary = summarizePayload(domain, payload);
      const approved = await snap.request({
        method: 'snap_dialog',
        params: {
          type: 'confirmation',
          content: buildSignEnvelopeDialog(origin, domain, scheme, signerAddress, summary),
        },
      });

      if (approved !== true) {
        throw new Error('User rejected signature request');
      }

      const signSeedHex = await deriveEntropySeed(scheme);
      const kp = await deriveKeypairFromSeed(scheme, signSeedHex);
      try {
        const envelope = await signEnvelope(kp, domain, payloadBytes);
        const selfCheckValid = await verifyEnvelope(envelope);
        if (!selfCheckValid) {
          throw new Error('Internal self-verification of signed HybridEnvelope failed');
        }
        return {
          envelope,
          address: keyIdHexToZkAddress(kp.keyIdHex),
          scheme: kp.scheme,
        } as unknown as Json;
      } finally {
        kp.classicalSkHex = '';
        kp.pqSkHex = '';
      }
    }

    case 'zekko_verifyEnvelope': {
      const envelope = validateVerifyEnvelopeParams(request.params);
      const valid = await verifyEnvelope(envelope);
      const result: VerifyEnvelopeResponse = { valid };
      return result as unknown as Json;
    }

    default:
      throw new Error(`Unsupported RPC method: ${request.method}`);
  }
};
