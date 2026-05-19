//! Integration test: 6 of 7 online; ceremony completes excluding offline node.

use std::time::Instant;
use zekko_crypto::dkg::{DkgParticipant, DkgPhase};

#[test]
fn dkg_6_of_7_completes_excluding_offline() {
    let start = Instant::now();

    let n = 7u32;
    let t = 5u32;
    let offline_index = 6u32; // Participant #6 is offline (skipped)

    // Create all 7 participants, but we'll only run 6 through the ceremony.
    let mut participants: Vec<DkgParticipant> = (1..=n)
        .map(|i| DkgParticipant::new(i, n, t).expect("valid DKG params"))
        .collect();

    // Phase 1: only online participants generate deals.
    let all_deals: Vec<_> = participants
        .iter_mut()
        .filter(|p| p.state.my_index != offline_index)
        .map(|p| p.generate_deals())
        .collect();

    // Phase 2: online participants receive deals from each other (skip offline sender).
    let mut all_responses = Vec::new();
    for p in participants.iter_mut() {
        if p.state.my_index == offline_index {
            continue;
        }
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

    // Phase 3: process responses.
    let flat: Vec<_> = all_responses.into_iter().flatten().collect();
    for p in participants.iter_mut() {
        if p.state.my_index != offline_index {
            p.process_responses(&flat);
        }
    }

    // Phase 4: finalize online participants.
    for p in participants.iter_mut() {
        if p.state.my_index != offline_index {
            p.finalize();
        }
    }

    // Assert: 6 nodes reach Finalized.
    for p in participants.iter().filter(|p| p.state.my_index != offline_index) {
        assert_eq!(
            p.state.phase,
            DkgPhase::Finalized,
            "Participant {} did not reach Finalized state",
            p.state.my_index
        );
    }

    // Assert: offline node is NOT Finalized.
    let offline_p = participants
        .iter()
        .find(|p| p.state.my_index == offline_index)
        .unwrap();
    assert_ne!(
        offline_p.state.phase,
        DkgPhase::Finalized,
        "Offline participant should not be Finalized"
    );

    // Assert: all online participants agree on group public key.
    let online: Vec<_> = participants
        .iter()
        .filter(|p| p.state.my_index != offline_index)
        .collect();
    let first_pk = online[0].state.group_public_key;
    for p in &online {
        assert_eq!(
            p.state.group_public_key, first_pk,
            "Participant {} has different group PK",
            p.state.my_index
        );
    }

    let elapsed = start.elapsed();
    assert!(
        elapsed.as_secs() < 8,
        "DKG ceremony took {} seconds, expected < 8s",
        elapsed.as_secs()
    );

    println!("DKG 6-of-7 ceremony completed in {:?}", elapsed);
}
