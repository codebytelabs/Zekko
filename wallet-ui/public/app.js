const PROXY = '/api/proxy';
let wallets = [];           // decrypted wallet objects (in-memory only)
let currentWallet = null;
let selectedFee = 0.001;
let sessionPassphrase = null; // kept in memory, never stored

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
// RPC via server proxy (same-origin, safe CORS)
// ------------------------------------------------------------------

async function rpc(method, params = {}) {
    const res = await fetch(PROXY, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, params })
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    return data.result;
}

async function bip39FromSeed(seedHex) {
    const result = await rpc('bip39_from_seed', { seed_hex: seedHex });
    if (!result?.mnemonic) throw new Error('bip39_from_seed: no mnemonic');
    return result.mnemonic;
}

async function bip39ToSeed(mnemonic) {
    const result = await rpc('bip39_to_seed', { mnemonic });
    if (!result?.seed_hex) throw new Error('bip39_to_seed: no seed');
    return result.seed_hex;
}

// ------------------------------------------------------------------
// Wallet storage (localStorage, encrypted)
// ------------------------------------------------------------------

function loadStoredWallets() {
    try {
        return JSON.parse(localStorage.getItem('zekko_wallets') || '[]');
    } catch { return []; }
}

function saveStoredWallets(list) {
    localStorage.setItem('zekko_wallets', JSON.stringify(list));
}

async function decryptAllWallets(passphrase) {
    const stored = loadStoredWallets();
    const decrypted = [];
    for (const w of stored) {
        try {
            const seedHex = await decryptSeed(w.encrypted, passphrase);
            decrypted.push({ name: w.name, address: w.address, seedHex });
        } catch {
            // wrong passphrase
            return null;
        }
    }
    return decrypted;
}

function validateWalletName(name) {
    return /^[a-zA-Z0-9_-]{1,32}$/.test(name);
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    checkUnlock();
    loadChainInfo();
    setupEventListeners();
    setInterval(loadChainInfo, 3000);
});

// Unlock check
function checkUnlock() {
    const stored = loadStoredWallets();
    if (stored.length > 0) {
        showUnlockModal();
    } else {
        loadWallets();
    }
}

function showUnlockModal() {
    document.getElementById('modal-unlock').classList.add('show');
    document.getElementById('unlock-passphrase').focus();
}

function hideUnlockModal() {
    document.getElementById('modal-unlock').classList.remove('show');
    document.getElementById('unlock-passphrase').value = '';
    document.getElementById('unlock-error').textContent = '';
}

async function confirmUnlock() {
    const passphrase = document.getElementById('unlock-passphrase').value;
    if (!passphrase) {
        document.getElementById('unlock-error').textContent = 'Passphrase required';
        return;
    }
    const decrypted = await decryptAllWallets(passphrase);
    if (decrypted === null) {
        document.getElementById('unlock-error').textContent = 'Wrong passphrase';
        return;
    }
    sessionPassphrase = passphrase;
    wallets = decrypted;
    hideUnlockModal();
    renderWallets();
    updateTotalBalance();
    updateSendDropdown();
}

// Event Listeners
function setupEventListeners() {
    // Navigation
    document.querySelectorAll('.nav-item').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Unlock
    document.getElementById('btn-confirm-unlock').addEventListener('click', confirmUnlock);
    document.getElementById('btn-cancel-unlock').addEventListener('click', () => {
        hideUnlockModal();
        // If no wallets loaded, show empty state
        if (wallets.length === 0) renderWallets();
    });
    document.getElementById('modal-unlock').querySelector('.modal-backdrop').addEventListener('click', hideUnlockModal);

    // Create wallet
    document.getElementById('create-wallet-btn').addEventListener('click', showCreateModal);
    document.getElementById('create-first-wallet')?.addEventListener('click', showCreateModal);
    document.getElementById('restore-wallet-btn')?.addEventListener('click', showRestoreModal);
    document.getElementById('btn-cancel-create').addEventListener('click', hideCreateModal);
    document.getElementById('btn-confirm-create').addEventListener('click', createWallet);
    document.getElementById('modal-create').querySelector('.modal-backdrop').addEventListener('click', hideCreateModal);

    // Mnemonic backup
    document.getElementById('btn-confirm-mnemonic').addEventListener('click', confirmMnemonicBackup);
    document.getElementById('modal-mnemonic-backup').querySelector('.modal-backdrop')?.addEventListener('click', hideMnemonicBackup);

    // Restore wallet
    document.getElementById('btn-confirm-restore').addEventListener('click', restoreWalletFromMnemonic);
    document.getElementById('btn-cancel-restore').addEventListener('click', hideRestoreModal);
    document.getElementById('modal-restore').querySelector('.modal-backdrop')?.addEventListener('click', hideRestoreModal);

    // Send tab
    document.getElementById('btn-send').addEventListener('click', () => switchTab('send'));
    document.getElementById('send-amount').addEventListener('input', updateSummary);
    document.getElementById('send-from').addEventListener('change', updateAvailableBalance);
    document.getElementById('btn-submit-tx').addEventListener('click', submitTransaction);

    // Fee selection
    document.querySelectorAll('.fee-option').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.fee-option').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            selectedFee = parseFloat(btn.dataset.fee);
            updateSummary();
        });
    });

    // Receive modal
    document.getElementById('btn-receive').addEventListener('click', showReceiveModal);
    document.getElementById('btn-close-receive').addEventListener('click', hideReceiveModal);
    document.getElementById('btn-copy-address').addEventListener('click', copyAddress);
    document.getElementById('modal-receive').querySelector('.modal-backdrop').addEventListener('click', hideReceiveModal);

    // Refresh
    document.getElementById('refresh-btn').addEventListener('click', () => {
        loadWallets();
        loadChainInfo();
        showToast('Refreshed');
    });
}

// Tab switching
function switchTab(tab) {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    
    document.querySelector(`.nav-item[data-tab="${tab}"]`)?.classList.add('active');
    document.getElementById(`tab-${tab}`)?.classList.add('active');
}

// Load wallets
async function loadWallets() {
    renderWallets();
    if (wallets.length > 0) {
        updateTotalBalance();
        updateSendDropdown();
    }
}

function renderWallets() {
    const container = document.getElementById('wallets-container');

    if (wallets.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">+</div>
                <p>No wallets yet</p>
                <button class="btn-text" id="create-first-wallet">Create your first wallet</button>
                <button class="btn-text" id="restore-first-wallet">Restore from seed phrase</button>
            </div>
        `;
        document.getElementById('create-first-wallet')?.addEventListener('click', showCreateModal);
        document.getElementById('restore-first-wallet')?.addEventListener('click', showRestoreModal);
        return;
    }

    container.innerHTML = wallets.map(w => `
        <div class="wallet-item" data-name="${w.name}">
            <div class="wallet-item-info">
                <div class="wallet-item-name">${w.name}</div>
                <div class="wallet-item-address">${w.address.slice(0, 12)}...${w.address.slice(-8)}</div>
            </div>
            <div class="wallet-item-balance">-- ZKO</div>
        </div>
    `).join('');

    // Load balances via proxy
    wallets.forEach(async w => {
        try {
            const data = await rpc('balance', { address: w.address });
            const item = container.querySelector(`[data-name="${w.name}"]`);
            if (item && data && data.balance_zek) {
                const bal = (Number(data.balance_zek) / 1e18).toFixed(4);
                item.querySelector('.wallet-item-balance').textContent = `${bal} ZKO`;
            }
        } catch (e) {}
    });
}

async function updateTotalBalance() {
    let total = 0;
    for (const w of wallets) {
        try {
            const data = await rpc('balance', { address: w.address });
            total += Number(data.balance_zek || 0) / 1e18;
        } catch (e) {}
    }
    document.getElementById('total-balance').innerHTML = `${total.toFixed(4)} <span class="unit">ZKO</span>`;
    document.getElementById('balance-usd').textContent = `$${(total * 0.5).toFixed(2)} USD`; // Mock price
}

function updateSendDropdown() {
    const select = document.getElementById('send-from');
    select.innerHTML = '<option value="">Select wallet...</option>' +
        wallets.map(w => `<option value="${w.name}">${w.name} - ${w.address.slice(0, 6)}...${w.address.slice(-6)}</option>`).join('');
}

async function updateAvailableBalance() {
    const name = document.getElementById('send-from').value;
    if (!name) {
        document.getElementById('available-balance').textContent = '0.00';
        return;
    }
    const wallet = wallets.find(w => w.name === name);
    if (!wallet) return;
    try {
        const data = await rpc('balance', { address: wallet.address });
        const bal = (Number(data.balance_zek || 0) / 1e18).toFixed(4);
        document.getElementById('available-balance').textContent = bal;
    } catch (e) {}
}

function updateSummary() {
    const amount = parseFloat(document.getElementById('send-amount').value) || 0;
    const total = amount + selectedFee;
    
    document.getElementById('summary-amount').textContent = `${amount.toFixed(4)} ZKO`;
    document.getElementById('summary-fee').textContent = `${selectedFee.toFixed(4)} ZKO`;
    document.getElementById('summary-total').textContent = `${total.toFixed(4)} ZKO`;
}

// Create wallet
function showCreateModal() {
    document.getElementById('modal-create').classList.add('show');
    document.getElementById('wallet-name-input').focus();
}

function hideCreateModal() {
    document.getElementById('modal-create').classList.remove('show');
    document.getElementById('wallet-name-input').value = '';
    document.getElementById('create-passphrase').value = '';
    document.getElementById('create-passphrase-confirm').value = '';
    document.getElementById('create-error').textContent = '';
}

function showRestoreModal() {
    document.getElementById('modal-restore').classList.add('show');
    document.getElementById('restore-name-input').focus();
}

function hideRestoreModal() {
    document.getElementById('modal-restore').classList.remove('show');
    document.getElementById('restore-name-input').value = '';
    document.getElementById('restore-mnemonic').value = '';
    document.getElementById('restore-passphrase').value = '';
    document.getElementById('restore-passphrase-confirm').value = '';
    document.getElementById('restore-error').textContent = '';
}

function hideMnemonicBackup() {
    document.getElementById('modal-mnemonic-backup').classList.remove('show');
    pendingWallet = null;
    document.getElementById('create-passphrase-confirm').value = '';
    document.getElementById('create-error').textContent = '';
}

async function createWallet() {
    const name = document.getElementById('wallet-name-input').value.trim();
    const passphrase = document.getElementById('create-passphrase').value;
    const confirm = document.getElementById('create-passphrase-confirm').value;
    const errEl = document.getElementById('create-error');

    if (!validateWalletName(name)) {
        errEl.textContent = 'Wallet name must be 1-32 chars: letters, numbers, underscore, hyphen only';
        return;
    }
    if (passphrase.length < 8) {
        errEl.textContent = 'Passphrase must be at least 8 characters';
        return;
    }
    if (passphrase !== confirm) {
        errEl.textContent = 'Passphrases do not match';
        return;
    }

    const stored = loadStoredWallets();
    if (stored.some(w => w.name === name)) {
        errEl.textContent = 'Wallet name already exists';
        return;
    }

    try {
        // Generate seed in browser
        const seed = crypto.getRandomValues(new Uint8Array(32));
        const seedHex = Array.from(seed).map(b => b.toString(16).padStart(2, '0')).join('');

        // Derive address via node RPC
        const derived = await rpc('devnet_derive_address', { seed_hex: seedHex });
        const address = derived.address || `0x${derived.address_hex}`;

        // Convert seed to BIP39 mnemonic via node RPC
        const mnemonic = await bip39FromSeed(seedHex);

        // Show backup modal; defer storage until user confirms.
        pendingWallet = { name, address, seedHex, encrypted: await encryptSeed(seedHex, passphrase), passphrase };
        showMnemonicBackup(mnemonic);
    } catch (e) {
        errEl.textContent = 'Failed to create wallet: ' + e.message;
    }
}

let pendingWallet = null;

function showMnemonicBackup(mnemonic) {
    document.getElementById('mnemonic-display').textContent = mnemonic;
    document.getElementById('modal-mnemonic-backup').classList.add('active');
}

function hideMnemonicBackup() {
    document.getElementById('modal-mnemonic-backup').classList.remove('active');
}

function confirmMnemonicBackup() {
    if (!pendingWallet) return;
    const stored = loadStoredWallets();
    stored.push({ name: pendingWallet.name, address: pendingWallet.address, encrypted: pendingWallet.encrypted });
    saveStoredWallets(stored);
    wallets.push({ name: pendingWallet.name, address: pendingWallet.address, seedHex: pendingWallet.seedHex });
    sessionPassphrase = pendingWallet.passphrase;
    pendingWallet = null;
    hideMnemonicBackup();
    hideCreateModal();
    renderWallets();
    updateTotalBalance();
    updateSendDropdown();
    showToast(`Wallet created — seed phrase saved`);
}

async function restoreWalletFromMnemonic() {
    const name = document.getElementById('restore-name-input').value.trim();
    const phrase = document.getElementById('restore-mnemonic').value.trim().toLowerCase();
    const passphrase = document.getElementById('restore-passphrase').value;
    const confirm = document.getElementById('restore-passphrase-confirm').value;
    const errEl = document.getElementById('restore-error');

    if (!validateWalletName(name)) {
        errEl.textContent = 'Wallet name must be 1-32 chars: letters, numbers, underscore, hyphen only';
        return;
    }
    const words = phrase.split(/\s+/).filter(Boolean);
    if (words.length !== 24) {
        errEl.textContent = 'Mnemonic must be exactly 24 words';
        return;
    }
    if (passphrase.length < 8) {
        errEl.textContent = 'Passphrase must be at least 8 characters';
        return;
    }
    if (passphrase !== confirm) {
        errEl.textContent = 'Passphrases do not match';
        return;
    }

    const stored = loadStoredWallets();
    if (stored.some(w => w.name === name)) {
        errEl.textContent = 'Wallet name already exists';
        return;
    }

    try {
        const seedHex = await bip39ToSeed(phrase);
        const derived = await rpc('devnet_derive_address', { seed_hex: seedHex });
        const address = derived.address || `0x${derived.address_hex}`;
        const encrypted = await encryptSeed(seedHex, passphrase);
        stored.push({ name, address, encrypted });
        saveStoredWallets(stored);
        wallets.push({ name, address, seedHex });
        sessionPassphrase = passphrase;
        renderWallets();
        updateTotalBalance();
        updateSendDropdown();
        hideRestoreModal();
        showToast(`Wallet "${name}" restored`);
    } catch (e) {
        errEl.textContent = 'Restore failed: ' + e.message;
    }
}

// Send transaction
async function submitTransaction() {
    const fromName = document.getElementById('send-from').value;
    const to = document.getElementById('send-to').value.trim();
    const amount = parseFloat(document.getElementById('send-amount').value);

    if (!fromName || !to || !amount) {
        showToast('Please fill all fields', true);
        return;
    }

    const isValidAddr = /^zk1[0-9a-fA-F]{40}$/.test(to) || /^0x?[0-9a-fA-F]{40}$/.test(to) || /^[0-9a-fA-F]{40}$/.test(to);
    if (!isValidAddr) {
        showToast('Invalid recipient address', true);
        return;
    }

    const wallet = wallets.find(w => w.name === fromName);
    if (!wallet) {
        showToast('Wallet not found', true);
        return;
    }

    try {
        const ZEK_PER_ZKO = 1000000000000000000n;
        const [whole, fractional = ''] = String(amount).split('.');
        const paddedFraction = (fractional + '000000000000000000').slice(0, 18);
        const amountZek = (BigInt(whole) * ZEK_PER_ZKO + BigInt(paddedFraction)).toString();
        const feeZek = (BigInt(Math.round(selectedFee * 1000000000000000000))).toString();

        const result = await rpc('devnet_transfer', {
            from: wallet.address,
            to,
            amount_zek: amountZek,
            fee_zek: feeZek,
            privkey_hex: wallet.seedHex
        });

        showToast(`Sent ${amount} ZKO`);
        document.getElementById('send-to').value = '';
        document.getElementById('send-amount').value = '';
        updateSummary();
        await loadWallets();

        addActivity({
            type: 'send',
            amount,
            to,
            timestamp: new Date().toLocaleTimeString()
        });
    } catch (e) {
        showToast('Transaction failed: ' + e.message, true);
    }
}

// Receive modal
function showReceiveModal() {
    if (!currentWallet && wallets.length > 0) {
        currentWallet = wallets[0];
    }
    if (!currentWallet) {
        showToast('Create a wallet first', true);
        return;
    }
    
    document.getElementById('receive-address').textContent = currentWallet.address;
    document.getElementById('modal-receive').classList.add('show');
}

function hideReceiveModal() {
    document.getElementById('modal-receive').classList.remove('show');
}

function copyAddress() {
    const addr = document.getElementById('receive-address').textContent;
    navigator.clipboard.writeText(addr);
    showToast('Address copied');
}

// Chain info
async function loadChainInfo() {
    try {
        const info = await rpc('info');
        const tip = await rpc('tip');
        
        if (info) {
            document.getElementById('chain-network').textContent = info.network || 'devnet';
            document.getElementById('chain-validators').textContent = info.validators || '-';
        }
        if (tip) {
            document.getElementById('chain-height').textContent = tip.height || 0;
            document.getElementById('chain-root').textContent = tip.state_root ?
                `${tip.state_root.slice(0, 8)}...${tip.state_root.slice(-8)}` : '-';
        }
    } catch (e) {}
}

// Activity
function addActivity(item) {
    const list = document.getElementById('activity-list');
    
    if (list.querySelector('.empty-state')) {
        list.innerHTML = '';
    }
    
    const entry = document.createElement('div');
    entry.className = 'wallet-item';
    entry.innerHTML = `
        <div class="wallet-item-info">
            <div class="wallet-item-name">${item.type === 'send' ? 'Sent ZKO' : 'Received ZKO'}</div>
            <div class="wallet-item-address">${item.timestamp}</div>
        </div>
        <div class="wallet-item-balance ${item.type === 'send' ? 'balance-negative' : 'balance-positive'}">
            ${item.type === 'send' ? '-' : '+'}${item.amount} ZKO
        </div>
    `;
    
    list.insertBefore(entry, list.firstChild);
}

// Toast
function showToast(message, isError = false) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.style.background = isError ? 'var(--danger)' : 'var(--accent)';
    toast.classList.add('show');
    
    setTimeout(() => toast.classList.remove('show'), 3000);
}
