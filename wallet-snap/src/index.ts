import type {
  OnRpcRequestHandler,
  OnHomePageHandler,
  JsonRpcRequest,
  Json,
} from '@metamask/snaps-sdk';
import {
  panel,
  text,
  heading,
  divider,
  row,
} from '@metamask/snaps-sdk';
import { SLIP10Node } from '@metamask/key-tree';
import { deriveAccount, signMessage } from './crypto';
import { getBalanceZek, getStats, getRecentBlocks, devnetTransfer } from './rpc';
import { hexToBytes, bytesToHex } from './utils';

const ZEK_PER_ZKO = 1_000_000_000_000_000_000n;

function zekToZkoString(zek: string | bigint, fixed?: number): string {
  let n: bigint;
  try {
    n = typeof zek === 'bigint' ? zek : BigInt(String(zek));
  } catch {
    return '0';
  }
  const whole = n / ZEK_PER_ZKO;
  let frac = (n % ZEK_PER_ZKO).toString().padStart(18, '0');
  if (typeof fixed === 'number') {
    frac = frac.slice(0, Math.max(0, Math.min(18, fixed)));
  } else {
    frac = frac.replace(/0+$/, '');
  }
  return frac ? `${whole.toString()}.${frac}` : whole.toString();
}

function zkoStringToZek(amount: string): bigint {
  const raw = String(amount).trim();
  if (!/^\d+(\.\d{1,18})?$/.test(raw)) {
    throw new Error('Invalid amount: expected a decimal number with up to 18 decimals');
  }
  const [whole, fractional = ''] = raw.split('.');
  const padded = (fractional + '000000000000000000').slice(0, 18);
  return BigInt(whole) * ZEK_PER_ZKO + BigInt(padded);
}

function truncateMiddle(value: string, head = 12, tail = 12): string {
  if (value.length <= head + tail + 3) {
    return value;
  }
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

// ------------------------------------------------------------------
// RPC Handlers
// ------------------------------------------------------------------

export const onRpcRequest: OnRpcRequestHandler = async ({
  origin: _origin,
  request,
}: {
  origin: string;
  request: JsonRpcRequest;
}): Promise<Json> => {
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
      const balanceZek = await getBalanceZek(account.address, { url: rpcUrl });
      return {
        address: account.address,
        balance_zek: balanceZek,
        balance: zekToZkoString(balanceZek),
      };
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

    case 'transferZko': {
      const to = (params.to as string)?.trim();
      const amount = (params.amount as string)?.trim();
      const fee = ((params.fee as string) ?? '0.001').trim();
      const rpcUrl = (params.rpcUrl as string) || undefined;
      if (!to || !/^zk1[023456789acdefghjklmnpqrstuvwxyz]{58}$/.test(to.toLowerCase())) {
        throw new Error('Invalid recipient address');
      }
      const amountZek = zkoStringToZek(amount);
      const feeZek = zkoStringToZek(fee);
      const account = await getAccount();
      const privkeyHex = bytesToHex(account.privateKey.slice(0, 32));
      const result = await devnetTransfer(
        {
          from: account.address,
          to,
          amount_zek: amountZek.toString(),
          fee_zek: feeZek.toString(),
          privkey_hex: privkeyHex,
        },
        { url: rpcUrl },
      );
      return {
        tx_id: result.tx_id,
        from: result.from,
        to: result.to,
        amount_zek: result.amount_zek,
        amount: zekToZkoString(result.amount_zek),
      };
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
    const balanceZek = await getBalanceZek(account.address);
    balance = zekToZkoString(balanceZek);
  } catch {
    // Node may not be reachable; show fallback.
  }

  const interfaceContent = panel([
    heading('Zekko Wallet'),
    text('Your Zekko devnet account'),
    divider(),
    row('Address', text(account.address)),
    row('Public Key', text(truncateMiddle(bytesToHex(account.publicKey)))),
    row('Balance', text(`${balance} ZKO`)),
    divider(),
    text('Canonical Zekko address starts with zk1.'),
    text('MetaMask main account may still appear EVM-like.'),
    text('Companion: http://localhost:9000'),
    text('Faucet: http://localhost:8081/faucet.html'),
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

  const slipNode = await SLIP10Node.fromJSON(node);
  return deriveAccount(slipNode);
}
