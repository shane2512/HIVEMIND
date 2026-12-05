# HIVE MIND pre-ETHGlobal audit note

Audited commit: `afc3c77cf2c53ca68687c14b51057146947e3d96` (2026-03-24), tagged `pre-ethglobal-agntmrkt`.
Scope of this note: what exists today, what is broken or unenforced, and what the Hedera continuity work will change.

## Existing architecture

Node.js (CommonJS) agents poll Hedera Consensus Service (HCS) topics through the Mirror Node REST API and publish UCP envelopes
(`ucpVersion`, `messageType`, `senderId`, `timestamp`, `payload`) back to HCS with the Hedera JS SDK.

Message chain: `TASK_BUNDLE` -> `PIPELINE_BLUEPRINT` -> `TASK_ATTESTATION` (x5) -> `HIVE_REPORT` -> `PIPELINE_COMPLETE`.

| Agent | Entry point | Loop implementation |
|---|---|---|
| watcher-01 | `agents/watcher/index.js` | `agents/shared/scripts/watcher-loop.js` |
| plumber-01 | `agents/plumber/index.js` | `agents/shared/scripts/plumber-loop.js`, `plumber-assemble.js` |
| wallet-analyst-01 | `agents/wallet-analyst/index.js` | `worker-loop.js --mode wallet` |
| sentiment-01 | `agents/sentiment/index.js` | `worker-loop.js --mode sentiment` |
| liquidity-01 | `agents/liquidity/index.js` | `worker-loop.js --mode liquidity` |
| risk-scorer-01 | `agents/risk-scorer/index.js` | `risk-scorer-loop.js` |
| report-publisher-01 | `agents/report-publisher/index.js` | `report-publisher-loop.js`, `report-composer.js` |

Planner: Ollama LLM plan validated against type and budget constraints, with a deterministic cheapest-path fallback.

## Existing Hedera services

- HCS: registry, task, attestation, report, blacklist topics (`agents/shared/setup-topics.js`).
- HTS: PIPE fungible token (`contracts/deploy-pipe-token.js`) and Pipeline NFT collection (`contracts/deploy-pipeline-nft.js`, `agents/shared/scripts/mint-pipeline-nft.js`).
- Hedera EVM: `contracts/PipeEscrow.sol` (`fund`, `releasePayment`, `claimTimeout`).
- Mirror Node reads (`agents/shared/scripts/hcs-read.js`), Hedera Agent Kit context (`agents/shared/hedera-agent-kit.js`).

## Existing HCS topics (recorded in `PROJECT_IDEA_AND_PROGRESS.txt`)

| Topic | ID |
|---|---|
| Registry | `0.0.8265605` |
| Task | `0.0.8265606` |
| Attestation | `0.0.8265607` |
| Report | `0.0.8265609` |

Blacklist topic, PIPE token ID, Pipeline NFT token ID and escrow address are not recorded anywhere in the repository.

## Existing dashboard

`ui/` (React + Vite). Reads task, attestation, report and registry topics from the Mirror Node, builds pipeline views and a feed.
The agent count falls back to a hardcoded `7`. There is no heartbeat, lag, queue or failure telemetry.

## Existing onboarding

`packages/hivemind-agent-onboard` (npm `hivemindregistration`) publishes `AGENT_REGISTER`, `AGENT_CLAIMED`, `AGENT_HEARTBEAT`, `AGENT_MANIFEST`
and verifies they are indexed. `scripts/agent-lifecycle.js` does the same per message.

## Findings that shape the new work

1. **The planner ignores lifecycle state.** `plumber-load-registry.js` only reads `AGENT_MANIFEST`. Register, claim, heartbeat and revoke events
   are published but never consulted when selecting agents. Reads are also capped at the latest 200 registry messages.
2. **Lifecycle events are not authenticated.** `ownershipProof.signature` defaults to the placeholder `REQUIRED_FOR_PRODUCTION`.
   `AGENT_CLAIMED` and `AGENT_REVOKED` use a self-declared `senderId` (`registry-admin-01`). Nothing checks who paid for the HCS message.
3. **No settlement runs at runtime.** `fundEscrow` and `releaseEscrowPayment` are not called by any agent loop or script.
   `report-publisher-loop.js` publishes `PIPELINE_COMPLETE` with a hardcoded `totalPipeSettled: '0.013'` and `allAttestationsVerified: true`.
4. **`PipeEscrow.releasePayment` is not bound to an attestation.** It has no caller restriction and no attestation reference. The contract comments and
   the v1 [`ARCHITECTURE.md`](https://github.com/shane2512/HIVEMIND/blob/pre-ethglobal-baseline/ARCHITECTURE.md) say it verifies HCS attestations; the code cannot do that.
5. **Pipeline NFT threshold is unreachable.** `plumber-loop.js` counts completions per `pipelineId`, and every pipeline ID completes once, so the
   10-completion threshold is never met.
6. **Attestation hashes are never recomputed.** `outputHash` is published but no consumer checks it against `outputSummary`.
7. **No test suite.** `package.json` has no `test` script and the repository has no test files.
8. **`.gitignore` excludes `artifacts/`**, although the runbook writes evidence to `artifacts/runs/`.
9. **HCS publish has no idempotency.** Retried publishes duplicate messages. The publisher enforces a 6000 character limit.

## Baseline checks

See `CONTINUITY.md` section "Baseline verification" for the commands that were run and their actual output.

## Scope decision

Hedera-only. Implemented: lifecycle governance (A), evidence bundles (B), attestation-bound settlement and reputation (C),
telemetry (D), and lifecycle-aware onboarding verification (E, reduced scope). Uniswap and cross-chain work are out of scope.

## Files expected to change

`agents/shared/ucp-schema.js`, `agents/shared/scripts/{hcs-read,hcs-publish,plumber-loop,plumber-assemble,plumber-load-registry,report-publisher-loop,worker-loop,watcher-loop,risk-scorer-loop,escrow-fund,escrow-release}.js`,
`contracts/PipeEscrow.sol`, `scripts/{publish-manifests,agent-lifecycle,start-all}.js`, `packages/hivemind-agent-onboard/bin/hivemind-agent-onboard.js`,
`ui/src/ObserverDashboard.jsx`, `ui/src/topic-api.js`, `ui/vite.config.js`, `package.json`, `.gitignore`, `.env.example`.
New: `agents/shared/core/*`, `agents/shared/scripts/{settlement-loop,evidence-build,evidence-verify}.js`, `tests/*`.

## Risks and unknowns

- A funded Hedera testnet operator and an HCS/HTS/escrow deployment are required for live evidence. No `.env` exists in the working tree.
- The escrow contract change requires a redeploy and new `PIPE_ESCROW_ADDRESS`. The old escrow address is not recorded.
- Mirror Node indexing delay (seconds) affects every verification step and must be handled with bounded retries.
- LLM availability (Ollama) is not required: all new logic is deterministic.
