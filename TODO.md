# TODO: Hedera continuity extension

An item is checked only when it is complete and backed by evidence (commit, test output, or on-chain reference).

## Eligibility and Git evidence
- [x] Baseline commit identified: `afc3c77cf2c53ca68687c14b51057146947e3d96`
- [x] Baseline tag `pre-ethglobal-agntmrkt` created and pushed to `origin`
- [ ] Commit history shows small, descriptive commits for the new work

## Repository audit
- [x] Docs, agents, contracts, scripts, UI and onboarding package read
- [x] Baseline commands run, results recorded in `CONTINUITY.md` section 7
- [x] Audit note written: `docs/AUDIT_NOTE.md`

## Lifecycle governance
- [x] Lifecycle reducer and validation: `agents/shared/core/lifecycle.mjs`
- [x] Reducer unit tests (23 passing): `tests/lifecycle.test.mjs`
- [ ] Mirror reads include payer account and are paginated
- [ ] Plumber selects only ACTIVE agents
- [ ] Agents publish heartbeats
- [ ] Builtin agents bootstrapped into the lifecycle (register + claim)
- [ ] Planner exclusion test

## Evidence bundles
- [ ] Canonical hashing used for attestations
- [ ] Evidence bundle builder and schema doc
- [ ] Compact evidence reference published to HCS
- [ ] JSON artifact under `artifacts/runs/`
- [ ] Verifier command and tamper/mismatch tests

## HCS publication and verification
- [ ] Idempotent publish (no duplicate HCS messages on retry)
- [ ] Mirror Node verification of published evidence

## PIPE settlement and escrow
- [ ] Contract change: verifier-only release bound to an attestation hash
- [ ] Contract tests (hardhat)
- [ ] Settlement loop: fund, verify, release, timeout
- [ ] Duplicate completion idempotency tests
- [ ] Testnet escrow deployed, address recorded

## Pipeline NFT or reputation
- [ ] Reputation counted per pipeline template and minted with evidence hash

## Dashboard telemetry
- [ ] Lifecycle status per agent
- [ ] Heartbeat age, queue depth, pipeline duration, failures
- [ ] Explicit "unavailable" states

## External onboarding
- [ ] Onboarding CLI aligned with claim authority rules
- [ ] `doctor` reliability checks
- [ ] Reproducible external-agent demo

## Tests
- [ ] Regression coverage for the original pipeline logic
- [ ] Settlement failure and timeout tests
- [ ] Mirror indexing delay test

## Testnet deployment
- [ ] `.env` with funded testnet operator provided (blocked on owner)
- [ ] Full real testnet run captured under `artifacts/runs/`

## Demo video
- [ ] Recorded per `docs/DEMO_SCRIPT.md`

## README and submission evidence
- [ ] README continuity section with exact links
- [ ] `docs/ARCHITECTURE_BEFORE_AFTER.md`, `docs/OPERATIONS.md`, `docs/EVIDENCE_SCHEMA.md`, `docs/DEMO_SCRIPT.md`, `docs/ROADMAP.md`

## Roadmap and traction
- [ ] Roadmap written
