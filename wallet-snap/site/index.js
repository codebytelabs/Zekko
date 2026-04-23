/**
 * Zekko Snap Companion dApp
 * Connects to the MetaMask Zekko Snap for address display, balance, and sending.
 */

const SNAP_ID = 'npm:zekko-snap';
const SNAP_ORIGIN = 'local:http://localhost:9000';

let installedSnapId = null; // set to the ID that successfully installed
let zekkoAddress = null;
let zekkoPubkey = null;

const NETWORK_PRESETS = {
  local: { rpc: 'http://localhost:26657', explorer: 'http://localhost:8080' },
  custom: { rpc: '', explorer: '' },
};

function loadNetwork() {
  const stored = JSON.parse(localStorage.getItem('zekko_network') || '{}');
  const preset = stored.preset || 'local';
  const customRpc = stored.customRpc || 'http://localhost:26657';
  const customExplorer = stored.customExplorer || 'http://localhost:8080';

  const sel = document.getElementById('network-select');
  const customField = document.getElementById('custom-rpc-field');
  if (sel) sel.value = preset;
  if (preset === 'custom') {
    const rpc = document.getElementById('rpc-url');
    const expl = document.getElementById('explorer-url');
    if (rpc) rpc.value = customRpc;
    if (expl) expl.value = customExplorer;
  } else {
    const p = NETWORK_PRESETS[preset];
    const rpc = document.getElementById('rpc-url');
    const expl = document.getElementById('explorer-url');
    if (rpc) rpc.value = p.rpc;
    if (expl) expl.value = p.explorer;
  }
  if (customField) customField.style.display = preset === 'custom' ? 'block' : 'none';
}

function saveNetwork() {
  const preset = document.getElementById('network-select').value;
  const customRpc = document.getElementById('rpc-url')?.value || '';
  const customExplorer = document.getElementById('explorer-url')?.value || '';
  localStorage.setItem('zekko_network', JSON.stringify({ preset, customRpc, customExplorer }));
}

function onNetworkChange() {
  const preset = document.getElementById('network-select').value;
  const customField = document.getElementById('custom-rpc-field');
  if (customField) customField.style.display = preset === 'custom' ? 'block' : 'none';
  if (preset !== 'custom') {
    const p = NETWORK_PRESETS[preset];
    document.getElementById('rpc-url').value = p.rpc;
    document.getElementById('explorer-url').value = p.explorer;
  }
  saveNetwork();
}

// ------------------------------------------------------------------
// MetaMask detection
// ------------------------------------------------------------------

const ethereum = window.ethereum;

function updateStatus(msg, connected = false) {
  const dot = document.getElementById('mm-dot');
  const status = document.getElementById('mm-status');
  if (dot) dot.className = 'dot' + (connected ? ' connected' : '');
  if (status) status.textContent = msg;
}

async function detectMetaMask() {
  if (!ethereum || !ethereum.isMetaMask) {
    updateStatus('MetaMask not detected — install MetaMask + Flask');
    return;
  }
  updateStatus('MetaMask detected', true);
  document.getElementById('connect-btn').disabled = false;
}

// ------------------------------------------------------------------
// Snap connection
// ------------------------------------------------------------------

async function installSnap() {
  const btn = document.getElementById('connect-btn');
  const result = document.getElementById('connect-result');
  btn.disabled = true;
  result.className = 'result';
  result.textContent = 'Requesting permission...';
  result.style.display = 'block';

  try {
    // Try local snap first (for dev), fallback to npm
    let id = SNAP_ORIGIN;
    try {
      await ethereum.request({ method: 'wallet_requestSnaps', params: { [id]: {} } });
    } catch (e) {
      const msg = (e.message || String(e)).toLowerCase();
      if (msg.includes('not found') || msg.includes('local')) {
        id = SNAP_ID;
        await ethereum.request({ method: 'wallet_requestSnaps', params: { [id]: {} } });
      } else {
        throw e;
      }
    }

    installedSnapId = id;
    result.className = 'result show ok';
    result.textContent = `Snap connected: ${id}`;
    await loadAccount(id);
  } catch (err) {
    result.className = 'result show err';
    result.textContent = `Error: ${err.message || err}`;
  } finally {
    btn.disabled = false;
  }
}

async function invokeSnap(method, params = {}) {
  if (!installedSnapId) {
    throw new Error('Snap not installed. Click "Connect" first.');
  }
  return ethereum.request({
    method: 'wallet_invokeSnap',
    params: { snapId: installedSnapId, request: { method, params } },
  });
}

// ------------------------------------------------------------------
// Account loading
// ------------------------------------------------------------------

async function loadAccount(snapId) {
  try {
    const addrRes = await invokeSnap('getAddress');
    zekkoAddress = addrRes.address;
    document.getElementById('address').value = zekkoAddress;

    const pkRes = await invokeSnap('getPublicKey');
    zekkoPubkey = pkRes.publicKey;
    document.getElementById('pubkey').value = zekkoPubkey.slice(0, 32) + '...';

    await refreshBalance();

    document.getElementById('account-card').style.display = '';
    document.getElementById('send-card').style.display = '';
    document.getElementById('network-card').style.display = '';
    document.getElementById('activity-card').style.display = '';

    await loadBlocks();
  } catch (err) {
    console.error('Failed to load account:', err);
  }
}

async function refreshBalance() {
  if (!zekkoAddress) return;
  const rpcUrl = document.getElementById('rpc-url').value;
  try {
    const res = await invokeSnap('getBalance', { rpcUrl });
    document.getElementById('balance').value = res.balance + ' ZKO';
  } catch (err) {
    document.getElementById('balance').value = 'Error: ' + (err.message || err);
  }
}

// ------------------------------------------------------------------
// Activity / blocks
// ------------------------------------------------------------------

async function loadBlocks() {
  const rpcUrl = document.getElementById('rpc-url').value;
  const list = document.getElementById('blocks-list');
  try {
    const res = await invokeSnap('getRecentBlocks', { n: 5, rpcUrl });
    if (!res.items || res.items.length === 0) {
      list.innerHTML = '<div class="tx-row muted">No blocks yet</div>';
      return;
    }
    list.innerHTML = res.items.map(b => `
      <div class="tx-row">
        <span class="mono">#${b.height}</span>
        <span class="muted">${b.hash.slice(0, 16)}...</span>
        <span>${b.tx_count} txs</span>
      </div>
    `).join('');
  } catch (err) {
    list.innerHTML = `<div class="tx-row muted">Error loading blocks: ${err.message || err}</div>`;
  }
}

// ------------------------------------------------------------------
// Send transaction
// ------------------------------------------------------------------

async function sendTransaction() {
  const btn = document.getElementById('send-btn');
  const result = document.getElementById('send-result');
  const to = document.getElementById('to').value.trim();
  const amount = document.getElementById('amount').value.trim();
  const fee = document.getElementById('fee').value.trim();
  const rpcUrl = document.getElementById('rpc-url').value;

  const isValidAddr = /^zk1[0-9a-fA-F]{40}$/.test(to) || /^0x?[0-9a-fA-F]{40}$/.test(to) || /^[0-9a-fA-F]{40}$/.test(to);
  if (!isValidAddr) {
    result.className = 'result show err';
    result.textContent = 'Invalid address: zk1... or 40 hex chars';
    return;
  }
  if (!/^\d+(\.\d{1,18})?$/.test(amount)) {
    result.className = 'result show err';
    result.textContent = 'Invalid amount (up to 18 decimals)';
    return;
  }

  btn.disabled = true;
  result.className = 'result';
  result.textContent = 'Building and signing transaction...';
  result.style.display = 'block';

  try {
    // Step 1: Fetch UTXOs from node RPC directly (snap doesn't have this yet)
    const utxoRes = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'address_utxos',
        params: { address: zekkoAddress },
      }),
    });
    const utxoJson = await utxoRes.json();
    if (utxoJson.error) throw new Error(utxoJson.error.message);

    const utxos = utxoJson.result?.utxos || [];
    if (utxos.length === 0) throw new Error('No UTXOs available to spend');

    // Step 2: Build unsigned tx (simplified: single input, 2 outputs)
    // In a real implementation this would use a proper tx builder library.
    // For now, we request the snap to sign a pre-built tx hash.

    // Step 3: Get tx hash from node, sign it, submit
    // Since we don't have a full tx builder, this is a placeholder flow.
    // In production, the dApp would build the tx bytes and ask the snap to sign.

    result.className = 'result show ok';
    result.textContent = 'Transaction signing ready. Full send flow requires a Zekko tx builder library (not yet implemented in this demo).';
  } catch (err) {
    result.className = 'result show err';
    result.textContent = 'Error: ' + (err.message || err);
  } finally {
    btn.disabled = false;
  }
}

// ------------------------------------------------------------------
// Event wiring
// ------------------------------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
  // Always show the network card so users can change RPC without installing the Snap first.
  document.getElementById('network-card').style.display = 'block';
  loadNetwork();

  detectMetaMask();
  document.getElementById('connect-btn').addEventListener('click', installSnap);
  document.getElementById('refresh-btn').addEventListener('click', refreshBalance);
  document.getElementById('send-btn').addEventListener('click', sendTransaction);
  document.getElementById('network-select')?.addEventListener('change', onNetworkChange);
  document.getElementById('rpc-url')?.addEventListener('change', saveNetwork);
});
