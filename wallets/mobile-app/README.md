# Zekko Mobile Wallet

A React Native mobile wallet for interacting with the Zekko blockchain on iOS and Android.

## Features

- **Account Management:** Generate and manage Zekko accounts
- **Biometric Security:** Face ID / Touch ID / Fingerprint authentication
- **Transaction Signing:** Sign regular and shielded transactions
- **QR Code Support:** Scan and generate QR codes for addresses
- **Balance Display:** Real-time ZKO balance updates
- **Transaction History:** View past transactions
- **Network Selection:** Switch between testnet and mainnet
- **Shielded Transactions:** Support for privacy-preserving transactions

## Installation

### Prerequisites

- Node.js >= 16
- React Native CLI
- Android Studio (for Android)
- Xcode (for iOS)

### Setup

```bash
cd wallets/mobile-app
npm install
```

### Running on iOS

```bash
cd ios
pod install
cd ..
npm run ios
```

### Running on Android

```bash
npm run android
```

## Architecture

### Components

- `App.tsx`: Main application component with navigation
- `src/`: Source code (to be organized)
  - `screens/`: Screen components
  - `components/`: Reusable components
  - `services/`: API and wallet services
  - `utils/`: Utility functions
  - `types/`: TypeScript type definitions

### Navigation

Uses React Navigation with stack navigation:
- Home (Main wallet view)
- Send (Send ZKO)
- Receive (Receive ZKO with QR code)
- Shielded (Shielded transactions)
- History (Transaction history)

### Security

- Private keys stored in secure keychain
- Biometric authentication for sensitive operations
- Transaction confirmation screens
- Encrypted local storage

## API

### Wallet Service

```typescript
import { WalletService } from './services/wallet';

const wallet = new WalletService();

// Generate or load wallet
await wallet.initialize();

// Get address
const address = wallet.getAddress();

// Get balance
const balance = await wallet.getBalance();

// Send transaction
const txHash = await wallet.sendTransaction({
  to: '0x...',
  amount: 1000
});

// Shielded transaction
const shieldedTx = await wallet.shieldedTransaction({
  to: '0x...',
  amount: 1000
});
```

## Development Roadmap

- [ ] TypeScript conversion
- [ ] Proper wallet key management
- [ ] Biometric authentication
- [ ] QR code scanning
- [ ] Push notifications
- [ ] Multi-account support
- [ ] Hardware wallet integration
- [ ] Token support
- [ ] NFT gallery
- [ ] DeFi integration
- [ ] Settings page

## Testing

```bash
# Run tests
npm test

# Run linter
npm run lint
```

## Building for Production

### iOS

```bash
cd ios
xcodebuild -workspace ZekkoWallet.xcworkspace -scheme ZekkoWallet -configuration Release
```

### Android

```bash
cd android
./gradlew assembleRelease
```

## License

MIT
