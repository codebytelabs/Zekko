# DKG Protocol Specification

## Overview

This document specifies the distributed key generation (DKG) protocol used by Zekko for threshold encryption. The protocol is based on Pedersen-style DKG over a 256-bit prime field, adapted for gossip-based communication over libp2p.

## State Machine

```
   ┌──────┐   recv all deals     ┌──────────┐
   │ INIT │ ──────────────────→ │ DEALING  │
   └──────┘                      └────┬─────┘
                                      │ recv responses (t+1 within T1)
                                      ▼
                                 ┌──────────┐
                                 │ AWAITING │
                                 └────┬─────┘
                                      │ no justifications needed
                                      ▼
                                 ┌──────────┐
                                 │FINALIZED │
                                 └──────────┘
   timeouts → COMPLAINING → JUSTIFYING → FINALIZED (excluding bad dealer)
```

## Protocol Phases

### Phase 1: DEALING
- **Timeout**: T1 = 2 seconds
- **Action**: Each dealer generates a random secret polynomial of degree `t-1` and broadcasts encrypted shares to all other validators.
- **Message**: `DkgDeal` containing:
  - `dealer_index`: Dealer's validator index (1-based)
  - `recipient_index`: Recipient's validator index (1-based)
  - `share`: Encrypted share value
  - `commitment`: Public commitment to dealer's polynomial

### Phase 2: AWAITING RESPONSES
- **Timeout**: T2 = 1 second
- **Action**: Each recipient verifies received shares and broadcasts responses (approval or complaint).
- **Message**: `DkgResponse` containing:
  - `dealer_index`: Dealer being responded to
  - `responder_index`: Responder's validator index
  - `valid`: Whether the share was valid
  - `revealed_share`: If complaint, the revealed share for public adjudication

### Phase 3: COMPLAINING (if needed)
- **Timeout**: T3 = 1 second
- **Action**: Bad dealers are disqualified if > t complaints received.
- **Message**: `DkgJustification` containing:
  - `dealer_index`: Accused dealer
  - `accuser_index`: Accuser
  - `share`: Actual share sent
  - `revealed_coeffs`: Polynomial coefficients for adjudication

### Phase 4: FINALIZED
- **Action**: Combine all valid shares into secret share, compute group public key.
- **Result**: All honest validators agree on the same group public key.

## Timeouts

| Phase | Timeout | Purpose |
|-------|---------|---------|
| DEALING | 2s | Receive all deals from n-1 dealers |
| AWAITING RESPONSES | 1s | Receive t+1 responses |
| COMPLAINING | 1s | Receive justifications from accused dealers |
| JUSTIFYING | 1s | Complete adjudication |

## Gossip Topics

| Topic | Message Type | Purpose |
|-------|--------------|---------|
| `dkg-deals` | `DkgDeal` | Phase 1: Share distribution |
| `dkg-responses` | `DkgResponse` | Phase 2: Complaint/approval |
| `dkg-justifications` | `DkgJustification` | Phase 3: Dealer defense |

## Error Handling

### Timeout Handling
- If DEALING times out with < n-1 deals, proceed with received deals (offline nodes excluded)
- If AWAITING times out with < t+1 responses, proceed with received responses
- If COMPLAINING times out, finalize excluding accused dealers

### Malicious Dealer Handling
- A dealer is disqualified if > t complaints are received
- Disqualified dealers' shares are excluded from the final group key
- The ceremony can complete with as few as t+1 honest dealers

## Acceptance Criteria

- [ ] 7-validator testnet completes DKG in < 5s
- [ ] 6 of 7 online completes in < 8s (excludes offline node)
- [ ] Malicious deal triggers complaint + justification
- [ ] All honest validators derive identical group public key
- [ ] Re-DKG on validator set change works correctly

## Implementation Notes

- The protocol is implemented in `crates/zekko-p2p/src/dkg_protocol.rs`
- The async state machine handles message routing and timeout enforcement
- The orchestrator in `crates/zekko-node/src/dkg_runner.rs` triggers DKG on validator set changes
- Threshold encryption defaults to `BlsThresholdCommittee` in mempool
