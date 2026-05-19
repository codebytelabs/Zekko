# Public Testnet Plan (R15)

## Overview

This document outlines the public testnet launch for Zekko, including validator onboarding, testing phases, and success criteria.

## Testnet Goals

1. **Validate Protocol:** Prove consensus, shielded transactions, and staking work at scale
2. **Community Building:** Onboard developers and users
3. **Stress Testing:** Identify performance bottlenecks
4. **Security Testing:** Run Byzantine and partition tests
5. **Ecosystem Development:** Support dApp development

## Testnet Parameters

### Network Configuration

- **Chain ID:** 1337 (testnet)
- **Block Time:** 2 seconds
- **Block Reward:** 500,000 test ZKO
- **Faucet Amount:** 1,000,000 test ZKO per request
- **Validator Minimum Stake:** 1,000 test ZKO

### Token Distribution

- **Faucet:** Unlimited test ZKO
- **Validator Rewards:** Test ZKO (no real value)
- **Airdrops:** 10,000 test ZKO to early users

## Phases

### Phase 1: Private Testnet (4 weeks)

**Goals:**
- Internal testing
- Core team validators only
- Bug fixes and optimizations

**Validators:** 5-10 (core team)

**Activities:**
- [ ] Deploy initial nodes
- [ ] Test consensus
- [ ] Test shielded transactions
- [ ] Test staking
- [ ] Fix critical bugs

### Phase 2: Public Testnet Alpha (6 weeks)

**Goals:**
- Open to community
- 30+ validators
- Basic explorer
- Faucet available

**Validators:** 30-50 (mix of community and core)

**Activities:**
- [ ] Launch public testnet
- [ ] Open validator applications
- [ ] Deploy block explorer
- [ ] Enable faucet
- [ ] Community engagement
- [ ] Bug bounty launch

### Phase 3: Public Testnet Beta (8 weeks)

**Goals:**
- Stress testing
- 100+ validators
- DeFi protocols
- Wallet integration

**Validators:** 100-200

**Activities:**
- [ ] Onboard 100 validators
- [ ] Deploy DeFi protocols (AMM, lending)
- [ ] Wallet integration (browser, mobile)
- [ ] Developer documentation
- [ ] Hackathon
- [ ] Performance optimization

### Phase 4: Soak Testing (4 weeks)

**Goals:**
- Long-running stability
- Final security audit
- Mainnet preparation

**Validators:** 100+

**Activities:**
- [ ] 24/7 monitoring
- [ ] Load testing
- [ ] Security audit completion
- [ ] Mainnet preparation
- [ ] Snapshot for mainnet

## Validator Requirements

### Minimum Specifications

- **Stake:** 1,000 test ZKO
- **Hardware:** 8 cores, 16GB RAM, 500GB SSD
- **Network:** 100 Mbps
- **Uptime:** 95% minimum

### Application Process

1. **Submit Application**
   - Provide validator address
   - Hardware specifications
   - Operator information

2. **Review**
   - Technical assessment
   - Background check
   - Approval within 7 days

3. **Onboarding**
   - Receive test ZKO stake
   - Join validator set
   - Start producing blocks

### Incentives

- **Block Rewards:** 500 test ZKO per block
- **Leaderboard:** Top validators recognized
- **Mainnet Priority:** Priority for mainnet validator slots
- **Merchandise:** Zekko swag for top performers

## Infrastructure

### RPC Nodes

- **Public RPC:** 5 nodes
- **Archive Node:** 1 node
- **Faucet API:** 1 service

### Explorers

- **Block Explorer:** Blockscout
- **Validator Dashboard:** Custom UI
- **Network Stats:** Grafana dashboards

### Monitoring

- **Metrics:** Prometheus + Grafana
- **Alerts:** PagerDuty
- **Logs:** ELK Stack
- **Uptime:** UptimeRobot

## Testing Activities

### Functional Tests

- [ ] Consensus under normal conditions
- [ ] Shielded transactions
- [ ] Anonymous staking
- [ ] DeFi operations
- [ ] Cross-chain bridges

### Performance Tests

- [ ] TPS measurement
- [ ] Block propagation latency
- [ ] State size growth
- [ ] Memory usage
- [ ] Network bandwidth

### Security Tests

- [ ] Byzantine fault tolerance
- [ ] Network partitions
- [ ] Double-spending attempts
- [ ] DDoS resistance
- [ ] Key compromise scenarios

### Integration Tests

- [ ] Wallet connections
- [ ] Exchange integration
- [ ] Oracle feeds
- [ ] Bridge operations
- [ ] Third-party services

## Success Criteria

### Phase 2 (Alpha) Success

- 30+ active validators
- 95%+ validator uptime
- No chain forks
- 1,000+ testnet users
- 10+ dApps deployed

### Phase 3 (Beta) Success

- 100+ active validators
- 99%+ validator uptime
- TPS > 1,000
- 10,000+ testnet users
- 50+ dApps deployed
- Wallet integration complete

### Phase 4 (Soak) Success

- 30+ days continuous uptime
- No critical bugs
- Security audit complete
- Performance targets met
- Ready for mainnet

## Community Engagement

### Developer Program

- **Grants:** $50,000 in testnet grants
- **Documentation:** Comprehensive docs
- **Support:** Discord support channel
- **Tools:** SDKs in Rust, TypeScript, Python

### User Program

- **Faucet:** Easy test ZKO access
- **Tutorials:** Step-by-step guides
- **Challenges:** Learning challenges with rewards
- **Leaderboard:** User activity tracking

### Events

- **Launch Event:** Virtual launch party
- **Office Hours:** Weekly Q&A
- **Hackathon:** 4-week hackathon
- **Workshops:** Technical workshops

## Communications

### Weekly Updates

- Testnet status
- Validator leaderboard
- Bug reports
- Upcoming features

### Monthly Reports

- Network metrics
- Ecosystem growth
- Security updates
- Roadmap progress

### Incident Response

- 24/7 on-call team
- Status page (status.zekko.io)
- Twitter updates
- Discord announcements

## Testnet Reset Policy

Testnet may be reset if:
- Critical consensus bug discovered
- State corruption detected
- Major protocol upgrade required
- 30-day notice provided

## Mainnet Transition

### Snapshot

- Final state snapshot at block height
- Validator set snapshot
- Account balances snapshot
- Contract state snapshot

### Migration

- Instructions for validators
- User guide for token migration
- dApp migration support
- Exchange coordination

## Timeline

| Phase | Duration | Start | End |
|-------|----------|-------|-----|
| Private Testnet | 4 weeks | TBD | TBD |
| Public Alpha | 6 weeks | TBD | TBD |
| Public Beta | 8 weeks | TBD | TBD |
| Soak Testing | 4 weeks | TBD | TBD |
| **Total** | **22 weeks** | | |

## Budget

| Category | Amount |
|----------|--------|
| Infrastructure | $50,000 |
| Validator Incentives | $30,000 |
| Developer Grants | $50,000 |
| Community Events | $20,000 |
| Security Audit | $100,000 |
| **Total** | **$250,000** |

## References

- [GRAND_PLAN2.md - R15](../GRAND_PLAN2.md#r15---public-testnet)
- [Mainnet Genesis Plan](./MAINNET_GENESIS.md)
- [Security Audit Plan](./SECURITY_AUDIT.md)
