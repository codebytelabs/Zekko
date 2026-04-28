/**
 * Zekko Snap Companion dApp
 * Connects to the MetaMask Zekko Snap for address display, balance, and sending.
 */

const SNAP_ORIGIN = 'local:http://localhost:9000';
const FAUCET_URL = 'http://localhost:8081/faucet.html';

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
  if (installedSnapId && zekkoAddress) {
    refreshAccountData();
  }
}

function getExplorerUrl() {
  return (document.getElementById('explorer-url')?.value || NETWORK_PRESETS.local.explorer)
    .trim()
    .replace(/\/+$/, '');
}

function setConnectButtonLabel(label) {
  const btn = document.getElementById('connect-btn');
  if (btn) btn.textContent = label;
}

function setAccountActionState(enabled) {
  document.getElementById('send-btn').disabled = !enabled;
  document.getElementById('copy-address-btn').disabled = !enabled;
  document.getElementById('use-faucet-btn').disabled = !enabled;
  document.getElementById('view-explorer-btn').disabled = !enabled;
}

function showConnectResult(msg, isError = false) {
  const result = document.getElementById('connect-result');
  result.className = 'result show ' + (isError ? 'err' : 'ok');
  result.textContent = msg;
}

function formatSnapError(err) {
  const message = err?.message || String(err);
  if (
    message.includes('local snaps is disabled') ||
    message.includes('Fetching local snaps') ||
    message.includes('Flask')
  ) {
    return 'Local Snaps need MetaMask Flask. Open Flask and reconnect.';
  }
  return message;
}

async function getInstalledSnap() {
  if (!ethereum || !ethereum.isMetaMask) return null;
  try {
    const snaps = await ethereum.request({ method: 'wallet_getSnaps' });
    return Object.keys(snaps || {}).find((id) => id === SNAP_ORIGIN) || null;
  } catch {
    return null;
  }
}

async function copyToClipboard(value, successMessage) {
  await navigator.clipboard.writeText(value);
  showConnectResult(successMessage, false);
}

function openFaucetWithAddress() {
  if (!zekkoAddress) return;
  const url = new URL(FAUCET_URL);
  url.searchParams.set('address', zekkoAddress);
  window.open(url.toString(), '_blank', 'noopener');
}

function openExplorerForAddress() {
  if (!zekkoAddress) return;
  const explorerUrl = getExplorerUrl();
  if (!explorerUrl.startsWith('http://') && !explorerUrl.startsWith('https://')) {
    showConnectResult('Explorer URL must start with http:// or https://', true);
    return;
  }
  window.open(`${explorerUrl}/address/${encodeURIComponent(zekkoAddress)}`, '_blank', 'noopener');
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
  document.getElementById('connect-btn').disabled = false;

  const snapId = await getInstalledSnap();
  if (!snapId) {
    updateStatus('MetaMask detected — install Zekko Snap', true);
    setConnectButtonLabel('Install Zekko Snap for MetaMask');
    return;
  }

  installedSnapId = snapId;
  setConnectButtonLabel('Reconnect Zekko Snap');
  try {
    await loadAccount();
  } catch (err) {
    updateStatus('MetaMask detected — reconnect Zekko Snap', true);
    showConnectResult(`Snap installed but not connected yet. ${formatSnapError(err)}`, true);
  }
}

// ------------------------------------------------------------------
// Snap connection
// ------------------------------------------------------------------

async function installSnap() {
  const btn = document.getElementById('connect-btn');
  btn.disabled = true;
  showConnectResult('Requesting permission...', false);

  try {
    const id = SNAP_ORIGIN;
    await ethereum.request({ method: 'wallet_requestSnaps', params: { [id]: {} } });

    installedSnapId = id;
    await loadAccount();
    setConnectButtonLabel('Reconnect Zekko Snap');
    showConnectResult(`Snap connected. Zekko address: ${zekkoAddress}`, false);
  } catch (err) {
    showConnectResult(`Error: ${formatSnapError(err)}`, true);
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

async function loadAccount() {
  const addrRes = await invokeSnap('getAddress');
  zekkoAddress = addrRes.address;
  const addressInput = document.getElementById('address');
  addressInput.value = zekkoAddress;
  addressInput.title = zekkoAddress;

  const pkRes = await invokeSnap('getPublicKey');
  zekkoPubkey = pkRes.publicKey;
  const pubkeyInput = document.getElementById('pubkey');
  pubkeyInput.value = zekkoPubkey;
  pubkeyInput.title = zekkoPubkey;

  document.getElementById('account-card').style.display = '';
  document.getElementById('send-card').style.display = '';
  document.getElementById('network-card').style.display = '';
  document.getElementById('activity-card').style.display = '';
  setAccountActionState(true);
  updateStatus('MetaMask + Zekko Snap connected', true);

  await refreshAccountData();

  return {
    address: zekkoAddress,
    publicKey: zekkoPubkey,
  };
}

async function refreshAccountData() {
  await refreshBalance();
  await loadBlocks();
}

async function refreshBalance() {
  if (!zekkoAddress) return;
  const rpcUrl = document.getElementById('rpc-url').value.trim();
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
  const rpcUrl = document.getElementById('rpc-url').value.trim();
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
  const rpcUrl = document.getElementById('rpc-url').value.trim();

  const isValidAddr = /^zk1[023456789acdefghjklmnpqrstuvwxyz]{58}$/.test(to.toLowerCase());
  if (!isValidAddr) {
    result.className = 'result show err';
    result.textContent = 'Invalid address: use a Zekko zk1 address';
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
    const tx = await invokeSnap('transferZko', { to, amount, fee, rpcUrl });
    result.className = 'result show ok';
    result.textContent = `Submitted: ${tx.tx_id}\nAmount: ${tx.amount} ZKO`;
    await refreshAccountData();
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
  setAccountActionState(false);

  detectMetaMask();
  document.getElementById('connect-btn').addEventListener('click', installSnap);
  document.getElementById('refresh-btn').addEventListener('click', refreshAccountData);
  document.getElementById('send-btn').addEventListener('click', sendTransaction);
  document.getElementById('copy-address-btn').addEventListener('click', async () => {
    try {
      await copyToClipboard(zekkoAddress, 'Copied zk1 address to clipboard.');
    } catch (err) {
      showConnectResult(`Copy failed: ${err.message || err}`, true);
    }
  });
  document.getElementById('use-faucet-btn').addEventListener('click', openFaucetWithAddress);
  document.getElementById('view-explorer-btn').addEventListener('click', openExplorerForAddress);
  document.getElementById('network-select')?.addEventListener('change', onNetworkChange);
  document.getElementById('rpc-url')?.addEventListener('change', () => {
    saveNetwork();
    if (installedSnapId && zekkoAddress) {
      refreshAccountData();
    }
  });
  document.getElementById('explorer-url')?.addEventListener('change', saveNetwork);
});
