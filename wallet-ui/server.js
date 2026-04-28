const express = require('express');
const cors = require('cors');
const axios = require('axios');
const path = require('path');

const app = express();
const ZEKKO_RPC = process.env.ZEKKO_RPC || 'http://localhost:26657';
const ZEK_PER_ZKO = 1000000000000000000n;
const DEFAULT_FAUCET_ZKO = '1000';

// CORS: only allow same-origin requests (the static files we serve).
// Devnet only — for production, configure explicit origins.
app.use(cors({ origin: false }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// No server-side wallet storage. Private keys are stored encrypted
// in the browser (localStorage) and never sent to this server.
// The frontend calls the Zekko node RPC directly.

function log_info(message, extra = {}) {
    console.info(JSON.stringify({ level: 'info', message, ...extra }));
}

function zkoToZek(value) {
    const raw = String(value ?? '').trim();
    if (!/^\d+(\.\d{1,18})?$/.test(raw)) {
        throw new Error('Amount must be a positive number with up to 18 decimals');
    }

    const [whole, fractional = ''] = raw.split('.');
    const paddedFraction = (fractional + '000000000000000000').slice(0, 18);
    return (BigInt(whole) * ZEK_PER_ZKO + BigInt(paddedFraction)).toString();
}

function zekToZkoString(value) {
    const amount = BigInt(String(value ?? '0'));
    const whole = amount / ZEK_PER_ZKO;
    const fractional = (amount % ZEK_PER_ZKO).toString().padStart(18, '0').replace(/0+$/, '');
    return fractional ? `${whole}.${fractional}` : whole.toString();
}

// RPC helper
async function rpcCall(method, params = {}) {
    const res = await axios.post(ZEKKO_RPC, {
        jsonrpc: '2.0',
        id: 1,
        method,
        params
    }, { timeout: 5000 });

    if (res.data.error) {
        throw new Error(res.data.error.message || `RPC call failed: ${method}`);
    }

    return res.data.result;
}

// Health check
app.get('/api/health', async (req, res) => {
    try {
        const info = await rpcCall('info');
        res.json({
            wallet_ui: 'healthy',
            node_connected: true,
            rpc_url: ZEKKO_RPC,
            node_info: info
        });
    } catch (error) {
        res.json({
            wallet_ui: 'healthy',
            node_connected: false,
            rpc_url: ZEKKO_RPC,
            node_info: null,
            error: error.message
        });
    }
});

// ---------------------------------------------------------------------------
// RPC proxy — frontend calls node via this endpoint so it doesn't need
// to know the node's URL or deal with cross-origin directly.
// ---------------------------------------------------------------------------
app.post('/api/proxy', async (req, res) => {
    const { method, params } = req.body;
    if (!method) return res.status(400).json({ error: 'method required' });
    try {
        const result = await rpcCall(method, params || {});
        res.json({ result });
    } catch (error) {
        res.status(502).json({ error: error.message });
    }
});

// ---------------------------------------------------------------------------
// Public Faucet
// ---------------------------------------------------------------------------
// Rate limiting is handled by the node's FaucetLimiter inside devnet_faucet.
// The UI only validates the address format.
// ---------------------------------------------------------------------------

function isValidAddress(addr) {
    const raw = String(addr).trim().toLowerCase();
    return /^zk1[023456789acdefghjklmnpqrstuvwxyz]{58}$/.test(raw);
}

app.post('/api/faucet', async (req, res) => {
    const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
    const { address, amount } = req.body;

    if (!address || !isValidAddress(address)) {
        return res.status(400).json({
            error: 'Invalid address. Expected Zekko bech32m address with prefix zk1.',
        });
    }

    const amountStr = String(amount ?? DEFAULT_FAUCET_ZKO).trim();
    try {
        const result = await rpcCall('devnet_faucet', {
            to: address,
            amount_zek: zkoToZek(amountStr)
        });
        log_info('faucet drip', { to: address, amount: amountStr, ip: clientIp });
        res.json({ txid: result.tx_id, amount: parseFloat(amountStr), status: 'submitted' });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

// Chain info
app.get('/api/chain-info', async (req, res) => {
    const info = await rpcCall('info');
    const tip = await rpcCall('tip');
    
    res.json({
        info,
        tip,
        timestamp: new Date().toISOString()
    });
});

// Get mempool status
app.get('/api/mempool', async (req, res) => {
    try {
        const result = await rpcCall('mempool_pending');
        res.json({ pending: result?.count ?? 0, items: result?.items ?? [] });
    } catch (error) {
        res.json({ pending: 0, items: [], error: error.message });
    }
});

const PORT = process.env.PORT || 8081;
app.listen(PORT, () => {
    log_info('wallet-ui listening', { port: PORT, rpc: ZEKKO_RPC });
});
