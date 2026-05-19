// Popup script for Zekko Wallet Extension

document.addEventListener('DOMContentLoaded', async () => {
    // Load wallet state from storage
    const state = await loadState();
    
    // Update UI with current state
    updateBalance(state.balance);
    updateAddress(state.address);
    
    // Setup button handlers
    document.getElementById('sendBtn').addEventListener('click', handleSend);
    document.getElementById('receiveBtn').addEventListener('click', handleReceive);
    document.getElementById('shieldedBtn').addEventListener('click', handleShielded);
    document.getElementById('historyBtn').addEventListener('click', handleHistory);
});

async function loadState() {
    return new Promise((resolve) => {
        chrome.storage.local.get(['balance', 'address', 'network'], (result) => {
            resolve({
                balance: result.balance || '0.00',
                address: result.address || generateAddress(),
                network: result.network || 'testnet'
            });
        });
    });
}

function updateBalance(balance) {
    document.querySelector('.balance-amount').textContent = `${balance} ZKO`;
}

function updateAddress(address) {
    const shortAddress = address.slice(0, 6) + '...' + address.slice(-4);
    document.getElementById('address').textContent = shortAddress;
}

function generateAddress() {
    // Generate a random address (placeholder)
    const chars = '0123456789abcdef';
    let address = '0x';
    for (let i = 0; i < 40; i++) {
        address += chars[Math.floor(Math.random() * chars.length)];
    }
    return address;
}

async function handleSend() {
    // Open send modal
    alert('Send functionality - to be implemented');
}

async function handleReceive() {
    // Copy address to clipboard
    const state = await loadState();
    await navigator.clipboard.writeText(state.address);
    alert('Address copied to clipboard!');
}

async function handleShielded() {
    // Open shielded transaction interface
    alert('Shielded transactions - to be implemented');
}

async function handleHistory() {
    // Open transaction history
    alert('Transaction history - to be implemented');
}
