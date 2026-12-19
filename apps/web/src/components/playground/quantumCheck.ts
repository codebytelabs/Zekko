// SPDX-License-Identifier: MIT OR Apache-2.0
export type ExposureTier = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface ExposureAssessment {
  input: string;
  chain: string;
  format: string;
  tier: ExposureTier;
  pubkeyExposedOnFunding: boolean;
  summary: string;
  remediation: string;
}

const HEX_RE = /^[0-9a-fA-F]+$/;
const BASE58_ALPHABET =
  '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;
const BECH32_RE = /^[qpzry9x8gf2tvdw0s3jn54khce6mua7l]+$/;

const COSMOS_PREFIXES: { prefix: string; chain: string }[] = [
  { prefix: 'cosmos1', chain: 'Cosmos Hub (Cosmos)' },
  { prefix: 'osmo1', chain: 'Osmosis (Cosmos)' },
  { prefix: 'celestia1', chain: 'Celestia (Cosmos)' },
  { prefix: 'inj1', chain: 'Injective (Cosmos)' },
  { prefix: 'sei1', chain: 'Sei (Cosmos)' },
];

export function decodeBase58(input: string): Uint8Array | null {
  if (!input || !BASE58_RE.test(input)) return null;
  const digits: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (!ch) return null;
    let carry = BASE58_ALPHABET.indexOf(ch);
    if (carry < 0) return null;
    for (let j = 0; j < digits.length; j++) {
      carry += (digits[j] ?? 0) * 58;
      digits[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      digits.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let leadingZeros = 0;
  for (let i = 0; i < input.length && input[i] === '1'; i++) {
    leadingZeros++;
  }
  const out = new Uint8Array(leadingZeros + digits.length);
  for (let i = 0; i < digits.length; i++) {
    out[leadingZeros + i] = digits[digits.length - 1 - i] ?? 0;
  }
  return out;
}

export function classifyAddressOrKey(
  raw: string
): ExposureAssessment | { error: string } {
  const input = raw.trim();
  if (!input) {
    return {
      error:
        'Enter a Bitcoin, Ethereum, Solana, Cosmos, or Zekko address, or a raw hex public key.',
    };
  }

  // Raw secp256k1 uncompressed (04 + 64B = 130 hex) or compressed (02/03 + 32B = 66 hex)
  if (
    ((input.startsWith('04') && input.length === 130) ||
      ((input.startsWith('02') || input.startsWith('03')) &&
        input.length === 66)) &&
    HEX_RE.test(input)
  ) {
    const isUncompressed = input.startsWith('04');
    return {
      input,
      chain: 'Bitcoin / EVM (secp256k1)',
      format: isUncompressed
        ? 'Raw Uncompressed secp256k1 Public Key (65 B)'
        : 'Raw Compressed secp256k1 Public Key (33 B)',
      tier: 'CRITICAL',
      pubkeyExposedOnFunding: true,
      summary:
        "Public key is directly exposed with zero hash shielding. A cryptographically relevant quantum computer running Shor's algorithm can derive the private key directly from this public key.",
      remediation:
        'Rotate to a dual-curve hybrid key (HybridSecp256k1MlDsa65) via @zekko/pq-sdk and eliminate bare pubkey scripts (P2PK).',
    };
  }

  // Ethereum 0x...
  if (
    input.startsWith('0x') &&
    input.length === 42 &&
    HEX_RE.test(input.slice(2))
  ) {
    return {
      input,
      chain: 'Ethereum / EVM',
      format: '20-byte Keccak-256 Address (EOA or Contract)',
      tier: 'HIGH',
      pubkeyExposedOnFunding: false,
      summary:
        'EOA addresses are hash-shielded only until their first outgoing transaction, after which ECDSA ecrecover permanently exposes the 64-byte secp256k1 public key on-chain.',
      remediation:
        'Pair custody approvals with HybridSecp256k1MlDsa65 off-chain co-signing or ERC-4337/EIP-7702 PQ session validation; audit repos with zekko-scan.',
    };
  }

  const lower = input.toLowerCase();

  // Bitcoin Taproot bc1p...
  if (
    lower.startsWith('bc1p') &&
    lower.length >= 42 &&
    lower.length <= 62 &&
    BECH32_RE.test(lower.slice(4))
  ) {
    return {
      input,
      chain: 'Bitcoin',
      format: 'Bech32m Taproot (P2TR, SegWit v1)',
      tier: 'CRITICAL',
      pubkeyExposedOnFunding: true,
      summary:
        'P2TR output scriptPubKey embeds the 32-byte tweaked secp256k1 x-only public key directly on-chain at funding time; no spend is required to expose it.',
      remediation:
        'Avoid long-term cold storage in unshielded P2TR outputs; migrate custody authorization to ML-DSA-65 hybrid quorums.',
    };
  }

  // Bitcoin SegWit v0 bc1q...
  if (
    lower.startsWith('bc1q') &&
    (lower.length === 42 || lower.length === 62) &&
    BECH32_RE.test(lower.slice(4))
  ) {
    return {
      input,
      chain: 'Bitcoin',
      format:
        lower.length === 42
          ? 'Bech32 P2WPKH (SegWit v0)'
          : 'Bech32 P2WSH (SegWit v0)',
      tier: 'HIGH',
      pubkeyExposedOnFunding: false,
      summary:
        'Protected by HASH160/SHA-256 until spent, but spending reveals the secp256k1 public key in the witness, creating exposure to mempool front-running and address reuse.',
      remediation:
        'Never reuse addresses. Migrate high-value custody to dual-curve hybrid signing (secp256k1 + ML-DSA-65).',
    };
  }

  // Cosmos ecosystem Bech32 (cosmos1..., osmo1..., celestia1..., inj1..., sei1...)
  for (const entry of COSMOS_PREFIXES) {
    if (
      lower.startsWith(entry.prefix) &&
      lower.length >= 39 &&
      lower.length <= 65 &&
      BECH32_RE.test(lower.slice(entry.prefix.length))
    ) {
      return {
        input,
        chain: entry.chain,
        format: 'Bech32 secp256k1 Address',
        tier: 'HIGH',
        pubkeyExposedOnFunding: false,
        summary:
          'Hash-shielded only until the first outgoing transaction, after which Cosmos Tx auth_info permanently exposes the compressed secp256k1 public key on-chain.',
        remediation:
          'Upgrade custody and validator co-signing to HybridSecp256k1MlDsa65 via @zekko/pq-sdk.',
      };
    }
  }

  // Zekko zk1... Bech32m
  if (
    lower.startsWith('zk1') &&
    lower.length >= 14 &&
    BECH32_RE.test(lower.slice(3))
  ) {
    return {
      input,
      chain: 'Zekko PQ',
      format: 'Bech32m Zekko Post-Quantum Address',
      tier: 'LOW',
      pubkeyExposedOnFunding: false,
      summary:
        "Bound to a NIST FIPS 204 ML-DSA-65 / Dual-Curve Hybrid key ID. Resistant to Shor's algorithm.",
      remediation:
        'No action required. Periodically verify CBOM compliance with zekko-scan.',
    };
  }

  // Base58 disambiguation: BTC P2PKH/P2SH (25 decoded bytes) vs Solana Ed25519 (32 decoded bytes)
  if (BASE58_RE.test(input)) {
    const decoded = decodeBase58(input);
    if (decoded) {
      if (
        (input.startsWith('1') || input.startsWith('3')) &&
        decoded.length === 25
      ) {
        const isP2pkh = input.startsWith('1');
        return {
          input,
          chain: 'Bitcoin',
          format: isP2pkh
            ? 'Legacy Base58 P2PKH (25 B)'
            : 'Base58 P2SH (25 B)',
          tier: 'HIGH',
          pubkeyExposedOnFunding: false,
          summary:
            'HASH160 shields the public key only until first spend. Any spent or reused output permanently exposes the secp256k1 key on-chain.',
          remediation:
            'Sweep UTXOs on single use and transition custody policies to post-quantum hybrid signatures.',
        };
      }

      if (decoded.length === 32 && input.length >= 32 && input.length <= 44) {
        return {
          input,
          chain: 'Solana',
          format: 'Base58 Ed25519 Public Key (32 B)',
          tier: 'HIGH',
          pubkeyExposedOnFunding: true,
          summary:
            "Solana account addresses are raw 32-byte Ed25519 public keys with no hash shielding, immediately exposed on-chain at funding time to Shor's algorithm.",
          remediation:
            'Pair Solana custody approvals with HybridEd25519MlDsa65 via @zekko/pq-sdk for post-quantum authorization.',
        };
      }
    }
  }

  return {
    error:
      'Unrecognized format. Supported: BTC (1..., 3..., bc1q..., bc1p...), raw secp256k1 hex (02.../03.../04...), ETH (0x...), Solana (Base58 32B), Cosmos (cosmos1..., osmo1..., celestia1..., inj1..., sei1...), or Zekko (zk1...).',
  };
}
