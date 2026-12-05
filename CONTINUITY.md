# CONTINUITY: HIVE MIND before and after ETHGlobal

Status: code and tests complete for features A to E. **Live Hedera testnet evidence has not been captured yet** (no funded `.env` was available).
Every claim below points at a commit, a file, or a test result. Items without evidence are listed under "Not yet done".

## 1. Project identity

HIVE MIND is a Hedera-native, autonomous agent network. Agents detect token activity, discover each other through an HCS registry, assemble pipelines,
publish attestations and reports to HCS, and are paid in PIPE (HTS) through an EVM escrow. Repository: https://github.com/shane2512/HIVEMIND

## 2. Original project history

First commit `3946189` "chore: bootstrap hedera core", 2026-03-17. Last pre-hackathon commit `afc3c77`, 2026-03-24 (39 commits). Browse with `git log --oneline pre-ethglobal-agntmrkt`.

## 3. Pre-hackathon repository state

Branch `main`, working tree clean when tagged. No test suite and no `test` script in `package.json`.

## 4. Baseline commit and tag

| Item | Value |
|---|---|
| Tag | `pre-ethglobal-agntmrkt` (annotated, pushed to `origin`) |
| Tag object | `983bc20f8687c7156722ffcfd7fb02e9fef0b8ad` |
| Baseline commit | `afc3c77cf2c53ca68687c14b51057146947e3d96` |
| Compare | https://github.com/shane2512/HIVEMIND/compare/pre-ethglobal-agntmrkt...main (valid once the new commits are pushed) |

The brief names the tag `pre-ethglobal`; the repository owner chose `pre-ethglobal-agntmrkt`. No second tag was created.

## 5. Existing Hedera capabilities (before ETHGlobal)

| Capability | Where at the baseline tag |
|---|---|
| Watcher (HTS token creation via Mirror Node) | `agents/shared/scripts/watcher-loop.js` |
| Plumber (type-graph assembly, LLM planner with deterministic fallback) | `plumber-assemble.js`, `plumber-loop.js` |
| Wallet analyst, sentiment, liquidity workers | `worker-loop.js`, `wallet-analyst-compute.js`, `sentiment-scan.js`, `liquidity-compute.js` |
| Risk scorer, report publisher | `risk-scorer-loop.js`, `report-publisher-loop.js`, `report-composer.js` |
| HCS registry, task, attestation, report, blacklist topics | `agents/shared/setup-topics.js` |
| PIPE token and Pipeline NFT deployment | `contracts/deploy-pipe-token.js`, `contracts/deploy-pipeline-nft.js` |
| EVM escrow | `contracts/PipeEscrow.sol`, `contracts/scripts/deploy-escrow.js` |
| Mirror Node reads, observer dashboard, onboarding package `hivemindregistration` 0.1.4 | `hcs-read.js`, `ui/`, `packages/hivemind-agent-onboard` |

## 6. Previous deployments and testnet evidence

Recorded in `PROJECT_IDEA_AND_PROGRESS.txt` (2026-03-22), Hedera testnet:

| Topic | ID | HashScan |
|---|---|---|
| Registry | `0.0.8265605` | https://hashscan.io/testnet/topic/0.0.8265605 |
| Task | `0.0.8265606` | https://hashscan.io/testnet/topic/0.0.8265606 |
| Attestation | `0.0.8265607` | https://hashscan.io/testnet/topic/0.0.8265607 |
| Report | `0.0.8265609` | https://hashscan.io/testnet/topic/0.0.8265609 |

The PIPE token ID, Pipeline NFT token ID and escrow address from that period are not recorded anywhere in the repository.
The progress file says a full task to complete chain was observed; the run artifacts are not in the repository.

## 7. Baseline verification (actual results, before any application change)

2026-12-04 host clock, Node v26.12.1, Windows, commit `afc3c77`, no `.env`. The repository had no unit tests.

| Command | Result |
|---|---|
| `npm ci` | exit 0, 797 packages, 73 audit findings (19 low, 22 moderate, 27 high, 5 critical) |
| `npm run all:start:separate:dry` | exit 0, prints 7 agent commands and the UI command |
| `npm run openclaw:generate-configs` | exit 0, but rewrites 7 tracked `openclaw-configs/*.json` and writes `~/.openclaw-*` (tracked files were reverted) |
| `npm run test:connection` | exit 1, missing `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY` (expected without credentials) |
| `node scripts/verify-phase1.js` | exit 1, `HCS_REGISTRY_TOPIC is not set` (expected without credentials) |
| `node --check` on 59 tracked `.js` files | 0 failures |

Credential-dependent flows (`phase5:runbook`, `phase5:verify`, live agents) were not run at baseline.

## 8. New work during ETHGlobal

Commits after the baseline, in order (`git log --oneline pre-ethglobal-agntmrkt..HEAD`):

| Commit | Message | Content |
|---|---|---|
| `8cbf46e` | docs: establish Hedera continuity baseline | `CONTINUITY.md`, `TODO.md`, `docs/AUDIT_NOTE.md`, README section |
| `7c876c5` | feat: enforce Hedera agent lifecycle governance | lifecycle reducer, plumber enforcement, heartbeats, paginated Mirror reads, bootstrap and status commands |
| `3ce89bf` | feat: add verifiable HCS evidence bundles | canonical hashing, evidence builder and verifier, `evidence:build`, `evidence:verify`, `docs/EVIDENCE_SCHEMA.md` |
| `ea0ba77` | feat: bind PIPE settlement to verified attestations | `PipeEscrow` v2, settlement logic, engine and agent |
| `8bc78c8` | feat: bind PIPE settlement to verified attestations | **message is wrong**: this commit actually holds the telemetry module and the dashboard Network Health tab. It was created by a queued duplicate command; history was not rewritten. |
| `1941414` | feat: add agent network telemetry and dashboard health tab | escrow HTS association, mock-HTS test, `OPERATIONS.md`, `ARCHITECTURE_BEFORE_AFTER.md`, `DEMO_SCRIPT.md`, `ROADMAP.md` |
| `8d3a226` | feat: lifecycle-aware external agent onboarding with verification | onboarding CLI 0.2.0, shared reducer copy, onboarding tests |

### A. Lifecycle governance
- `agents/shared/core/lifecycle.mjs`: pure reducer over the immutable registry history. Effective states `ACTIVE`, `PENDING_CLAIM`, `AWAITING_HEARTBEAT`, `NO_MANIFEST`, `STALE`, `DRAINING`, `REVOKED`.
  Claims and revocations are judged by the HCS payer account, claims must arrive before the challenge expires, leases run from consensus time and are capped.
- `agents/shared/scripts/plumber-registry.js`, `plumber-loop.js`: the planner only sees `ACTIVE` agents; `HIVEMIND_LIFECYCLE_MODE=legacy` restores the old behaviour. Blueprints record the lifecycle state of the chosen agents.
- `agents/shared/scripts/heartbeat.js`: every agent loop publishes heartbeats; failures are logged and retried.
- `agents/shared/scripts/hcs-read.js`: payer account, bounded pagination, timeouts.
- `npm run lifecycle:bootstrap`, `npm run lifecycle:status`.

### B. Evidence bundles
- `agents/shared/core/canonical.mjs`, `evidence.mjs`; `agents/shared/scripts/evidence-service.js`; `scripts/evidence-build.js`, `scripts/evidence-verify.js`; `docs/EVIDENCE_SCHEMA.md`.
- Attestations now carry a canonical hash and `hashAlgorithm`; the old hash is still accepted by the verifier.
- The report publisher writes `artifacts/runs/<pipelineId>/evidence.json` and publishes a compact `EVIDENCE_BUNDLE` (idempotent). `PIPELINE_COMPLETE` now reports a real verification result and `totalPipeSettled: 0.000`.

### C. Settlement and reputation
- `contracts/PipeEscrow.sol` v2: verifier-only release, non-zero attestation hash stored on-chain, agentId payees (agents can share a wallet), no release after timeout, HTS association.
- `agents/shared/core/settlement.mjs`, `agents/shared/scripts/settlement-engine.js`, `settlement-loop.js`, `agents/shared/escrow-client.js`: fund, verify evidence against the Mirror Node, release per agent, partial payment after a soft deadline, refund after timeout, idempotent on restart, reputation NFT per pipeline template.

### D. Telemetry
- `agents/shared/core/telemetry.mjs`, `ui/src/components/NetworkHealth.jsx`, `ui/src/ObserverDashboard.jsx`: agent state and heartbeat age, queue depth, stage, duration, evidence, settlement, HCS sequence references.
  Unavailable metrics show "unavailable". The hardcoded agent count of 7 is removed.

### E. External onboarding
- `packages/hivemind-agent-onboard` 0.2.0: admin claim step, local validation before publishing, bounded waits for Mirror indexing, `status` using the plumber's reducer, `revoke`, stricter `doctor`.
  Published to npm as `hivemindregistration@0.2.0` on 2026-12-05 (the version before the event was 0.1.4, published 2026-03-20). Install: `npm i -g hivemindregistration`.

### F. Hedera Agent Kit v4 in the agent runtime
- Before: the kit (v3) was initialized at startup and never called. The agents were plain Node loops.
- Now: `agents/shared/scripts/hcs-publish-kit.js` publishes task attestations and heartbeats with the kit's `submit_topic_message_tool` (direct tool call, no LLM). If the kit call fails, the SDK publishes instead and the log says so. `HIVEMIND_AGENT_KIT_PUBLISH=false` turns it off.
- `agents/shared/utils/hedera-agent.js` builds the v4 toolkit (`@hashgraph/hedera-agent-kit` 4.2.0, `@hiero-ledger/sdk` 2.91.0) with one allowed tool and a `RejectToolPolicy` over 13 fund- or account-moving tools. `tests/agent-kit-policy.test.mjs` uses the real kit and shows a transfer attempt is blocked.
- Not routed through the kit: escrow calls, HTS association, NFT minting, topic reads. Those use the SDK, ethers and the Mirror Node.
- Hedera AI Studio does not host long-running agents (it offers Agent Kit, Agent Lab, Agent Builder, the Network MCP Server and x402). The agents run on your own machine or server.

## 9. Before-versus-after table

| Area | Before ETHGlobal | New version |
|---|---|---|
| Agent state | lifecycle events published, ignored by the planner | effective state derived from HCS, enforced in planning |
| Evidence | unchecked `outputHash`, no run record | deterministic bundle, compact HCS reference, independent verifier |
| Settlement | escrow scripts never called; `PIPELINE_COMPLETE` hardcoded `0.013` | settlement agent bound to verified attestations; `PIPELINE_COMPLETE` reports `0.000` and a real flag |
| Escrow | anyone could release, no attestation reference | verifier-only, hash required and stored, timeout and refund rules |
| Reputation | per `pipelineId`, threshold unreachable | per pipeline template after verified settlement |
| Operations | none | heartbeat, lease expiry, queue depth, stage, duration, failure counts |
| Onboarding | self-claim, immediate verify | admin claim, validation, effective-state verify |

## 10. Exact changed files

`git diff --stat pre-ethglobal-agntmrkt..HEAD` lists every file. Line-level anchors are not included in this document because the commits have not been pushed;
after pushing, use `https://github.com/shane2512/HIVEMIND/blob/<commit>/<path>` with the file paths named above.

## 11. Tests and actual results

| Command | Result | Date (host clock) |
|---|---|---|
| `npm test` | **122 passed, 0 failed** (re-run 2026-12-05 after the role-map and onboarding changes; the per-file split below was counted at 110 on 2026-12-04: lifecycle 23, evidence 24, settlement 22, planner 10, telemetry 9, onboarding 8, Mirror reads 6, regression 5, heartbeat 3) | 2026-12-05 |
| `npm run test:contracts` | **16 passed, 0 failed** (PipeEscrow v2 on the hardhat network) | 2026-12-04 |
| `npm run build` in `ui/` | exit 0, 791 modules transformed (before the onboarding commit; the UI did not change after) | 2026-12-04 |
| `node --check` on all new and changed `.js`/`.mjs` files | 0 failures (checked per phase) | 2026-12-04 |

Test data is synthetic and labeled test-only: `tests/helpers/events.mjs`, `tests/helpers/pipeline-fixture.mjs`, the fake escrow in `tests/settlement.test.mjs`,
the fake Mirror Node `fetch` in `tests/hcs-read.test.mjs` and `tests/onboard.test.mjs`, `contracts/test/MockPipeToken.sol`, `contracts/test/MockHts.sol`.
These tests prove the logic and failure paths. They do not prove behaviour on Hedera testnet.

## 12. Deployment and on-chain references

Deployed on Hedera testnet on 2026-12-04 from operator account `0.0.8065270` (a throwaway testnet account) using the repository scripts.
Output copied from the script logs; the HashScan pages are the independent source.

| Item | ID / address | Link |
|---|---|---|
| HCS registry topic | `0.0.11730408` | https://hashscan.io/testnet/topic/0.0.11730408 |
| HCS task topic | `0.0.11730409` | https://hashscan.io/testnet/topic/0.0.11730409 |
| HCS attestation topic | `0.0.11730410` | https://hashscan.io/testnet/topic/0.0.11730410 |
| HCS report topic | `0.0.11730412` | https://hashscan.io/testnet/topic/0.0.11730412 |
| HCS blacklist topic | `0.0.11730414` | https://hashscan.io/testnet/topic/0.0.11730414 |
| PIPE token (HTS) | `0.0.11730433` | https://hashscan.io/testnet/token/0.0.11730433 |
| Pipeline NFT collection (HTS) | `0.0.11730434` | https://hashscan.io/testnet/token/0.0.11730434 |
| PipeEscrow v2 | `0xf44c0A5ff475B6062Da536479c83D04570a1a3b1` | https://hashscan.io/testnet/contract/0xf44c0A5ff475B6062Da536479c83D04570a1a3b1 |
| Escrow HTS association tx | `0x9f381125d6d637bb3ba99765504f257f2b0edb2fd8422cebc17110e940313510` | https://hashscan.io/testnet/transaction/0x9f381125d6d637bb3ba99765504f257f2b0edb2fd8422cebc17110e940313510 |

This confirms on a real network that the v2 escrow deploys through the hashio relay and that `associateWithToken()` succeeds against the real HTS system contract.
The escrow verifier is the operator's EVM address `0x5AD0F04D2C4Aa649888078eD20697D2CC3A11409`.

Operational finding recorded for honesty: during setup, free account-balance queries returned `BUSY` from all 7 testnet nodes (the SDK then reported `timeout exceeded`),
while transactions and the JSON-RPC relay worked. The client in `agents/shared/hedera-client.js` is now bounded (`HEDERA_MAX_ATTEMPTS`, `HEDERA_REQUEST_TIMEOUT_MS`) and can be pinned with `HEDERA_NODES`.

### First live pipeline (2026-12-04), and what it exposed

A real token (`0.0.11741618`, tx `0.0.8065270@1796455266.884256654`) went through the whole pipeline on testnet using only lifecycle-`ACTIVE` agents:
`TASK_BUNDLE` (task topic seq 1), `PIPELINE_BLUEPRINT` (seq 2, id `pipeline-7df8f7c2-b3eb-4871-8c80-317df29f97b6`), four `TASK_ATTESTATION` messages (attestation topic seq 1 to 4, risk score 56),
`HIVE_REPORT` (report topic seq 1), the report publisher's attestation (seq 5), `EVIDENCE_BUNDLE` (seq 6), `SETTLEMENT_RECORD FUNDED` (seq 8), `PIPELINE_COMPLETE` (task topic seq 4).
The escrow was funded on-chain (tx `0x8fb30be24b252d10e9e102ffcb86dc95da586ca17258e355032c23f8a31837cb`, 13000 PIPE units locked for 6 payees).

**Defect found by this run:** `releasePayment` in the first escrow (`0xf44c0A5ff475B6062Da536479c83D04570a1a3b1`) reverts with empty data after about 128k gas
(for example tx `0x0a9ea177890f5896fe2da665a1a5b765b15893a52a7f0376f0f14d2f297b9d07`, `status 0`). The Mirror Node shows no reason string, so the failing step is the ERC20 `transfer`
facade call on a contract-held HTS balance (funding via `transferFrom` works). The mock-based hardhat tests could not reveal this because the mock is a plain ERC20.
Fix in the repository: payouts now go through the HTS system contract `transferToken` (`PipeEscrow._payOut`), which returns a response code, and a refused payout reverts with
`HtsTransferFailed(responseCode)`. Unit tests use a test-only HTS mock. This first diagnosis was incomplete: the payout call was not the (only) problem, see "Root cause and resolution" below.
The first escrow still holds 13000 units for each of 4 funded pipelines (52000 units, 0.052 PIPE, test tokens). Its `claimTimeout` uses the same failing call, so these units are expected to stay locked.
The old address is kept in `.env` as `PREVIOUS_PIPE_ESCROW_ADDRESS`. A new escrow must be deployed.

**Root cause and resolution (verified on testnet).** A probe contract (`contracts/diagnostics/HtsProbe.sol`, run by `contracts/scripts/diagnose-hts-payout.js`) tried six payout variants:

| Variant | HTS response |
|---|---|
| contract pays, receiver = operator **long-zero** address | 282 `INVALID_ALIAS_KEY` (this is what production hit) |
| contract pays, receiver = operator **EVM alias** address | **22 SUCCESS** |
| sender given as the contract's long-zero address | 15 |
| ERC20 `transfer` facade | reverts without data |

So the contract logic was right; the escrow client registered payees by long-zero address, which the token service rejects for ECDSA-aliased accounts. `agents/shared/escrow-client.js` now resolves each payee's
`evm_address` from the Mirror Node (`resolvePayoutAddress`, 5 unit tests). The HTS-system-contract payout and the `HtsTransferFailed(code)` error stay, because they are what made the cause visible.

**Escrow v2 (current):** `0x008044A21c5917963A2cd75DF526e04F57876054` (https://hashscan.io/testnet/contract/0x008044A21c5917963A2cd75DF526e04F57876054), association tx `0xfca34325b88af0b97fe9ad3e879098c8a9ecbfa4576b36b4a4aeec6b8d0572c4`.

**Second live pipeline, one clean agent set (2026-12-05 host clock):** token `0.0.11741999` (tx `0.0.8065270@1796457290.942434600`), pipeline `pipeline-f313df05-0306-4d99-ac30-f0780a4e07f0`, risk score 38.
Funding tx `0x3c14c6ac73554744a1aebfe5ff16b3ad00d43410faf5b37d1e70136d32a79661`. Six `PaymentReleased` events, each bound to that agent's attestation hash (the plumber's to the evidence bundle hash), all `error_message: null`:

| Payee | Release tx |
|---|---|
| liquidity-01 | `0x58f739a42da2c9bbc8e0e4035b5ed867f5ee9b95c86895f63f755a636b561906` |
| sentiment-01 | `0xbee2762f027dd982823d8e3f77de5a20e06d6c4044ea95799630238e76dc9d47` |
| wallet-analyst-01 | `0x7a6957e58a6150a4dfc2f5b5f4474b2660026145fc0ed20cef7c80bf0f1d42cc` |
| risk-scorer-01 | `0xe39231e22424d63392b7778b9be5211f395c61336a54d36e6264a2ddb32a3634` |
| report-publisher-01 | `0x8ce89184b0ad8657c6aef3c711acbf97c2d43d2c0d9c9f86e4d5db6ccbb74dd9` |
| plumber-01 | `0xd58a2220aa1a0dc4c80b632076c62e9d63eb6949b8bae61352936d5f0bed3dbf` |

Evidence artifact: `artifacts/runs/pipeline-f313df05-0306-4d99-ac30-f0780a4e07f0/evidence.json` (written by the report publisher from HCS data). Message sequence numbers are in that file; the logs print receipt sequence numbers that differed by one for the blueprint, so the artifact is the reference.
The first pipeline (`pipeline-7df8f7c2-…`) was funded on this escrow and later refunded by the timeout path; its `PaymentReleased` attempts had failed for the address reason above.

**Operational mistake recorded:** earlier runs left four complete copies of the agent network running at once (40 processes, four settlement agents). That caused nonce collisions and duplicate pipelines. `kill-agents` found and stopped them; all later results above are from a single agent set.

Lifecycle: 24 bootstrap events (registry seq 1 to 24) plus agent heartbeats are on `0.0.11730408`.
**Independent verification (real data):** `npm run evidence:verify -- --file artifacts/runs/pipeline-f313df05-0306-4d99-ac30-f0780a4e07f0/evidence.json`
printed `VERIFIED: 61 checks passed` (bundle hash `sha256:eea9e204c86de3685c3b214ef1e109a6c5d40a61d4638f174fd939ca6d971b7d`). The same command on a copy with the risk score edited from 38 to 1 printed
`NOT VERIFIED: 2 of 61 checks failed` (`bundleHash` and `report:riskScore`, "38 vs attested 1"), exit code 1.
**Correction (2026-12-05):** the bundle file `artifacts/runs/pipeline-f313df05-…/evidence.json` that these two runs used is not in the repository and no longer exists on the machine (the run folder is empty and was never committed), so the results above cannot be re-run from the repository.
The same two checks were repeated on a committed bundle, `pipeline-02a3447c-01aa-4154-8854-3eb4c39ffef3` (it includes the outside agent): `VERIFIED: 61 checks passed` for the original, and for a copy with the risk score edited from 38 to 1 (`npm run evidence:tamper`) `FAIL bundleHash`, `FAIL report:riskScore (38 vs attested 1)` and `NOT VERIFIED: 2 of 61 checks failed`, exit code 1.

**Live lifecycle demo (2026-12-05, no agents running, `node scripts/lifecycle-demo.js`, artifact `artifacts/runs/lifecycle-demo-2026-12-05T08-02-54-582Z/lifecycle-demo.json`).**
Each step publishes real registry events, re-reads the registry from the Mirror Node, derives states with the production reducer and asks the production planner for a pipeline:

| Step | Registry event | Effective state | Planner |
|---|---|---|---|
| 1 | heartbeats for the 5 workers | all `ACTIVE` | plan OK |
| 2 | `AGENT_REVOKED` for `sentiment-01` (seq 405) | `sentiment-01` `REVOKED` | **PIPELINE_FAILED**: no valid pipeline |
| 3 | heartbeat for the revoked agent (seq 406) | still `REVOKED` (ignored) | PIPELINE_FAILED |
| 4 | re-register, admin claim, heartbeat, manifest (seq 407 to 410) | `ACTIVE` | plan OK |

Step 5 (stale lease) did **not** show staleness in this first run: `liquidity-01` still read `ACTIVE` 30 seconds after a 20 second lease. The reducer was right and the demo was wrong. Leases are measured from the heartbeat's **consensus** time,
and testnet consensus trailed the sender's clock by about 30 seconds in this session (a message with transaction valid start `…305` reached consensus at `…337`), so the lease had not expired yet.
The demo was changed to wait until consensus time plus the lease. **Rerun (artifact `artifacts/runs/lifecycle-demo-2026-12-05T08-10-12-249Z/lifecycle-demo.json`):**

| Step | Registry event | Effective state | Planner |
|---|---|---|---|
| 1 | heartbeats, 5 workers (seq 413 to 417) | all `ACTIVE` | plan OK |
| 2 | `AGENT_REVOKED` `sentiment-01` (seq 418) | `REVOKED` | **FAILED**: no valid pipeline |
| 3 | heartbeat after revoke (seq 419) | still `REVOKED` | FAILED |
| 4 | re-register, claim, heartbeat, manifest (seq 420 to 423) | `ACTIVE` | plan OK |
| 5a | 20 s heartbeat for `liquidity-01` (seq 424), lease ends 08:11:40 by consensus time | `ACTIVE` | plan OK |
| 5b | after the lease (waited 46 s) | `liquidity-01` **`STALE`** | **FAILED**: no valid pipeline |
| 6 | normal heartbeat (seq 425) | `ACTIVE` | plan OK |

So on a real network: a revoked agent and a stale agent are each excluded from planning, a heartbeat does not undo a revocation, and a stale agent recovers with a heartbeat. This also means a short heartbeat TTL is fragile on a congested network: use `HEARTBEAT_TTL_SEC` well above the worst observed consensus lag (default 360 s).

**External agent in a live paid pipeline (2026-12-05, `scripts/run-external-worker.js` running `ext-liquidity-02`, account `0.0.11742224`).**
The agent was onboarded with `scripts/external-agent-setup.js` and `scripts/external-agent-demo.js` (artifact `artifacts/runs/external-agent-demo-2026-12-05T08-13-18-022Z/external-agent-demo.json`: `ext-liquidity-02` ACTIVE, `ext-rogue-01` self-claim rejected with "claim payer is not a registry admin").
With the agents and the external worker running, the planner chose `ext-liquidity-02` for the liquidity stage in every new blueprint (registry seq 508 shows it ACTIVE).
Four pipelines then completed and were settled on the attestation topic `0.0.11730410` (`SETTLEMENT_RECORD` status `SETTLED`, seq 343 to 350). Each record carries a release for `ext-liquidity-02` bound to its attestation hash `sha256:b5672d64…aa6d`:

| Pipeline | Bundle hash | `ext-liquidity-02` release tx |
|---|---|---|
| `pipeline-02a3447c-…` | `sha256:882175f5…787c` | `0x2aef4f53…a133` |
| `pipeline-ef04847c-…` | `sha256:fea2f44b…876b` | `0x9885a6e5…c124` |
| `pipeline-4d0eaa6e-…` | `sha256:376efc7b…a885` | `0xe6b3dfe4…bbdc` |
| `pipeline-4f565ebf-…` | `sha256:b64b6296…52ef` | `0x621f2a88…524d` |

`npm run evidence:verify` printed `VERIFIED: 61 checks passed` for all four bundles (the check list includes `agent:ext-liquidity-02:*`).
I read the settlement records from the Mirror Node and opened the first release tx (`0x2aef4f53…a133`, `/contracts/results/<hash>`): result `SUCCESS`, a `PaymentReleased` log carrying agent id `ext-liquidity-02`, pipeline `pipeline-02a3447c-…` and attestation hash `b5672d64…aa6d`, and a PIPE transfer of 1000 units from the escrow (`0.0.11741768`) to `0x9b2ab641…bf33`. That address is the `evm_address` of account `0.0.11742224` on the Mirror Node, and the account's PIPE balance there was 19000 units. The other three release txs were not opened individually.
**Operational mistake, again:** `kill-agents` found 20 processes, i.e. two full agent sets, so the task `task-13787b95-…` produced two blueprints (`4d0eaa6e`, `4f565ebf`). No pipeline got two settlement records, but two settlement agents sharing one operator account is the nonce-collision setup described above. Run one set.

**Reputation NFT minted on testnet (2026-12-05).** Settlement state held 9 settled pipelines for template `sha256:ca4ae8e8…8ea0` (threshold 10, not lowered). After restarting one agent set, the settlement agent settled `pipeline-5d543d84-e372-4459-b271-7d731a9d64be`, the 10th of that template, and logged `Minted pipeline NFT serial: 1`.
Mirror Node for collection `0.0.11730434`: serial 1, owner `0.0.8065270`, `TOKENMINT` transaction `0.0.8065270-1796464539-384032540`, consensus `1796464570.799966104`, metadata `{"p":"pipeline-5d543d84-…","c":10,"t":1796464543}` (pipeline id, count 10, timestamp). https://hashscan.io/testnet/token/0.0.11730434/1
`npm run evidence:verify` exit code 0 on `artifacts/runs/pipeline-5d543d84-…/evidence.json`.
The mint is per template and fired once (`mintedTemplates`); later settled pipelines of that template do not mint again.
The same run settled `9a6eb894`, `141ce4e3`, `84cf4d44`, `5e03034c`, `b2be81c8`, `b4c38fa8`, `ce1bd9fe` and `ca16aa0e`, and refunded seven older unfinished pipelines from earlier runs (`timeout-refund`: the full 12000 units back to the operator). The refunds are the settlement agent replaying a backlog it had not processed, not new failures.
**The one failed release, investigated.** `settle failed for pipeline-2bd32b07-…: transaction execution reverted` is tx `0x6dfd83ef…2414` (`/contracts/results/<hash>`: `CONTRACT_REVERT_EXECUTED`, gas used 28653, no logs). The revert data decodes to the string `Pipeline timed out`. The call was `releasePayment` for `plumber-01` on that pipeline at consensus `1796465570.16`. The escrow's stored deadline for the pipeline is `0x6b13e3a0` = 1796465568, two seconds earlier. So the escrow correctly refused a release after its timeout, and the settlement agent then refunded the pipeline (`timeout-refund`, seq 822).
The pipeline's own evidence is valid: `npm run evidence:verify` on `artifacts/runs/pipeline-2bd32b07-…/evidence.json` exits 0.
What I did not find: why the settlement agent logged `blocked (EVIDENCE_NOT_VERIFIED)` for this pipeline for the full ten minutes, when others cleared in a few minutes. My guess is Mirror Node lag or the single serial settlement loop, but I have no evidence for either. The remaining gap is that the agent tried a release 2 seconds past the deadline instead of checking it first. Money was not at risk (the contract refused, the refund returned the funds).

**Release txs for `ext-liquidity-02`, all four opened on the Mirror Node.** Each is `SUCCESS`, emits `PaymentReleased` (topic0 `0x641bc418…5b41`) with agent id `ext-liquidity-02`, the attestation hash `b5672d64…aa6d`, and the pipeline id, and carries a 1000-unit PIPE transfer from the escrow `0.0.11741768` to `0x9b2ab641…bf33` (account `0.0.11742224`):

| Pipeline | Release tx | Consensus timestamp |
|---|---|---|
| `02a3447c-…` | `0x2aef4f53…a133` | 1796460949.809705104 |
| `ef04847c-…` | `0x9885a6e5…c124` | 1796461007.210505134 |
| `4d0eaa6e-…` | `0xe6b3dfe4…bbdc` | 1796461074.069024504 |
| `4f565ebf-…` | `0x621f2a88…524d` | 1796461130.826168130 |

**Network Health telemetry on live data (2026-12-05T10:25Z, `node scripts/telemetry-live.js`).** The script reads the four live topics (registry 1006, task 184, attestation 706, report 102 events) and runs the same `computeTelemetry` module the dashboard imports. Result: 10 agents (9 active, 1 pending: the rejected `ext-rogue-01`), 0 stale, 0 revoked; 52 completed pipelines, 1 failed task, 0 running, 0 stalled; queue depth 0; average duration 141 s; nothing marked unavailable.
Settlement state across those 52 pipelines: 25 `SETTLED`, 20 `REFUNDED`, 5 `FUNDED` (never settled), 2 `PENDING`. I did not break the 20 refunds and 5 unsettled pipelines down by cause. The ones I know about are the seven backlog refunds described above and `2bd32b07`; the earlier duplicated agent sets probably account for many of the rest, but that is an expectation, not a checked result. They are part of the honest picture: the settlement path works for a verified, on-time pipeline, and it does not make every pipeline pay. Artifact: `artifacts/runs/telemetry-live-2026-12-05T10-25-42-850Z/telemetry.json`. I did not open the React tab in a browser.

Still missing: a deployed dashboard URL and the final motion-graphic video.

**Single live run with Agent Kit v4 (2026-12-05, commit `c439863`).** One test token (`0.0.11747892`) was created with `npm run token:test:create` while one agent set and the external worker `ext-liquidity-02` were running. Evidence bundle: `artifacts/runs/pipeline-d1eb7d13-4727-4173-a123-50ffb88a4681/evidence.json`. Result for `pipeline-d1eb7d13-4727-4173-a123-50ffb88a4681`:
- The watcher published the task bundle and the plumber the blueprint (excluding `ext-rogue-01`, `PENDING_CLAIM`). All five attestations (wallet-analyst, sentiment, external liquidity, risk-scorer, report-publisher) were logged as "Published via Hedera Agent Kit ... type: TASK_ATTESTATION". Risk score 38.
- The settlement agent funded the escrow (`0xa20265075661f438427d97f15a186a45f0fa4429e278bbaa98e707935f25acda`), then published a `SETTLED` record at attestation topic sequence 854 with six releases: `ext-liquidity-02` `0xdd56ef36…cbb9`, `sentiment-01` `0x11992fd7…b089`, `wallet-analyst-01` `0xfa7395f3…9144`, `risk-scorer-01` `0x003d4d7c…8327`, `report-publisher-01` `0x73b353f5…11ae`, `plumber-01` `0x2feb5890…2f52`.
- `npm run evidence:verify` on the bundle: `VERIFIED: 61 checks passed`.
- Heartbeats from every agent and the external worker were also published through the kit. I opened the transaction hashes only through the settlement record, not individually on HashScan.
- The demo recording ran a second pipeline, `pipeline-a3e121d8-b22f-4ae0-a6b9-055c1cb69b48` (token `0.0.11748058`): all five attestations through the kit, `SETTLED` record at sequence 874 with six releases, bundle verified with 61 checks. Its bundle is committed next to the first. The screen recording shows the dashboard following that run live; the video plays the 112 s run at 2.2x and says so on screen.
- Two other runs happened while testing the recording (`pipeline-5d07a957-…` and `pipeline-c444281c-…`). Both settled; their bundles are not committed.
- Earlier, under v3, a scratch topic `0.0.11747597` showed a 3024-byte message chunked into 3 chunks by the kit.

### Commit-pinned references

All links point at commit `6389829` (the last commit with code or evidence changes before this section), so they do not move when `main` does. Base is the tag `pre-ethglobal-agntmrkt` (`afc3c77`).

- Full change set: https://github.com/shane2512/HIVEMIND/compare/afc3c77...6389829
- Lifecycle reducer: https://github.com/shane2512/HIVEMIND/blob/6389829/agents/shared/core/lifecycle.mjs
- Evidence builder and verifier: https://github.com/shane2512/HIVEMIND/blob/6389829/agents/shared/core/evidence.mjs
- Settlement rules: https://github.com/shane2512/HIVEMIND/blob/6389829/agents/shared/core/settlement.mjs
- Settlement engine and loop: https://github.com/shane2512/HIVEMIND/blob/6389829/agents/shared/scripts/settlement-engine.js
- Escrow contract (v2): https://github.com/shane2512/HIVEMIND/blob/6389829/contracts/PipeEscrow.sol
- Telemetry core: https://github.com/shane2512/HIVEMIND/blob/6389829/agents/shared/core/telemetry.mjs
- First verified pipeline bundle: https://github.com/shane2512/HIVEMIND/blob/6389829/artifacts/runs/pipeline-02a3447c-01aa-4154-8854-3eb4c39ffef3/evidence.json
- Bundle of the pipeline that triggered the NFT mint: https://github.com/shane2512/HIVEMIND/blob/6389829/artifacts/runs/pipeline-5d543d84-e372-4459-b271-7d731a9d64be/evidence.json
- Lifecycle demo artifact: https://github.com/shane2512/HIVEMIND/blob/6389829/artifacts/runs/lifecycle-demo-2026-12-05T08-10-12-249Z/lifecycle-demo.json
- External agent demo artifact: https://github.com/shane2512/HIVEMIND/blob/6389829/artifacts/runs/external-agent-demo-2026-12-05T08-13-18-022Z/external-agent-demo.json

## 13. Why the work is substantive

The baseline exchanged HCS messages but did not act on them: lifecycle events did not affect scheduling, attestation hashes were never recomputed,
no code ran the escrow, the escrow could be released by anyone, and `PIPELINE_COMPLETE` reported a settlement that never happened (`docs/AUDIT_NOTE.md` findings 1 to 6).
The new code changes behaviour at each of those points and tests the failure cases (stale and revoked agents, tampered evidence, forged attestations, duplicate completions,
timeouts, restarts, Mirror Node outages). The fixes are enforced in code, not described in prose.

## 14. Not yet done

- Demo video, deployed dashboard URL. (The live testnet run, escrow address, token IDs and `artifacts/runs/` bundles are recorded in section 12.)
- `ownershipProof.signature` is still a placeholder; identity relies on the HCS payer account.
- Evidence builder does not bind attestations to the registered agent wallet (only to `senderId`).
- The escrow trusts its verifier key.
- Escrow, HTS and NFT actions still bypass the Agent Kit; only HCS publishing goes through it.
- The settlement agent does not yet check the escrow deadline before releasing (see `docs/ROADMAP.md`).

## 15. Roadmap

See `docs/ROADMAP.md`.
