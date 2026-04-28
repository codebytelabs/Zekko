/**
 * Zekko Wallet Extension — popup script
 * Lightweight standalone wallet for browsers that don't support MetaMask Snaps.
 *
 * Security: seed is encrypted with PBKDF2+AES-GCM using a user passphrase.
 * The decrypted seed lives ONLY in the `wallet` variable (memory).
 * chrome.storage.local only holds the encrypted blob, salt, and iv.
 */

const DEFAULT_RPC = 'http://localhost:26657';
const DEFAULT_EXPLORER = 'http://localhost:8080';

let wallet = null; // in-memory only; contains decrypted { seedHex, address }
const AUTO_LOCK_MS = 5 * 60 * 1000; // 5 minutes
let lastActivity = 0;

function touchActivity() {
  lastActivity = Date.now();
}

function checkAutoLock() {
  if (wallet && Date.now() - lastActivity > AUTO_LOCK_MS) {
    wallet = null;
    showScreen('unlock');
    $('unlock-error').textContent = 'Wallet auto-locked after 5 minutes of inactivity.';
    return true;
  }
  return false;
}

// ------------------------------------------------------------------
// Crypto helpers — PBKDF2 + AES-GCM
// ------------------------------------------------------------------

async function deriveKey(passphrase, salt) {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptSeed(seedHex, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const encoder = new TextEncoder();
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, encoder.encode(seedHex)
  );
  return {
    salt: Array.from(salt),
    iv: Array.from(iv),
    ciphertext: Array.from(new Uint8Array(ciphertext)),
  };
}

async function decryptSeed(encrypted, passphrase) {
  const salt = new Uint8Array(encrypted.salt);
  const iv = new Uint8Array(encrypted.iv);
  const ciphertext = new Uint8Array(encrypted.ciphertext);
  const key = await deriveKey(passphrase, salt);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv }, key, ciphertext
  );
  return new TextDecoder().decode(plaintext);
}

// ------------------------------------------------------------------
// JSON-RPC helper
// ------------------------------------------------------------------

async function rpcCall(method, params = {}) {
  const rpc = $('rpc-url')?.value || DEFAULT_RPC;
  const res = await fetch(rpc, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  return json.result;
}

// ------------------------------------------------------------------
// Mnemonic + key derivation. Delegates to the node so we don't ship
// blake3 / ed25519 / SLIP-10 in the extension bundle.
// ------------------------------------------------------------------

async function bip39FromSeed(seedHex) {
  const result = await rpcCall('bip39_from_seed', { seed_hex: seedHex });
  if (!result?.mnemonic) {
    throw new Error('bip39_from_seed: no mnemonic in response');
  }
  return result.mnemonic;
}

// Resolve a BIP-39 mnemonic to the canonical Zekko account via SLIP-10
// (`m/44'/1409'/0'/0'/0'`). Same mnemonic ⇒ same `zk1` address in the
// web wallet, this extension, and the MetaMask Snap.
async function walletFromMnemonic(mnemonic) {
  const result = await rpcCall('wallet_from_mnemonic', { mnemonic });
  if (!result?.address || !result?.seed_hex) {
    throw new Error('wallet_from_mnemonic: malformed response');
  }
  return result;
}

// Recover the address for a stored 32-byte ed25519 seed (the SLIP-10 leaf).
// Used on unlock when we already have the spending key but need its address.
async function deriveAddress(seedHex) {
  const result = await rpcCall('devnet_derive_address', { seed_hex: seedHex });
  if (!result?.address) {
    throw new Error('devnet_derive_address: no address in response');
  }
  return result.address;
}

// Bump when the stored wallet shape changes incompatibly. The extension only
// stores a single wallet, so legacy entries trigger a forced re-import flow.
const WALLET_SCHEMA_VERSION = 2;

// ------------------------------------------------------------------
// UI Helpers
// ------------------------------------------------------------------

function $(id) { return document.getElementById(id); }

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  $(id)?.classList.remove('hidden');
}

function showPanel(id) {
  document.querySelectorAll('.panel').forEach(p => p.classList.add('hidden'));
  $(id)?.classList.remove('hidden');
  document.querySelectorAll('.tab-btn').forEach(t => t.classList.remove('active'));
}

function showResult(elId, msg, isError) {
  const el = $(elId);
  el.textContent = msg;
  el.className = 'result show ' + (isError ? 'err' : 'ok');
}

// ------------------------------------------------------------------
// Wallet state
// ------------------------------------------------------------------

async function loadWallet() {
  const stored = await chrome.storage.local.get(['zekko_wallet_enc']);
  if (stored.zekko_wallet_enc) {
    if (checkAutoLock()) return;
    showScreen('unlock');
  } else {
    showScreen('onboarding');
  }
}

async function unlockWallet() {
  const passphrase = $('unlock-passphrase').value;
  if (!passphrase) {
    showResult('unlock-error', 'Passphrase required', true);
    return;
  }
  const stored = await chrome.storage.local.get(['zekko_wallet_enc']);

  // Reject pre-SLIP-10 wallets up front — their seed is BIP-39 entropy, not
  // the canonical leaf seed, so signing would silently use the wrong key.
  const schema = stored.zekko_wallet_enc?.schema ?? 1;
  if (schema < WALLET_SCHEMA_VERSION) {
    showResult(
      'unlock-error',
      'This wallet uses an older derivation. Reset and restore from your mnemonic.',
      true,
    );
    return;
  }

  // Step 1: decrypt — a failure here means wrong passphrase.
  let seedHex;
  try {
    seedHex = await decryptSeed(stored.zekko_wallet_enc, passphrase);
  } catch (e) {
    showResult('unlock-error', 'Wrong passphrase', true);
    return;
  }

  // Step 2: derive canonical address via node RPC — a failure here
  // means the node is unreachable or the RPC URL is wrong.
  let address;
  try {
    address = await deriveAddress(seedHex);
  } catch (e) {
    showResult('unlock-error', `Node unreachable: ${e.message}`, true);
    return;
  }

  wallet = { seedHex, address, createdAt: stored.zekko_wallet_enc.createdAt };
  touchActivity();
  showScreen('wallet');
  $('address').value = address;
  refreshBalance();
}

async function createWallet() {
  const passphrase = $('create-passphrase').value;
  const confirm = $('create-passphrase-confirm').value;
  if (passphrase.length < 8) {
    showResult('create-error', 'Passphrase must be at least 8 characters', true);
    return;
  }
  if (passphrase !== confirm) {
    showResult('create-error', 'Passphrases do not match', true);
    return;
  }

  const entropy = crypto.getRandomValues(new Uint8Array(32));
  const entropyHex = Array.from(entropy).map(b => b.toString(16).padStart(2, '0')).join('');

  // Generate the BIP-39 24-word phrase, then derive the canonical SLIP-10
  // account. The stored seed is the SLIP-10 leaf private-key seed, so the
  // same mnemonic recovers the same address across web wallet / Snap / CLI.
  let mnemonic;
  let account;
  try {
    mnemonic = await bip39FromSeed(entropyHex);
    account = await walletFromMnemonic(mnemonic);
  } catch (e) {
    showResult('create-error', `Cannot reach node: ${e.message}`, true);
    return;
  }

  const seedHex = account.seed_hex;
  const address = account.address;

  const encrypted = await encryptSeed(seedHex, passphrase);
  encrypted.createdAt = Date.now();
  encrypted.schema = WALLET_SCHEMA_VERSION;
  await chrome.storage.local.set({ zekko_wallet_enc: encrypted });

  wallet = { seedHex, address, createdAt: encrypted.createdAt };
  touchActivity();

  // Show mnemonic backup before revealing the wallet.
  $('mnemonic-display').textContent = mnemonic;
  showScreen('mnemonic-backup');
}

async function restoreFromMnemonic() {
  const phrase = $('restore-mnemonic').value.trim().toLowerCase();
  const passphrase = $('restore-passphrase').value;
  const confirm = $('restore-passphrase-confirm').value;

  const words = phrase.split(/\s+/).filter(Boolean);
  if (![12, 15, 18, 21, 24].includes(words.length)) {
    showResult('restore-error', 'Mnemonic must be 12, 15, 18, 21 or 24 words', true);
    return;
  }
  if (passphrase.length < 8) {
    showResult('restore-error', 'Passphrase must be at least 8 characters', true);
    return;
  }
  if (passphrase !== confirm) {
    showResult('restore-error', 'Passphrases do not match', true);
    return;
  }

  let account;
  try {
    account = await walletFromMnemonic(phrase);
  } catch (e) {
    showResult('restore-error', `Invalid mnemonic: ${e.message}`, true);
    return;
  }
  const seedHex = account.seed_hex;
  const address = account.address;

  const encrypted = await encryptSeed(seedHex, passphrase);
  encrypted.createdAt = Date.now();
  encrypted.schema = WALLET_SCHEMA_VERSION;
  await chrome.storage.local.set({ zekko_wallet_enc: encrypted });

  wallet = { seedHex, address, createdAt: encrypted.createdAt };
  touchActivity();
  showScreen('wallet');
  $('address').value = address;
  refreshBalance();
}

async function resetWallet() {
  await chrome.storage.local.remove(['zekko_wallet_enc']);
  wallet = null;
  showScreen('onboarding');
}

// ------------------------------------------------------------------
// Balance & RPC
// ------------------------------------------------------------------

async function refreshBalance() {
  if (!wallet) return;
  if (checkAutoLock()) return;
  try {
    const result = await rpcCall('balance', { address: wallet.address });
    const balZek = BigInt(result?.balance_zek ?? '0');
    // Convert zek -> ZKO (18 decimals) for display.
    const whole = balZek / 1000000000000000000n;
    const frac = (balZek % 1000000000000000000n).toString().padStart(18, '0').replace(/0+$/, '');
    $('balance').textContent = frac ? `${whole}.${frac} ZKO` : `${whole} ZKO`;
  } catch (err) {
    $('balance').textContent = '—';
    console.error('Balance fetch failed:', err);
  }
  touchActivity();
}

// ------------------------------------------------------------------
// Send via devnet_transfer RPC
// ------------------------------------------------------------------

async function sendTransaction() {
  if (checkAutoLock()) return;
  const to = $('send-to').value.trim();
  const amount = $('send-amount').value.trim();
  const fee = $('send-fee').value.trim();
  const result = $('send-result');

  const isValidAddr = /^zk1[023456789acdefghjklmnpqrstuvwxyz]{58}$/.test(to.toLowerCase());
  if (!isValidAddr) {
    showResult('send-result', 'Invalid address: use a Zekko zk1 address', true);
    return;
  }
  if (!/^\d+(\.\d{1,18})?$/.test(amount)) {
    showResult('send-result', 'Invalid amount (up to 18 decimals)', true);
    return;
  }
  if (!wallet) {
    showResult('send-result', 'Wallet locked — unlock first', true);
    return;
  }

  const btn = $('btn-send-tx');
  btn.disabled = true;
  result.className = 'result show';
  result.textContent = 'Building transaction…';

  try {
    const ZEK_PER_ZKO = 1000000000000000000n;
    const [whole, fractional = ''] = amount.split('.');
    const paddedFraction = (fractional + '000000000000000000').slice(0, 18);
    const amountZek = (BigInt(whole) * ZEK_PER_ZKO + BigInt(paddedFraction)).toString();

    const feeRaw = fee ? parseFloat(fee) : 0.001;
    const feeZek = (BigInt(Math.round(feeRaw * 1000000000000000000))).toString();

    const txResult = await rpcCall('devnet_transfer', {
      from: wallet.address,
      to,
      amount_zek: amountZek,
      fee_zek: feeZek,
      privkey_hex: wallet.seedHex
    });

    showResult('send-result',
      `Sent ${amount} ZKO to ${to.slice(0, 8)}…${to.slice(-6)}\nTX: ${txResult.tx_id || txResult.txid || 'submitted'}`,
      false
    );
    touchActivity();
    $('send-to').value = '';
    $('send-amount').value = '';
    refreshBalance();
  } catch (err) {
    showResult('send-result', 'Send failed: ' + (err.message || err), true);
  } finally {
    btn.disabled = false;
  }
}

// ------------------------------------------------------------------
// Activity
// ------------------------------------------------------------------

async function loadActivity() {
  const list = $('activity-list');
  const rpc = $('rpc-url')?.value || DEFAULT_RPC;
  try {
    const res = await fetch(rpc, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'recent_blocks',
        params: { n: 5 },
      }),
    });
    const json = await res.json();
    if (json.error) throw new Error(json.error.message);
    const blocks = json.result?.items || [];
    if (blocks.length === 0) {
      list.innerHTML = '<div class="list-empty">No blocks yet</div>';
      return;
    }
    list.innerHTML = blocks.map(b => `
      <div class="list-item">
        <div class="mono">#${b.height} — ${b.hash.slice(0, 16)}...</div>
        <div class="muted">${b.tx_count} txs</div>
      </div>
    `).join('');
  } catch (err) {
    list.innerHTML = `<div class="list-empty">Error: ${err.message}</div>`;
  }
}

// ------------------------------------------------------------------
// Event wiring
// ------------------------------------------------------------------

// ------------------------------------------------------------------
// Network selector
// ------------------------------------------------------------------

const NETWORK_PRESETS = {
  local: { rpc: 'http://localhost:26657', explorer: 'http://localhost:8080' },
  custom: { rpc: '', explorer: '' },
};

async function loadNetwork() {
  const stored = await chrome.storage.local.get(['zekko_network']);
  const preset = stored.zekko_network?.preset || 'local';
  const customRpc = stored.zekko_network?.customRpc || 'http://localhost:26657';
  const customExplorer = stored.zekko_network?.customExplorer || 'http://localhost:8080';

  const sel = $('network-select');
  const customField = $('custom-rpc-field');
  if (sel) sel.value = preset;
  if (preset === 'custom') {
    if ($('rpc-url')) $('rpc-url').value = customRpc;
    if ($('explorer-url')) $('explorer-url').value = customExplorer;
  } else {
    const p = NETWORK_PRESETS[preset];
    if ($('rpc-url')) $('rpc-url').value = p.rpc;
    if ($('explorer-url')) $('explorer-url').value = p.explorer;
  }
  if (customField) customField.style.display = preset === 'custom' ? 'block' : 'none';
}

async function saveNetwork() {
  const preset = $('network-select').value;
  const customRpc = $('rpc-url')?.value || '';
  const customExplorer = $('explorer-url')?.value || '';
  await chrome.storage.local.set({
    zekko_network: { preset, customRpc, customExplorer }
  });
}

function onNetworkChange() {
  const preset = $('network-select').value;
  const customField = $('custom-rpc-field');
  if (customField) customField.style.display = preset === 'custom' ? 'block' : 'none';
  if (preset !== 'custom') {
    const p = NETWORK_PRESETS[preset];
    $('rpc-url').value = p.rpc;
    $('explorer-url').value = p.explorer;
  }
  saveNetwork();
}

// ------------------------------------------------------------------
// Event wiring
// ------------------------------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
  loadWallet();
  loadNetwork();

  $('btn-create').addEventListener('click', createWallet);
  $('btn-restore')?.addEventListener('click', () => showScreen('restore'));
  $('btn-restore-cancel')?.addEventListener('click', () => showScreen('onboarding'));
  $('btn-restore-confirm')?.addEventListener('click', restoreFromMnemonic);
  $('btn-mnemonic-done')?.addEventListener('click', () => {
    showScreen('wallet');
    $('address').value = wallet.address;
    refreshBalance();
  });
  $('btn-unlock').addEventListener('click', unlockWallet);
  $('btn-reset-forgot')?.addEventListener('click', resetWallet);
  $('btn-reset').addEventListener('click', resetWallet);
  $('btn-copy').addEventListener('click', () => {
    navigator.clipboard.writeText($('address').value);
    $('btn-copy').textContent = '✅';
    setTimeout(() => $('btn-copy').textContent = '📋', 1000);
  });
  $('refresh-btn')?.addEventListener('click', refreshBalance);
  $('btn-send-tx').addEventListener('click', sendTransaction);
  $('network-select')?.addEventListener('change', onNetworkChange);
  $('rpc-url')?.addEventListener('change', saveNetwork);
  $('explorer-url')?.addEventListener('change', saveNetwork);

  $('tab-send').addEventListener('click', () => showPanel('panel-send'));
  $('tab-activity').addEventListener('click', () => {
    showPanel('panel-activity');
    loadActivity();
  });
  $('tab-settings').addEventListener('click', () => showPanel('panel-settings'));
});
