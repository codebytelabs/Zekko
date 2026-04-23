import type {
  OnRpcRequestHandler,
  OnHomePageHandler,
  JsonRpcRequest,
} from '@metamask/snaps-sdk';
import {
  panel,
  text,
  heading,
  divider,
  row,
  address as uiAddress,
} from '@metamask/snaps-sdk';
import { SLIP10Node } from '@metamask/key-tree';
import { deriveAccount, signMessage } from './crypto';
import { getBalance, getStats, getRecentBlocks } from './rpc';
import { hexToBytes, bytesToHex } from './utils';

// ------------------------------------------------------------------
// RPC Handlers
// ------------------------------------------------------------------

export const onRpcRequest: OnRpcRequestHandler = async ({
  origin: _origin,
  request,
}: {
  origin: string;
  request: JsonRpcRequest;
}) => {
  const method = request.method;
  const params = (request.params as Record<string, unknown> | undefined) ?? {};

  switch (method) {
    case 'getAddress': {
      const account = await getAccount();
      return { address: account.address };
    }

    case 'getBalance': {
      const account = await getAccount();
      const rpcUrl = (params.rpcUrl as string) || undefined;
      const balance = await getBalance(account.address, { url: rpcUrl });
      return { address: account.address, balance };
    }

    case 'getPublicKey': {
      const account = await getAccount();
      return { publicKey: bytesToHex(account.publicKey) };
    }

    case 'signMessage': {
      const messageHex = params.message as string;
      if (!messageHex || !/^[0-9a-fA-F]+$/.test(messageHex)) {
        throw new Error('Invalid message hex string');
      }
      const message = hexToBytes(messageHex);
      const account = await getAccount();
      const signature = signMessage(account.privateKey, message);
      return { signature: bytesToHex(signature) };
    }

    case 'signTransaction': {
      const txHashHex = params.tx_hash as string;
      if (!txHashHex || !/^[0-9a-fA-F]{64}$/.test(txHashHex)) {
        throw new Error('Invalid tx_hash: must be 64 hex chars');
      }
      const account = await getAccount();
      const signature = signMessage(account.privateKey, hexToBytes(txHashHex));
      return { signature: bytesToHex(signature) };
    }

    case 'getRecentBlocks': {
      const n = (params.n as number) || 10;
      const rpcUrl = (params.rpcUrl as string) || undefined;
      return getRecentBlocks(n, { url: rpcUrl });
    }

    case 'getStats': {
      const rpcUrl = (params.rpcUrl as string) || undefined;
      return getStats({ url: rpcUrl });
    }

    default:
      throw new Error(`Unknown method: ${method}`);
  }
};

// ------------------------------------------------------------------
// Home Page UI (shown when user opens the Snap panel in MetaMask)
// ------------------------------------------------------------------

export const onHomePage: OnHomePageHandler = async () => {
  const account = await getAccount();
  let balance = '?';
  try {
    balance = await getBalance(account.address);
  } catch {
    // Node may not be reachable; show cached or fallback
  }

  const interfaceContent = panel([
    heading('Zekko Wallet'),
    text('Your Zekko devnet account'),
    divider(),
    row('Address', uiAddress(account.address)),
    row('Balance', text(`${balance} ZKO`)),
    divider(),
    text('Use the companion dApp to send transactions or view activity.'),
    text('RPC: http://localhost:26657'),
  ]);

  return {
    content: interfaceContent,
  };
};

// ------------------------------------------------------------------
// Internal helpers
// ------------------------------------------------------------------

async function getAccount() {
  const node = await snap.request({
    method: 'snap_getBip32Entropy',
    params: {
      path: ['m', "44'", "1409'", "0'", "0'", "0'"],
      curve: 'ed25519',
    },
  });

  const slipNode = SLIP10Node.fromJSON(node);
  return deriveAccount(slipNode);
}
