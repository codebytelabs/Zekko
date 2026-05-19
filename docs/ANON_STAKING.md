# Anonymous Staking (R9)

## Overview

Anonymous staking enables validators to stake from shielded balances and vote with stake-weight in zero-knowledge, while the chain still computes BFT quorum correctly without revealing individual validator stakes.

## Motivation

Currently stake-weight is public. Validators reveal their stake size. For institutional validators (banks, funds), this is a non-starter. Anonymous staking addresses this privacy concern by:

1. Allowing validators to stake from shielded ZKO balances
2. Proving ownership of shielded stake in zero-knowledge
3. Voting with stake-weight without revealing individual amounts
4. Maintaining correct BFT quorum computation

## Architecture

### Components

1. **StakeCredential** (`crates/zekko-consensus/src/anon_stake.rs`)
   - Validator address (public, for slashing only)
   - Commitment to shielded stake amount
   - Zero-knowledge proof of stake ownership
   - Encrypted stake amount

2. **AnonymousVote** (`crates/zekko-consensus/src/anon_stake.rs`)
   - BFT round information (height, round, step, block_hash)
   - Stake credential proving voting power
   - Anonymous signature

3. **AnonymousVoteAggregation** (`crates/zekko-consensus/src/anon_stake.rs`)
   - Aggregated votes for a BFT round
   - Total voting power
   - Merkle root of vote credentials
   - Aggregate proof attesting to all votes

4. **AnonStakeManager** (`crates/zekko-consensus/src/anon_stake.rs`)
   - Registers anonymous stakes
   - Verifies anonymous votes
   - Aggregates anonymous votes
   - Tracks total voting power

5. **StakeAir** (`crates/zekko-shielded/src/air/stake_air.rs`)
   - AIR for proving ownership of shielded ZKO
   - Generates ZK proofs of stake ownership
   - Verifies stake ownership proofs

6. **Ledger Integration** (`crates/zekko-ledger/src/lib.rs`)
   - `Ledger::register_anonymous_stake()` - Register anonymous stake commitment
   - `Ledger::anonymous_stake_commitment()` - Get total commitment
   - `Ledger::anonymous_voting_power()` - Get total voting power

## Workflow

### 1. Validator Stakes Anonymously

```rust
// Validator creates a shielded note with stake amount
let note = Note::from_secret(&secret, validator_address, height);
let note_commitment = note.commitment;

// Generate ZK proof of ownership
let air = StakeAir::new();
let statement = StakeStatement {
    validator: validator_address.0,
    note_commitment,
    min_stake: 1000,
};
let witness = StakeWitness {
    note: note.serialize(),
    merkle_proof: tree.path(height),
    nullifier: note.nullifier(&secret),
    amount_commitment: pedersen_commit(amount, &blinding),
    randomness: blinding,
};
let proof = air.prove(&statement, &witness)?;

// Register with ledger
let credential = StakeCredential {
    validator: validator_address,
    stake_commitment: note_commitment,
    proof: proof.proof,
    encrypted_amount: encrypt(amount),
};
let total_power = ledger.register_anonymous_stake(
    credential.stake_commitment,
    amount,
)?;
```

### 2. Validator Votes Anonymously

```rust
// Create anonymous vote
let vote = AnonymousVote {
    height: block_height,
    round: round,
    step: step,
    block_hash: block_hash,
    credential: credential.clone(),
    signature: sign_anonymously(&vote, &secret),
};

// Verify vote
let manager = AnonStakeManager::new();
let valid = manager.verify_vote(&vote)?;
```

### 3. BFT Aggregates Anonymous Votes

```rust
// Aggregate votes for a round
let votes = vec![vote1, vote2, vote3];
let agg = manager.aggregate_votes(votes)?;

// Verify aggregation
let valid = manager.verify_aggregation(&agg)?;

// Use total power for quorum computation
if agg.total_power >= (2 * total_stake / 3) {
    // Quorum reached
}
```

## Slashing

Slashing still works with anonymous staking:
- The slash proof reveals the validator's commitment, not their balance
- The commitment can be used to identify the validator without revealing stake amount
- Slashing removes the anonymous stake from the voting power total

## Security Properties

1. **Privacy**: Individual stake amounts remain hidden
2. **Correctness**: Total voting power is correctly computed
3. **Accountability**: Validators can still be slashed for misbehavior
4. **Non-linkability**: Votes cannot be linked to specific validators

## Performance

Current implementation uses stub proofs. Target performance:
- Proof generation: < 1s for stake ownership proof
- Proof verification: < 100ms
- Vote aggregation: < 500ms for 1000 votes
- Aggregation verification: < 200ms

## Future Work

1. **Real ZK Proofs**: Replace stub proofs with actual STARK proofs
2. **Recursive Aggregation**: Implement recursive proof aggregation for scalable vote aggregation
3. **Optimized Merkle Trees**: Use efficient accumulator for commitment updates
4. **Batch Registration**: Support batch registration of anonymous stakes

## References

- [GRAND_PLAN2.md - R9](../GRAND_PLAN2.md#r9---anonymous-staking)
- [Shielded Transactions](../SHIELDED.md)
- [BFT Consensus](../CONSENSUS.md)
