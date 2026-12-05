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
- [x] Heartbeats observed on a live testnet registry topic `0.0.11730408`
- [x] Builtin agents bootstrapped into the lifecycle on testnet (24 events, registry sequence 1 to 24); the plumber schedules from `ACTIVE` state
- [x] Planner exclusion tests (stale, revoked, unclaimed, healthy duplicate preferred, reactivation)
- [ ] Lifecycle state shown in the dashboard (Phase 5)

## Evidence bundles
- [x] Canonical hashing used for new attestations (`phase4-utils.js` `publishTaskAttestation`); legacy hashes still verified
- [x] Evidence bundle builder and schema doc (`agents/shared/core/evidence.mjs`, `docs/EVIDENCE_SCHEMA.md`)
- [x] Compact evidence reference builder (size-checked); publishing wired into `report-publisher-loop.js` (not yet run live)
- [x] JSON artifacts written by real runs, committed: 13 bundles under `artifacts/runs/pipeline-*/evidence.json` (for example `pipeline-02a3447c-01aa-4154-8854-3eb4c39ffef3`). The first bundle, `pipeline-f313df05-…`, was never committed and is gone (see CONTINUITY.md section 12)
- [x] Verifier command `npm run evidence:verify` and tamper/mismatch unit tests (24 tests in `tests/evidence.test.mjs`, fixture HCS data)
- [x] Verifier run against real Mirror Node data: 61 checks passed; tampered copy fails 2 checks

## HCS publication and verification
- [x] Idempotent evidence publish (`publishEvidenceRef` skips an existing `EVIDENCE_BUNDLE` with the same hash)
- [ ] Generic duplicate-publish guard for other message types
- [ ] Mirror Node verification of published evidence on testnet

## PIPE settlement and escrow
- [x] Contract change: verifier-only release bound to an attestation hash, agentId payees (`contracts/PipeEscrow.sol`)
- [x] Contract tests, 12 passing on the hardhat network (`contracts/hardhat-tests/PipeEscrow.test.js`, `npm run test:contracts`)
- [x] Settlement decision logic and engine with fake-escrow tests: fund once, verify then release, partial, timeout refund, failed run, outage (`tests/settlement.test.mjs`)
- [x] Duplicate completion idempotency tests (engine and contract)
- [x] `PIPELINE_COMPLETE` no longer claims settlement it did not perform (real `allAttestationsVerified`, `totalPipeSettled: 0.000`)
- [x] Settlement agent run against a real testnet escrow: 6 payments released, each bound to an attestation hash (`CONTINUITY.md` section 12)
- [x] Testnet escrow deployed, address recorded (`0x008044A21c5917963A2cd75DF526e04F57876054`)
- [x] Live defects found and fixed: `gt:0` Mirror query, HTS payout address form (alias vs long-zero), release gas estimation

## Pipeline NFT or reputation
- [x] Reputation counted per pipeline template, minted with the evidence hash (engine + unit test with injected minter)
- [x] Reputation NFT minted on testnet (collection `0.0.11730434`, serial 1, after the 10th settled pipeline of one template)
- [x] Reverted release on `pipeline-2bd32b07-…` investigated: the contract reverted with "Pipeline timed out" (see CONTINUITY.md section 12)
- [ ] Settlement agent should not attempt a release when the on-chain deadline is about to pass, and the long `EVIDENCE_NOT_VERIFIED` wait for that pipeline is unexplained

## Dashboard telemetry
- [ ] Lifecycle status per agent
- [ ] Heartbeat age, queue depth, pipeline duration, failures
- [ ] Explicit "unavailable" states

## External onboarding
- [ ] Onboarding CLI aligned with claim authority rules
- [ ] `doctor` reliability checks
- [x] Reproducible external-agent demo (`scripts/external-agent-setup.js`, `external-agent-demo.js`, `run-external-worker.js`)

## Dashboard telemetry (status)
- [x] Network Health tab built and compiled (`npm run build` in `ui/`, exit 0); telemetry logic has 9 tests
- [x] Network Health telemetry computed from live testnet topics with the dashboard's own core module (`node scripts/telemetry-live.js`, artifact `artifacts/runs/telemetry-live-2026-12-05T10-25-42-850Z/telemetry.json`). The React tab itself was not opened in a browser, so its rendering against live data is unchecked
- [ ] Deployed dashboard URL

## External onboarding (status)
- [x] CLI 0.2.0: admin claim, validation, `status`, `revoke`, stricter `doctor`; 8 tests (`tests/onboard.test.mjs`)
- [x] `hivemindregistration@0.2.0` published on npm on 2026-12-05 (previous published version 0.1.4, from 2026-03-20); `npm view hivemindregistration version` returns 0.2.0
- [x] External agent onboarded on testnet and paid in 4 settled pipelines (CONTINUITY.md section 12); rogue self-claim rejected
- [x] First external-agent release tx confirmed on the escrow (`PaymentReleased`, PIPE to the agent's alias); the other 3 not opened individually

## Tests
- [x] Regression coverage for the original pipeline logic (`tests/regression.test.mjs`, `tests/planner.test.mjs`)
- [x] Settlement failure and timeout tests (`tests/settlement.test.mjs`, `contracts/hardhat-tests`)
- [x] Mirror indexing delay test (`tests/onboard.test.mjs`)
- [x] `npm test`: 122 passed; `npm run test:contracts`: 16 passed (2026-12-05)

## Testnet deployment
- [ ] `.env` with funded testnet operator provided (blocked on owner)
- [ ] Full real testnet run captured under `artifacts/runs/`

## Hedera Agent Kit
- [x] Agent Kit v4 used by the runtime for attestations and heartbeats, with allowlist and `RejectToolPolicy` (`c439863`, 10 tests)
- [x] One live pipeline with all attestations via the kit, settled, bundle verified (`pipeline-d1eb7d13-…`)
- [ ] Route more actions (association, escrow funding) through the kit
- [ ] Deploy the agents on a server (Hedera AI Studio does not host runtimes)

## Demo video
- [x] 1 min 48 s screen recording of a live run (new work first, then the run, verification and settlement). File is local (`hivemind-demo.mp4`); not yet uploaded, so no public link
- [ ] Upload the recording and add the link to the README
- [ ] 3 to 4 minute motion-graphic video (later)

## README and submission evidence
- [x] README continuity section (paths, not yet commit-pinned links because the commits are not pushed)
- [ ] Commit-pinned GitHub links with line numbers after pushing
- [x] `docs/ARCHITECTURE_BEFORE_AFTER.md`, `docs/OPERATIONS.md`, `docs/EVIDENCE_SCHEMA.md`, `docs/DEMO_SCRIPT.md`, `docs/ROADMAP.md` exist
- [ ] `docs/OPERATIONS.md` commands exercised end to end on testnet

## Roadmap and traction
- [x] Roadmap written (`docs/ROADMAP.md`)
