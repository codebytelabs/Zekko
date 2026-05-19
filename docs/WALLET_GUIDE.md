# Zekko Wallet Guide

## Setup

### Browser Extension

1. Download from Chrome Web Store (search "Zekko Wallet")
2. Click "Create New Wallet"
3. Write down 24-word recovery phrase
4. Confirm phrase order
5. Wallet ready

### MetaMask Snap

1. Visit https://wallet.zekko.dev
2. Click "Connect MetaMask"
3. Install Zekko Snap
4. Use companion site for transactions

## Usage

### Receive ZKO

1. Click "Receive" tab
2. Copy zk1... address (e.g., `zk1abcdef...`)
3. Share with sender

### Send ZKO

1. Click "Send" tab
2. Enter recipient zk1... address
3. Enter amount
4. Confirm fee (minimum 0.001 ZKO)
5. Sign with password

### Shielded Transactions

1. Click "Shield" tab
2. Select UTXOs to shield
3. Generate proof (takes ~2s)
4. Send shielded transaction

## Recovery

### From Seed Phrase

1. Click "Import Wallet"
2. Enter 24-word phrase
3. Set new password

### From Private Key

⚠️ **Not recommended** — use seed phrase instead.

## Security

- **Never share seed phrase**
- **Never share private key**
- **Verify addresses** before sending
- **Use shielded transactions** for privacy

## Troubleshooting

**Balance not showing**: Check RPC connection (Settings → Network)
**Transaction stuck**: Increase fee (minimum 0.001 ZKO)
**Snap not working**: Reinstall from companion site
