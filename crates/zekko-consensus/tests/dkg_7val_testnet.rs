//! Integration test: 7 validators complete DKG ceremony.
//!
//! Uses the synchronous DkgParticipant API (no async channels needed).

use std::time::Instant;
use zekko_crypto::dkg::{DkgParticipant, DkgPhase, Scalar};

#[test]
fn dkg_7_validators_complete_in_5s() {
    let start = Instant::now();

    let n = 7u32;
    let t = 5u32;

    // Create 7 participants.
    let mut participants: Vec<DkgParticipant> = (1..=n)
        .map(|i| DkgParticipant::new(i, n, t).expect("valid DKG params"))
        .collect();

    // Phase 1: each dealer generates deals.
    let all_deals: Vec<_> = participants.iter_mut().map(|p| p.generate_deals()).collect();

    // Phase 2: each participant receives deals from all other dealers.
    let mut all_responses = Vec::new();
    for p in participants.iter_mut() {
        let mut responses = Vec::new();
        for deals in &all_deals {
            for deal in deals {
                if deal.recipient_index == p.state.my_index {
                    responses.push(p.receive_deal(deal));
                }
            }
        }
        all_responses.push(responses);
    }

    // Phase 3: process all responses.
    let flat_responses: Vec<_> = all_responses.into_iter().flatten().collect();
    for p in participants.iter_mut() {
        p.process_responses(&flat_responses);
    }

    // Phase 4: finalize.
    for p in participants.iter_mut() {
        p.finalize();
    }

    // Assert: all 7 reach DkgState::Finalized.
    for (i, p) in participants.iter().enumerate() {
        assert_eq!(
            p.state.phase,
            DkgPhase::Finalized,
            "Participant {} did not reach Finalized state",
            i + 1
        );
    }

    // Assert: all 7 derive the SAME group public key.
    let first_group_pk = participants[0].state.group_public_key;
    for (i, p) in participants.iter().enumerate() {
        assert_eq!(
            p.state.group_public_key, first_group_pk,
            "Participant {} has different group PK",
            i + 1
        );
    }

    // Assert: total wall-clock < 5 seconds.
    let elapsed = start.elapsed();
    assert!(
        elapsed.as_secs() < 5,
        "DKG ceremony took {} seconds, expected < 5s",
        elapsed.as_secs()
    );

    // Assert: each participant holds a unique secret share.
    let secret_shares: Vec<Scalar> = participants.iter().map(|p| p.state.secret_share).collect();
    for i in 0..secret_shares.len() {
        for j in (i + 1)..secret_shares.len() {
            assert_ne!(
                secret_shares[i], secret_shares[j],
                "Participants {} and {} have identical secret shares",
                i + 1,
                j + 1
            );
        }
    }

    println!("DKG 7-validator ceremony completed in {:?}", elapsed);
}
