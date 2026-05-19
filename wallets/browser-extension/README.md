# Zekko Browser Extension Wallet

A browser extension wallet for interacting with the Zekko blockchain.

## Features

- **Account Management:** Generate and manage Zekko accounts
- **Transaction Signing:** Sign regular and shielded transactions
- **Balance Display:** View ZKO balance in real-time
- **Network Selection:** Switch between testnet and mainnet
- **dApp Integration:** Connect to web3 applications
- **Shielded Transactions:** Support for privacy-preserving transactions

## Installation

### Development

1. Clone the repository
2. Navigate to `wallets/browser-extension`
3. Load unpacked extension in Chrome/Edge:
   - Open `chrome://extensions/`
   - Enable Developer Mode
   - Click "Load unpacked"
   - Select this directory

### Production

- Submit to Chrome Web Store
- Submit to Firefox Add-ons
- Submit to Edge Add-ons

## Architecture

### Components

- `manifest.json`: Extension configuration
- `background.js`: Service worker for wallet operations
- `popup.html`: Main wallet UI
- `popup.js`: Popup logic
- `content.js`: Web3 provider injection
- `injected.js`: (Future) Additional dApp integration

### Data Flow

```
dApp -> content.js -> background.js -> Zekko Network
         ↓
    window.zekko
```

## API

### dApp Integration

dApps can interact with the wallet via `window.zekko`:

```javascript
// Get address
const address = await window.zekko.getAddress();

// Get balance
const balance = await window.zekko.getBalance();

// Send transaction
const txHash = await window.zekko.sendTransaction({
    to: '0x...',
    amount: 1000,
    gas: 21000
});

// Shielded transaction
const shieldedTx = await window.zekko.shieldedTransaction({
    to: '0x...',
    amount: 1000,
    note: '...'
});
```

### Event Listeners

```javascript
// Listen for account changes
window.addEventListener('zekko#accountsChanged', (accounts) => {
    console.log('Account changed:', accounts);
});

// Listen for network changes
window.addEventListener('zekko#networkChanged', (network) => {
    console.log('Network changed:', network);
});
```

## Security

- Private keys stored in chrome.storage.local (encrypted)
- Password protection for sensitive operations
- Transaction confirmation dialogs
- Phishing protection (domain verification)

## Development Roadmap

- [ ] Full encryption for private keys
- [ ] Multi-account support
- [ ] Hardware wallet integration (Ledger, Trezor)
- [ ] Token support (ERC-20 style)
- [ ] NFT support
- [ ] DApp browser
- [ ] Transaction history UI
- [ ] Shielded transaction UI
- [ ] Settings page

## Testing

```bash
# Run extension in development mode
cd wallets/browser-extension
# Load in Chrome with developer mode
```

## License

MIT
