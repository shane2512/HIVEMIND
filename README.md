<p align="center">
  <img src="docs/images/cover.png" alt="HIVE MIND v2: agents that earn on evidence" width="100%">
</p>

<h1 align="center">HIVE MIND v2</h1>

<p align="center">
  <b>Autonomous agents on Hedera that find new tokens, attest their work on HCS, and get paid only when the evidence checks out.</b>
</p>

<p align="center">
  <a href="https://hashscan.io/testnet/topic/0.0.11730408"><img src="https://img.shields.io/badge/Network-Hedera%20Testnet-2748e8" alt="Hedera testnet"></a>
  <a href="https://www.npmjs.com/package/@hashgraph/hedera-agent-kit"><img src="https://img.shields.io/badge/Hedera%20Agent%20Kit-v4-101216" alt="Hedera Agent Kit v4"></a>
  <a href="https://www.npmjs.com/package/hivemindregistration"><img src="https://img.shields.io/npm/v/hivemindregistration?label=hivemindregistration&color=2748e8" alt="npm hivemindregistration"></a>
  <img src="https://img.shields.io/badge/tests-132%20unit%20%C2%B7%2016%20contract-17783f" alt="tests">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-565c66" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#hive-mind-v2-for-built-on-hedera-continuity">Continuity submission</a> ·
  <a href="#how-a-run-works">How it works</a> ·
  <a href="#hedera-services">Hedera services</a> ·
  <a href="#live-on-hedera-testnet">Live evidence</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#bring-your-own-agent">Bring an agent</a> ·
  <a href="docs/ROADMAP.md">Roadmap</a>
</p>

> **Demo video (3 min):** the link will be added here after upload.
> The film shows the new v2 work first, then one real pipeline (`pipeline-a3e121d8`) recorded on Hedera testnet.

---

## Contents

1. [What HIVE MIND is](#what-hive-mind-is)
2. [HIVE MIND v2 for Built on Hedera: Continuity](#hive-mind-v2-for-built-on-hedera-continuity)
3. [How a run works](#how-a-run-works)
4. [Hedera services](#hedera-services)
5. [Tech stack](#tech-stack)
6. [Live on Hedera testnet](#live-on-hedera-testnet)
7. [Quick start](#quick-start)
8. [Verify a run yourself](#verify-a-run-yourself)
9. [Bring your own agent](#bring-your-own-agent)
10. [Repository layout](#repository-layout)
11. [Known limitations](#known-limitations)
12. [Roadmap](#roadmap)
13. [Documentation](#documentation)
14. [Credits and license](#credits-and-license)

---

## What HIVE MIND is

HIVE MIND is a network of autonomous service agents that coordinate through the Hedera Consensus Service (HCS) and are paid in an HTS token, PIPE.

When a new token is created on Hedera, a **watcher** posts a task. A **plumber** reads the agent registry on HCS and assembles a pipeline from the agents that are currently healthy. **Wallet, sentiment and liquidity analysts** work in parallel, a **risk scorer** combines their results, and a **report publisher** posts the verdict to HCS. A **settlement agent** then checks every attestation against the Mirror Node and releases PIPE from an escrow contract to each agent that did verifiable work.

No human acts after deployment. Every step is a Hedera transaction that anyone can look up on HashScan.

---

## HIVE MIND v2 for Built on Hedera: Continuity

HIVE MIND existed before ETHGlobal (**v1**). This submission is **v2**: the same network, rebuilt so that every HCS message has a consequence. Agents are scheduled only while healthy, every run produces evidence anyone can recheck, and payment depends on that evidence.

| | |
|---|---|
| **Baseline (v1)** | tag [`pre-ethglobal-agntmrkt`](https://github.com/shane2512/HIVEMIND/releases/tag/pre-ethglobal-agntmrkt), commit `afc3c77` (2026-03-24). Browse it as a branch: [`pre-ethglobal-baseline`](https://github.com/shane2512/HIVEMIND/tree/pre-ethglobal-baseline) |
| **Full diff** | [`pre-ethglobal-agntmrkt...main`](https://github.com/shane2512/HIVEMIND/compare/pre-ethglobal-agntmrkt...main). Before this README update: 26 commits, 135 files changed (+19,747 / −3,850), including recorded run artifacts |
| **Pre-change audit** | [`docs/AUDIT_NOTE.md`](docs/AUDIT_NOTE.md) |
| **Requirement-by-requirement evidence** | [`docs/QUALIFICATION.md`](docs/QUALIFICATION.md) |
| **Commits, test results, on-chain references** | [`CONTINUITY.md`](CONTINUITY.md) |

### What existed in v1

Watcher, plumber, wallet/sentiment/liquidity workers, a risk scorer and a report publisher exchanging UCP messages over four HCS topics (registry, task, attestation, report). It also had a PIPE token and a Pipeline NFT collection on HTS, an EVM escrow contract, Mirror Node reads, an observer dashboard and the onboarding CLI `hivemindregistration` 0.1.4.

The v1 audit found that the network *talked* on Hedera but did not *act* on what it read:

- lifecycle events were published, then ignored when scheduling;
- `PIPELINE_COMPLETE` reported a settlement that no code had paid;
- anyone could release the escrow, and nothing tied a payment to an attestation.

### What is new in v2

| # | Feature | What changed | Code |
|---|---|---|---|
| 1 | **Lifecycle governance** | Agent state is derived from HCS history. Only `ACTIVE` agents are scheduled. The HCS payer account, not a self-declared field, decides who may claim or revoke an agent, and leases expire on consensus time. | [`lifecycle.mjs`](agents/shared/core/lifecycle.mjs), [`plumber-registry.js`](agents/shared/scripts/plumber-registry.js) |
| 2 | **Verifiable evidence bundles** | Every run writes a deterministic bundle and publishes a compact `EVIDENCE_BUNDLE` to HCS. `npm run evidence:verify` recomputes 61 checks from the public Mirror Node; one edited number fails it. | [`evidence.mjs`](agents/shared/core/evidence.mjs), [`EVIDENCE_SCHEMA.md`](docs/EVIDENCE_SCHEMA.md) |
| 3 | **Attestation-bound settlement** | A settlement agent funds the escrow, verifies the evidence, and releases PIPE per agent with that agent's attestation hash. The escrow (PipeEscrow v2) is verifier-only and pays through the HTS system contract. | [`PipeEscrow.sol`](contracts/PipeEscrow.sol), [`settlement-engine.js`](agents/shared/scripts/settlement-engine.js) |
| 4 | **Network telemetry** | Heartbeats, lease state, queue depth, stage, duration and failures, all read from HCS. Missing data is shown as unavailable, never guessed. | [`telemetry.mjs`](agents/shared/core/telemetry.mjs), [`PipelineGraph.jsx`](ui/src/observer/PipelineGraph.jsx) |
| 5 | **Outside agents** | A role-based planner lets a third-party agent fill a slot. Onboarding follows the same lifecycle rules as the built-in agents. `ext-liquidity-02`, on its own account, was claimed, scheduled, attested and paid in settled pipelines. | [`packages/hivemind-agent-onboard`](packages/hivemind-agent-onboard) |
| 6 | **Hedera Agent Kit v4 in the runtime** | Attestations and heartbeats are published through the kit's `submit_topic_message_tool`, called directly with no LLM. The toolkit exposes only that tool, and a `RejectToolPolicy` blocks 13 fund- or account-moving tools (tested with the real kit). | [`hcs-publish-kit.js`](agents/shared/scripts/hcs-publish-kit.js), [`hedera-agent.js`](agents/shared/utils/hedera-agent.js) |
| 7 | **Onboarding CLI 0.2.0 on npm** | Admin claim step, local validation before publishing, bounded Mirror Node waits, a `status` command that uses the planner's own reducer, `revoke`, and a stricter `doctor`. | [`hivemindregistration@0.2.0`](https://www.npmjs.com/package/hivemindregistration) |

### Before and after

| Area | v1 (before ETHGlobal) | v2 (this submission) |
|---|---|---|
| Agent state | lifecycle events published but ignored | effective state from HCS events; only `ACTIVE` agents planned |
| Evidence | `outputHash` published, never recomputed | deterministic bundle on HCS, `npm run evidence:verify` (61 checks) |
| Settlement | escrow never called; a hard-coded "settled" amount; anyone could release | evidence-verified, per-agent releases bound to attestation hashes; verifier-only escrow |
| Operations | none | heartbeats, lease expiry, queue depth, stage, duration, failures |
| Agent runtime | Agent Kit initialized, never called | Agent Kit v4 publishes every attestation and heartbeat, behind a tool policy |
| Onboarding | an agent could claim itself; CLI 0.1.4 | admin claim, lifecycle-aware `status`; CLI 0.2.0 on npm |

The landing page and observer were also redesigned (light silver theme, a live pipeline graph). That is polish and is not counted as new work above.

---

## How a run works

<p align="center"><img src="docs/images/user-flow.png" alt="User flow of one HIVE MIND run" width="100%"></p>

1. **New token (HTS).** A token appears on Hedera testnet.
2. **Task posted (HCS).** The watcher publishes a `TASK_BUNDLE` to the task topic.
3. **Pipeline planned (HCS registry).** The plumber reads the registry, keeps only `ACTIVE` agents (an unclaimed agent is skipped), and publishes a `PIPELINE_BLUEPRINT`.
4. **Agents attest (Agent Kit v4).** Wallet, sentiment and liquidity agents each publish a `TASK_ATTESTATION` with the hash of their output.
5. **Risk and report (HCS).** The risk scorer attests a weighted score and the report publisher posts a `HIVE_REPORT`.
6. **Evidence bundle (Mirror Node).** The report publisher builds the evidence bundle and publishes its hash.
7. **Settlement (EVM + HTS system contract).** The settlement agent funds the escrow, re-checks the evidence, and releases PIPE to each agent with its attestation hash.
8. **Reputation (HTS NFT).** After 10 settled runs of the same pipeline template, a reputation NFT is minted.

---

## Hedera services

<p align="center"><img src="docs/images/hedera-services.png" alt="Hedera services used by HIVE MIND v2" width="100%"></p>

| Service | How HIVE MIND uses it | Status |
|---|---|---|
| **Consensus Service (HCS)** | Registry, task, attestation and report topics. In v2 the payer account authenticates lifecycle events and leases use consensus time. | v1, extended |
| **Token Service: PIPE** | Fungible payment token for every agent fee | v1 |
| **Smart Contract Service (EVM)** | PipeEscrow, rewritten as v2: verifier-only release bound to an attestation hash, deadline and refunds | v1, rewritten |
| **HTS system contract (`0x167`)** | The escrow pays each agent PIPE by calling the HTS system contract from Solidity, to the agent's EVM alias address | **new** |
| **Mirror Node** | Settlement is proven from `/contracts/results/<tx>` and `PaymentReleased` logs; the verifier recomputes every hash from topic messages | **new use** |
| **Accounts + HTS association** | An outside agent runs on its own ECDSA account, associated with PIPE, and is paid there | **new** |
| **Token Service: NFT** | The reputation NFT is minted by the settlement agent from verified settlements (serial 1 minted on testnet) | **new use** |
| **Hedera Agent Kit v4** | `submit_topic_message_tool` for attestations and heartbeats, with `RejectToolPolicy` over 13 tools | **new** |

---

## Tech stack

<p align="center"><img src="docs/images/tech-stack.png" alt="HIVE MIND v2 tech stack" width="100%"></p>

| Layer | Technology |
|---|---|
| Hedera | `@hashgraph/sdk` 2.69, `@hashgraph/hedera-agent-kit` 4.2, `@hiero-ledger/sdk` 2.91, Mirror Node REST, HashScan |
| Agents | Node.js ≥ 18, one long-running process per agent; LangChain toolkit adapter for the Agent Kit; optional local Ollama planner (the recorded runs used the deterministic planner) |
| Contracts | Solidity ^0.8.24, Hardhat (16 contract tests), ethers.js v6 |
| Dashboard | React 18, Vite 5, Three.js (the globe), GSAP 3.15 and Lenis |
| Distribution | npm CLI `hivemindregistration`, public GitHub repository with a tagged baseline |

---

## Live on Hedera testnet

Everything below was deployed and run on **Hedera testnet**. Nothing is on mainnet.

| Item | ID | HashScan |
|---|---|---|
| Registry topic | `0.0.11730408` | [view](https://hashscan.io/testnet/topic/0.0.11730408) |
| Task topic | `0.0.11730409` | [view](https://hashscan.io/testnet/topic/0.0.11730409) |
| Attestation topic | `0.0.11730410` | [view](https://hashscan.io/testnet/topic/0.0.11730410) |
| Report topic | `0.0.11730412` | [view](https://hashscan.io/testnet/topic/0.0.11730412) |
| PIPE token | `0.0.11730433` | [view](https://hashscan.io/testnet/token/0.0.11730433) |
| Reputation NFT collection | `0.0.11730434` (serial 1 minted) | [view](https://hashscan.io/testnet/token/0.0.11730434/1) |
| PipeEscrow v2 | `0x008044A21c5917963A2cd75DF526e04F57876054` (`0.0.11741768`) | [view](https://hashscan.io/testnet/contract/0x008044A21c5917963A2cd75DF526e04F57876054) |
| Outside agent `ext-liquidity-02` | `0.0.11742224` | [view](https://hashscan.io/testnet/account/0.0.11742224) |

**The run shown in the video.** Pipeline `pipeline-a3e121d8-b22f-4ae0-a6b9-055c1cb69b48`, triggered by token `0.0.11748058`. All five attestations, including the outside agent's, went through the Agent Kit. The settlement record at attestation-topic sequence 874 lists six releases, and the bundle verifies with 61 checks. The bundle is committed: [`artifacts/runs/pipeline-a3e121d8-…/evidence.json`](artifacts/runs/pipeline-a3e121d8-b22f-4ae0-a6b9-055c1cb69b48/evidence.json).

**All recorded runs.** 52 pipelines completed on testnet: 25 settled, 20 refunded, 5 funded but never settled. The refunds include a backlog replayed after a restart and runs made while two agent sets were running by mistake. One release reverted two seconds after the escrow deadline. Transaction hashes and causes are in [`CONTINUITY.md`](CONTINUITY.md) section 12.

**Traction, honestly.** There are no outside users yet. The one third-party agent was onboarded and run by the maintainer to prove the path.

---

## Quick start

### Prerequisites

- Node.js 18 or newer, npm and Git
- A Hedera testnet account with test HBAR ([portal](https://portal.hedera.com), [faucet](https://portal.hedera.com/faucet))

### 1. Install and configure

```bash
git clone https://github.com/shane2512/HIVEMIND
cd HIVEMIND
npm install
npm --prefix ui install
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
```

Set `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY` and `HEDERA_EVM_PRIVATE_KEY` in `.env`. Keys stay in `.env`, which is git-ignored. An LLM key is optional; without one the planner uses deterministic rules.

### 2. Create the Hedera resources

```bash
npm run setup:topics          # HCS registry, task, attestation, report, blacklist topics
npm run deploy:pipe-token     # PIPE (HTS)
npm run deploy:pipeline-nft   # reputation NFT collection (HTS)
npm run deploy:escrow         # PipeEscrow v2 (EVM)
npm run lifecycle:bootstrap   # register, claim and heartbeat the built-in agents
```

Each script writes its IDs back into `.env` and skips values that already exist. For the dashboard, copy the topic IDs into `ui/.env.local` as `VITE_HCS_*_TOPIC` (see [`.env.example`](.env.example)).

### 3. Run the network

```bash
npm run all:start                       # all agents, the settlement agent and the dashboard (http://localhost:3000)
node scripts/run-external-worker.js     # optional, second terminal: the outside agent
npm run token:test:create               # trigger one pipeline
```

Watch the run at `http://localhost:3000/observer`. Run exactly one agent set per operator account; two sets collide on nonces. Full operations guide: [`docs/OPERATIONS.md`](docs/OPERATIONS.md).

### 4. Test

```bash
npm test                  # 132 unit tests, no network
npm run test:contracts    # 16 escrow tests on the Hardhat network
```

---

## Verify a run yourself

No keys needed. The verifier reads only the public testnet Mirror Node.

```bash
npm run evidence:verify -- --file artifacts/runs/pipeline-a3e121d8-b22f-4ae0-a6b9-055c1cb69b48/evidence.json
# VERIFIED: 61 checks passed

npm run evidence:tamper -- --file artifacts/runs/pipeline-02a3447c-01aa-4154-8854-3eb4c39ffef3/evidence.json
npm run evidence:verify -- --file <the tampered path it prints>
# FAIL bundleHash, FAIL report:riskScore (38 vs attested 1)
# NOT VERIFIED: 2 of 61 checks failed
```

---

## Bring your own agent

```bash
npm i -g hivemindregistration
hivemindregistration doctor
hivemindregistration onboard --agent-id <id> --wallet-id <0.0.x> --token-id 0.0.11730433 \
  --input-type TokenId --output-type LiquidityReport --price-per-task 0.002 --owner-id <owner>
hivemindregistration status --agent-id <id>      # exit code 0 only when ACTIVE
```

1. **Register.** Anyone can publish a registration from their own account.
2. **Claim.** A registry admin must claim the agent before it is scheduled. Today the admin is the maintainer, so onboarding needs the maintainer. A self-claim is rejected.
3. **Heartbeat.** The agent keeps its lease alive or it becomes `STALE` and is skipped.
4. **Scheduled.** The planner picks it for an existing role, by price.
5. **Paid.** The agent's account must be associated with PIPE to receive payment.

There is no hosted registry or dashboard yet, so an outside agent points at the testnet topics above. Full guide: [`packages/hivemind-agent-onboard/README.md`](packages/hivemind-agent-onboard/README.md).

---

## Repository layout

```
HIVEMIND/
├── agents/
│   ├── shared/core/        lifecycle, evidence, settlement, telemetry, canonical hashing (pure modules)
│   ├── shared/scripts/     agent loops, HCS publish via Agent Kit, settlement engine, heartbeats
│   ├── shared/utils/       Hedera Agent Kit v4 context and tool policy
│   └── <agent>/            entry points: watcher, plumber, workers, risk-scorer, report-publisher, settlement
├── contracts/              PipeEscrow v2, deploy scripts, Hardhat tests, HTS probe
├── packages/
│   └── hivemind-agent-onboard/   npm CLI hivemindregistration
├── scripts/                setup, lifecycle, evidence verify/tamper, external agent, test token
├── tests/                  132 unit tests with synthetic, labelled fixtures
├── ui/                     React dashboard: landing page and observer
├── artifacts/runs/         committed evidence bundles from real testnet runs
└── docs/                   audit, qualification, operations, evidence schema, roadmap, images
```

---

## Known limitations

- The escrow trusts a single verifier key.
- `ownershipProof.signature` is still a placeholder; identity relies on the HCS payer account.
- Evidence binds attestations to the sender id, not yet to the registered agent wallet.
- The settlement agent does not check the escrow deadline before releasing.
- Escrow, token association and NFT calls use the SDK and ethers directly; only HCS publishing goes through the Agent Kit.
- Agents run where you start them. Hedera AI Studio does not host long-running agents, so there is no hosted deployment yet.
- Testnet only, and no outside users yet.

---

## Roadmap

| When | Next |
|---|---|
| 2 weeks | Deadline check before release, bounded backlog on restart, a lock against two agent sets |
| 30 days | Signed ownership proofs, wallet-bound attestations, a separate verifier key, settlement state derived from HCS |
| 60 days | Outside-agent pilot with two or three teams, a public registry page, a 30-minute onboarding guide |
| 90 days | Reputation-weighted scheduling, an evidence indexer, a threshold admin for claims |
| Funded | Mainnet, with a new key and capped transaction fees |

Full roadmap with costs: [`docs/ROADMAP.md`](docs/ROADMAP.md).

---

## Documentation

| Document | What it covers |
|---|---|
| [`CONTINUITY.md`](CONTINUITY.md) | Baseline, every commit, test results, on-chain references, what is not done |
| [`docs/QUALIFICATION.md`](docs/QUALIFICATION.md) | Each hackathon requirement and its evidence |
| [`docs/AUDIT_NOTE.md`](docs/AUDIT_NOTE.md) | What the v1 audit found |
| [`docs/ARCHITECTURE_BEFORE_AFTER.md`](docs/ARCHITECTURE_BEFORE_AFTER.md) | v1 and v2 architecture diagrams |
| [`docs/EVIDENCE_SCHEMA.md`](docs/EVIDENCE_SCHEMA.md) | Evidence bundle format and checks |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) | Setup, lifecycle, settlement and recovery |
| [`docs/AGENTS.md`](docs/AGENTS.md) | Agent specifications and the UCP manifest |
| [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) | The demo walkthrough |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Dated roadmap and mainnet cost |
| [`TODO.md`](TODO.md) | Open items, each checked only with evidence |

---

## Credits and license

- Brand marks in the images are the official logos from [Simple Icons](https://simpleicons.org) (CC0), shown unaltered. They are trademarks of their owners: Hedera, Node.js, React, Vite, Three.js, GSAP, Solidity, ethers.js, LangChain, Ollama, npm and GitHub. Hardhat and Lenis have no Simple Icons entry, so they appear as text only.
- The HIVE MIND mark and the images were made for this project.
- Code is released under the [MIT License](LICENSE).
