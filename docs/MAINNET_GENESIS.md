# Mainnet Genesis Plan (R17)

## Overview

This document outlines the plan for Zekko mainnet genesis, including validator onboarding, initial distribution, and launch procedures.

## Genesis Parameters

### Block 0 Configuration

- **Genesis Timestamp:** TBD (based on launch date)
- **Initial Difficulty:** 1.0
- **Block Reward:** 500,000 ZKO
- **Halving Interval:** 210,000 blocks
- **Max Supply:** 21T ZKO
- **Initial Validators:** 30 minimum

### Initial Distribution

| Category | Amount (ZKO) | Percentage | Lockup |
|----------|--------------|------------|--------|
| Team & Advisors | 1.05T | 5% | 2 year vesting |
| Foundation | 2.1T | 10% | 1 year lockup |
| Early Investors | 2.1T | 10% | 6 month lockup |
| Community & Ecosystem | 4.2T | 20% | No lockup |
| Validator Rewards | 10.5T | 50% | Emitted over time |
| Treasury | 1.05T | 5% | 4 year vesting |

## Validator Onboarding

### Minimum Requirements

- **Stake:** 10,000 ZKO minimum
- **Hardware:** 16 cores, 32GB RAM, 1TB NVMe SSD
- **Network:** 1 Gbps symmetric
- **Uptime:** 99.9% required
- **Security:** Key management best practices

### Onboarding Process

1. **Application**
   - Submit validator application
   - Provide KYC/AML documentation
   - Technical assessment

2. **Testnet Participation**
   - Run testnet validator for 4 weeks
   - Achieve 99% uptime
   - Participate in governance

3. **Mainnet Registration**
   - Submit stake transaction
   - Generate validator keys
   - Register with genesis config

4. **Genesis Inclusion**
   - Validator address added to genesis block
   - Initial stake locked
   - Voting power assigned

### Initial Validator Set

**Target:** 30-100 validators at genesis

**Distribution:**
- Institutional validators: 40%
- Community validators: 40%
- Foundation validators: 20%

## Genesis Block Structure

```json
{
  "version": 1,
  "timestamp": 1234567890,
  "parent_hash": "0x0000...0000",
  "state_root": "0x...",
  "validators": [
    {
      "address": "0x...",
      "stake": 10000,
      "pubkey": "0x..."
    }
  ],
  "initial_balances": {
    "0x...": 1000000
  }
}
```

## Launch Sequence

### Pre-Launch (T-30 days)

- [ ] Complete security audit
- [ ] Finalize validator set
- [ ] Distribute genesis configuration
- [ ] Publish genesis block hash
- [ ] Prepare emergency halt mechanism

### Launch Day (T-0)

1. **Announcement** (09:00 UTC)
   - Publish genesis block
   - Announce validator list
   - Open explorer

2. **Validator Start** (10:00 UTC)
   - Validators start nodes
   - Connect to peers
   - Begin block production

3. **Network Monitoring** (10:00-18:00 UTC)
   - Monitor block production
   - Track validator participation
   - Check for forks

4. **Exchange Listing** (T+7 days)
   - First exchange listings
   - Liquidity provision
   - Trading begins

### Post-Launch (T+30 days)

- [ ] Monitor network stability
- [ ] Onboard additional validators
- [ ] Address any issues
- [ ] Begin governance

## Security Considerations

### Pre-Launch

- Third-party security audit (2 firms)
- Bug bounty program launch
- Incident response plan
- Emergency halt mechanism

### Launch Day

- Multi-signature controls
- Time-locked upgrades
- Monitoring team on standby
- Communication channels active

### Post-Launch

- 24/7 monitoring
- Regular security updates
- Ongoing audit
- Community reporting

## Contingency Plans

### Chain Split

If a chain split occurs:
1. Identify longest valid chain
2. Coordinate with validators
3. Publish official chain choice
4. Provide guidance to users

### Critical Bug

If a critical bug is discovered:
1. Halt block production via governance
2. Deploy fix
3. Coordinate validator upgrade
4. Resume operations

### Validator Failure

If > 1/3 validators fail:
1. Onboard backup validators
2. Adjust governance parameters
3. Diversify validator set
4. Improve monitoring

## Success Metrics

### 30 Days Post-Launch

- 30+ active validators
- 99.9% uptime
- No critical bugs
- 10,000+ transactions
- 5+ exchange listings

### 90 Days Post-Launch

- 100+ active validators
- DeFi protocols launched
- 100,000+ transactions
- 10+ exchange listings
- TVL > $10M

## Emergency Contacts

- Technical Lead: [contact]
- Security Lead: [contact]
- Community Manager: [contact]
- Legal Counsel: [contact]

## References

- [GRAND_PLAN2.md - R17](../GRAND_PLAN2.md#r17---mainnet-genesis)
- [Security Audit Plan](./SECURITY_AUDIT.md)
- [Testnet Results](./TESTNET_RESULTS.md)
