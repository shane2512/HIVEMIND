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
- [x] Mirror reads include payer account and are paginated (`hcs-read.js`, tests in `tests/hcs-read.test.mjs`, fake Mirror fixtures)
- [x] Plumber selects only ACTIVE agents (`plumber-registry.js`, `plumber-loop.js`; exclusion tests in `tests/planner.test.mjs`)
- [x] Heartbeat helper wired into watcher, plumber, workers, risk scorer, report publisher (unit tested with an injected publisher)
- [ ] Heartbeats observed on a live testnet registry topic (needs `.env`)
- [ ] Builtin agents bootstrapped into the lifecycle on testnet (`npm run lifecycle:bootstrap`, written but not yet run live)
- [x] Planner exclusion tests (stale, revoked, unclaimed, healthy duplicate preferred, reactivation)
- [ ] Lifecycle state shown in the dashboard (Phase 5)

## Evidence bundles
- [x] Canonical hashing used for new attestations (`phase4-utils.js` `publishTaskAttestation`); legacy hashes still verified
- [x] Evidence bundle builder and schema doc (`agents/shared/core/evidence.mjs`, `docs/EVIDENCE_SCHEMA.md`)
- [x] Compact evidence reference builder (size-checked); publishing wired into `report-publisher-loop.js` (not yet run live)
- [ ] JSON artifact written by a real run under `artifacts/runs/` (needs live run)
- [x] Verifier command `npm run evidence:verify` and tamper/mismatch unit tests (24 tests in `tests/evidence.test.mjs`, fixture HCS data)
- [ ] Verifier run against real Mirror Node data (needs live run)

## HCS publication and verification
- [x] Idempotent evidence publish (`publishEvidenceRef` skips an existing `EVIDENCE_BUNDLE` with the same hash)
- [ ] Generic duplicate-publish guard for other message types
- [ ] Mirror Node verification of published evidence on testnet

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
