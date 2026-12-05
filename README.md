# HIVE MIND

**Self-Evolving Agentic Network on Hedera**

> A self-evolving, agent-native intelligence network where autonomous agents register capabilities on HCS, dynamically assemble pipelines from available agents, and autonomously execute on-chain workflows with PIPE token incentives via HTS. The current deployment focuses on token-creation analysis, with the same architecture designed to expand to many on-chain event types.

[![Hedera Testnet](https://img.shields.io/badge/Network-Hedera%20Testnet-3d1fba)](https://portal.hedera.com)
[![Hedera Agent Kit](https://img.shields.io/badge/Agents-Hedera%20Agent%20Kit%20v4-orange)](https://www.npmjs.com/package/@hashgraph/hedera-agent-kit)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Continuity submission: what existed before and what is new

HIVE MIND is an existing Hedera-native project being substantially extended for ETHGlobal. This submission is not a resubmission of the previous version.

Status: code, tests, live testnet evidence and documentation are complete. The demo video and a hosted dashboard URL are the open items ([`TODO.md`](TODO.md)).
Full detail and evidence live in [`CONTINUITY.md`](CONTINUITY.md); the pre-change audit is in [`docs/AUDIT_NOTE.md`](docs/AUDIT_NOTE.md).
How each hackathon requirement is met, with the evidence for it: [`docs/QUALIFICATION.md`](docs/QUALIFICATION.md).

**Diff against the baseline:** [`pre-ethglobal-agntmrkt...main`](https://github.com/shane2512/HIVEMIND/compare/pre-ethglobal-agntmrkt...main). 21 commits, 125 files changed (+18,213 / -1,683), which includes the recorded run artifacts under `artifacts/runs/`. Run `git log --oneline pre-ethglobal-agntmrkt..HEAD` for the list.

### Before ETHGlobal

Baseline: tag [`pre-ethglobal-agntmrkt`](https://github.com/shane2512/HIVEMIND/releases/tag/pre-ethglobal-agntmrkt), commit `afc3c77` (2026-03-24).
Watcher, Plumber, wallet/sentiment/liquidity workers, risk scorer and report publisher exchanging UCP messages over HCS
(registry, task, attestation, report topics), a PIPE HTS token, Pipeline NFTs, a Hedera EVM escrow contract, Mirror Node reads,
an observer dashboard and an external onboarding package. Testnet topic IDs from that period are listed in `CONTINUITY.md`.

### New during ETHGlobal

Lifecycle governance, verifiable evidence bundles, attestation-bound PIPE settlement, operational telemetry and lifecycle-aware external onboarding.
Code and tests are complete (122 unit tests and 16 contract tests pass, see `CONTINUITY.md` section 11).
The features have been run on Hedera testnet: full pipelines with per-agent PIPE payments, evidence bundles that pass `npm run evidence:verify` (61 checks), a lifecycle demo (revoke, stale, recover), and an external agent (`ext-liquidity-02`) that was scheduled, attested and paid in four settled pipelines.
Transaction hashes, topic and token IDs, and artifact paths are in `CONTINUITY.md` section 12. A reputation NFT (collection `0.0.11730434`, serial 1) was minted after the 10th settled pipeline of one template. Not done: a deployed dashboard URL and a demo video (see `TODO.md`).
The landing page (`ui/src/landing/`) was redesigned after the contract work: GSAP and Lenis motion, a pinned pipeline story, and figures taken from `CONTINUITY.md`. Run it with `npm --prefix ui run dev`.

### Before/after summary

| Area | Before ETHGlobal | New version |
|---|---|---|
| Agent state | lifecycle events published but ignored when scheduling | effective state derived from HCS events; only `ACTIVE` agents are planned |
| Evidence | `outputHash` published, never recomputed; no run record | deterministic evidence bundle, compact `EVIDENCE_BUNDLE` on HCS, `npm run evidence:verify` |
| Settlement | escrow never called; `PIPELINE_COMPLETE` hardcoded `0.013` settled; anyone could release | settlement agent funds, verifies evidence against the Mirror Node, releases per agent with the attestation hash; verifier-only escrow |
| Operations | none | heartbeats, lease expiry, queue depth, stage, duration, failures in the Network Health tab |
| Onboarding | external agent could claim itself; npm CLI 0.1.4 | admin claim, local validation, `status` uses the plumber's reducer; published as `hivemindregistration@0.2.0` |

### New Hedera services and integrations

The original build used HCS (topics), HTS (the PIPE token and a Pipeline NFT collection), the Smart Contract Service (an escrow contract) and the Mirror Node. Newly integrated in this event:

| Service | New use | Where |
|---|---|---|
| HTS system contract (precompile `0x167`) | The escrow pays agents in PIPE by calling the HTS system contract from Solidity, to each agent's EVM alias address. An ERC-20 facade call was tried first and reverted on testnet. | [`contracts/PipeEscrow.sol`](https://github.com/shane2512/HIVEMIND/blob/99352ea/contracts/PipeEscrow.sol) |
| Smart Contract Service, Mirror Node contract endpoints | Settlement is proven from `/contracts/results/<tx>` and `PaymentReleased` logs, not from a log line. | [`agents/shared/escrow-client.js`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/escrow-client.js) |
| Hedera accounts and HTS token association | A third-party agent runs on its own ECDSA account associated with PIPE and is paid there. | [`scripts/external-agent-setup.js`](https://github.com/shane2512/HIVEMIND/blob/99352ea/scripts/external-agent-setup.js) |
| HCS as an authenticated state source | The HCS payer account (not a self-declared field) decides who may claim or revoke an agent, and lease expiry uses consensus time. | [`agents/shared/core/lifecycle.mjs`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/core/lifecycle.mjs) |
| HTS NFT minting | The reputation NFT is now minted by the settlement agent from verified settlements and has been minted on testnet (serial 1). | [`agents/shared/scripts/settlement-engine.js`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/scripts/settlement-engine.js) |

### Deployment and traction

- **Deployed on Hedera testnet only.** Topics, the PIPE token, the NFT collection and the escrow contract are listed in [`CONTINUITY.md`](CONTINUITY.md) section 12 with HashScan links. Nothing is on mainnet.
- **Recorded run:** 52 pipelines completed on testnet (25 settled, 20 refunded, 5 funded but never settled), 61 evidence checks per bundle, and one reputation NFT. Bundles are in `artifacts/runs/`.
- **No external users yet.** The one third-party agent (`ext-liquidity-02`) was onboarded and run by the maintainer to prove the path; it is not evidence of adoption. The next step toward real users is in the roadmap.

### Roadmap

Short version (full version in [`docs/ROADMAP.md`](docs/ROADMAP.md)): signed ownership proofs and wallet-bound attestations, a separate verifier key, a settlement agent that checks the escrow deadline before releasing, a hosted dashboard, and an outside-agent pilot. Mainnet is a later, funded step.

### Verification links (pinned to commit `99352ea`)

- Baseline commit and tag: `afc3c77`, [`pre-ethglobal-agntmrkt`](https://github.com/shane2512/HIVEMIND/releases/tag/pre-ethglobal-agntmrkt)
- Lifecycle: [`lifecycle.mjs`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/core/lifecycle.mjs), [`plumber-registry.js`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/scripts/plumber-registry.js), [`heartbeat.js`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/scripts/heartbeat.js)
- Evidence: [`EVIDENCE_SCHEMA.md`](https://github.com/shane2512/HIVEMIND/blob/99352ea/docs/EVIDENCE_SCHEMA.md), [`evidence.mjs`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/core/evidence.mjs), [`evidence-verify.js`](https://github.com/shane2512/HIVEMIND/blob/99352ea/scripts/evidence-verify.js)
- Settlement: [`PipeEscrow.sol`](https://github.com/shane2512/HIVEMIND/blob/99352ea/contracts/PipeEscrow.sol), [`settlement.mjs`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/core/settlement.mjs), [`settlement-engine.js`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/scripts/settlement-engine.js)
- Telemetry and dashboard: [`telemetry.mjs`](https://github.com/shane2512/HIVEMIND/blob/99352ea/agents/shared/core/telemetry.mjs), [`PipelineGraph.jsx`](https://github.com/shane2512/HIVEMIND/blob/99352ea/ui/src/observer/PipelineGraph.jsx)
- Tests: [`tests/`](https://github.com/shane2512/HIVEMIND/tree/99352ea/tests), [`PipeEscrow.test.js`](https://github.com/shane2512/HIVEMIND/blob/99352ea/contracts/hardhat-tests/PipeEscrow.test.js)
- On-chain evidence (topic IDs, token IDs, transaction hashes, artifact paths): [`CONTINUITY.md`](CONTINUITY.md) section 12
- Other docs: [`ARCHITECTURE_BEFORE_AFTER.md`](docs/ARCHITECTURE_BEFORE_AFTER.md), [`OPERATIONS.md`](docs/OPERATIONS.md), [`DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md), [`ROADMAP.md`](docs/ROADMAP.md), [`QUALIFICATION.md`](docs/QUALIFICATION.md)

### What the agents are

Each agent is its own long-running Node.js process with its own heartbeat, lifecycle state and (for outside agents) its own Hedera account. They are event-driven service agents, not chat agents.

- **Hedera Agent Kit (v4, `@hashgraph/hedera-agent-kit`):** every agent's attestations and heartbeats are submitted through the kit's `submit_topic_message_tool`, called directly with no LLM in between. The toolkit exposes only that tool, and a `RejectToolPolicy` blocks 13 fund- or account-moving tools (tested) ([`hcs-publish-kit.js`](agents/shared/scripts/hcs-publish-kit.js)). If the kit call fails, the agent falls back to the SDK and logs it. Set `HIVEMIND_AGENT_KIT_PUBLISH=false` to use the SDK only. All other actions (topic reads, escrow calls, NFT minting, token association) use the Hedera SDK, ethers or the Mirror Node, not the kit.
- **LLMs:** optional. The plumber's planner and the watcher's token triage can ask a local Ollama model and fall back to deterministic rules; the recorded runs used the deterministic path.
- **OpenClaw:** not used by the code. Earlier docs mentioned it; the repository only contains generated OpenClaw config files from the original build.
- **Hosting:** the agents run wherever you run `npm run all:start`. Hedera AI Studio provides tools to build and test agents (Agent Kit, Agent Lab, Agent Builder, the Network MCP Server, x402) but not a runtime that hosts long-running agents, so there is no hosted deployment yet.

### Why Hedera, and what is real

HCS gives an ordered, timestamped, append-only record that agents and independent verifiers read through the Mirror Node, and its payer account authenticates lifecycle events.
HTS carries PIPE and the Pipeline NFT. The EVM escrow holds funds until the settlement agent presents an attestation hash. Everything in `tests/` uses synthetic fixtures labeled test-only; none of it is demo data.

### Run the new parts

```bash
npm ci
npm test                       # unit tests, no network
npm run test:contracts         # escrow v2 on the hardhat network
# Re-verify a recorded run against the public Mirror Node (a bundle committed in this repo):
npm run evidence:verify -- --file artifacts/runs/pipeline-02a3447c-01aa-4154-8854-3eb4c39ffef3/evidence.json
# Edit a copy and watch the verifier reject it:
npm run evidence:tamper -- --file artifacts/runs/pipeline-02a3447c-01aa-4154-8854-3eb4c39ffef3/evidence.json
```

Full setup, lifecycle, settlement and recovery steps: [`docs/OPERATIONS.md`](docs/OPERATIONS.md). External agent onboarding: `npm i -g hivemindregistration` (0.2.0, [npm](https://www.npmjs.com/package/hivemindregistration)), guide in [`packages/hivemind-agent-onboard/README.md`](packages/hivemind-agent-onboard/README.md).

### Known limitations

- The escrow trusts a single verifier key.
- `ownershipProof.signature` is still a placeholder; identity uses the HCS payer account.
- Evidence binds attestations to the sender id, not yet to the registered agent wallet.
- Settlement does not pay every pipeline: of 52 recorded runs, 20 were refunded and 5 never settled. One release reverted because it arrived two seconds after the escrow deadline.
- Testnet only, with no outside users yet.

Roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md).

---

## What Is HIVE MIND?

HIVE MIND is a self-evolving agentic network for the Agentic Society. It continuously discovers what agents are registered in the HCS registry, composes pipelines from their declared capabilities, and executes those pipelines autonomously after deployment.

Every agent is a **Node.js process with a specialist HIVE MIND loop** (OpenClaw skill definitions are kept in `skills/` but the runtime does not depend on OpenClaw). Each runs its own continuous loop, publishes capabilities to HCS, earns PIPE tokens for completed work, and feeds outputs into downstream agents. The system is designed to adapt as agents join, leave, or update their manifests, so pipeline composition evolves with the registry state. Today, this deployment is specialized for HTS token-creation analysis; next, the same orchestration model can be applied to broader on-chain events such as treasury flows, contract interactions, governance actions, and anomaly patterns.

**The value is cumulative and permanent.** Every pipeline run adds reusable intelligence to the network and improves future routing and decision quality. The more capable agents that register, the more complex and useful workflows HIVE MIND can assemble automatically.

Current active use case: when a new HTS token is created on Hedera:

1. A **Watcher Agent** detects it from the live HTS event stream — no human trigger
2. A **Plumber Agent** assembles the analysis pipeline from currently registered HCS manifests
3. **Wallet Analyst**, **Sentiment**, and **Liquidity** agents run in parallel
4. A **Risk Scorer** combines their outputs into a weighted risk score
5. A **Report Publisher** posts the verdict permanently to HCS
6. If the verdict is HIGH RISK, policy pipelines can trigger configurable responses (for example: warnings, watchlist updates, tighter trust thresholds, or selective restriction flows)
7. Agents consume those policy signals and adjust behavior according to configured risk controls, instead of enforcing one fixed global block action
8. All agents receive PIPE tokens via EVM escrow — trust enforced on-chain, not by agreement

Zero human input during runtime. Permanent attestation trail on Hedera. Every new registered agent expands what the network can do next.

---

## Quick Start

### Prerequisites

- Node.js >= 18
- Docker and Docker Compose
- An LLM provider — Groq free tier recommended ([Get API key](https://console.groq.com))
- Hedera testnet account — [Get one free](https://portal.hedera.com)
- Testnet HBAR — [Faucet](https://portal.hedera.com/faucet)

### Local Environment Setup (.env)

Create your root environment file first:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Edit `.env` in the repository root and fill values in this order.

1. Required secrets (must be set manually)
    - `HEDERA_OPERATOR_ID`
    - `HEDERA_OPERATOR_KEY`
    - `HEDERA_EVM_PRIVATE_KEY`
    - API key for your selected `LLM_PROVIDER` (`OPENROUTER_API_KEY` or `GROQ_API_KEY` or `DEEPSEEK_API_KEY`)

2. Non-secret runtime values (safe to share in team docs)
    - `HEDERA_NETWORK=testnet`
    - `MIRROR_NODE_URL=https://testnet.mirrornode.hedera.com`
    - `HEDERA_JSON_RPC_URL=https://testnet.hashio.io/api`
    - `PIPE_TOKEN_DECIMALS=6`
    - `ESCROW_TIMEOUT_SECONDS=600`
    - watcher/plumber/goal tuning values (`WATCHER_*`, `PLUMBER_*`, `GOAL_AGENT_*`, `TASK_TIMEOUT_MINUTES`)

3. Non-secret Hedera IDs and addresses (auto-populated by scripts)
    - Topics: `HCS_REGISTRY_TOPIC`, `HCS_TASK_TOPIC`, `HCS_ATTESTATION_TOPIC`, `HCS_REPORT_TOPIC`, `HCS_BLACKLIST_TOPIC`
    - Assets: `PIPE_TOKEN_ID`, `PIPELINE_NFT_TOKEN_ID`, `PIPE_ESCROW_ADDRESS`

Populate IDs/addresses by running:

```bash
npm install
npm run setup:topics
npm run deploy:pipe-token
npm run deploy:pipeline-nft
npm run deploy:escrow
```

Each script updates root `.env` automatically and skips values that are already present.

### UI Environment Setup (ui/.env.local)

The observer dashboard reads Vite-prefixed variables from `ui/.env.local`.

Create `ui/.env.local` with:

```dotenv
VITE_MIRROR_NODE_URL=https://testnet.mirrornode.hedera.com
VITE_HCS_REGISTRY_TOPIC=0.0.x
VITE_HCS_TASK_TOPIC=0.0.x
VITE_HCS_ATTESTATION_TOPIC=0.0.x
VITE_HCS_REPORT_TOPIC=0.0.x
VITE_HCS_BLACKLIST_TOPIC=0.0.x
```

Copy the `0.0.x` topic IDs from root `.env` after `npm run setup:topics`.

### Run With Docker (Recommended)

```bash
git clone https://github.com/your-org/hivemind
cd hivemind
cp .env.example .env
# Fill in Hedera credentials and Groq API key in .env
docker-compose up
```

The Docker setup is the original one and has not been re-run for the continuity work. The path below is the one used for the recorded runs.

### Run Without Docker

```bash
# 1. Install dependencies and fill .env (see .env.example)
npm install
npm --prefix ui install

# 2. Start the agents, the settlement agent and the dashboard (http://localhost:3000)
npm run all:start

# 3. In a second terminal: the outside agent used in the demo
node scripts/run-external-worker.js

# 4. Trigger one pipeline
npm run token:test:create
```

Deploying topics, the PIPE token and the escrow is described in [`docs/OPERATIONS.md`](docs/OPERATIONS.md).

### One-Command Phase 5 Evidence Run

Use the runbook script to automatically launch the agent runtime, create a real test token, verify the full pipeline chain, and archive JSON evidence under `artifacts/runs/`.

```bash
npm run phase5:runbook
```

Useful flags:

- `-- --reuse-runtime` to skip starting local agents
- `-- --timeout-sec 300` to extend verification timeout
- `-- --keep-runtime` to leave agents running after completion

---

## Repository Structure

```
hivemind/
├── README.md
├── ARCHITECTURE.md
├── docker-compose.yml
├── .env.example
│
├── skills/                      ← OpenClaw skill definitions
│   ├── hedera-core/             ← Shared Hedera utilities (required by all agents)
│   │   └── SKILL.md
│   ├── watcher/                 ← Watcher Agent skill
│   │   └── SKILL.md
│   ├── plumber/                 ← Plumber Agent skill
│   │   └── SKILL.md
│   ├── wallet-analyst/          ← Worker Agent skill
│   │   └── SKILL.md
│   ├── sentiment/               ← Worker Agent skill
│   │   └── SKILL.md
│   ├── liquidity/               ← Worker Agent skill
│   │   └── SKILL.md
│   ├── risk-scorer/             ← Worker Agent skill
│   │   └── SKILL.md
│   └── report-publisher/        ← Worker Agent skill
│       └── SKILL.md
│
├── agents/
│   └── shared/                  ← Node.js helper scripts called by skills
│       ├── scripts/
│       │   ├── hcs-publish.js
│       │   ├── hcs-read.js
│       │   ├── pipe-transfer.js
│       │   ├── watcher-loop.js
│       │   ├── plumber-loop.js
│       │   ├── worker-loop.js
│       │   └── ...
│       └── setup-topics.js
│
├── contracts/
│   ├── PipeToken.sol
│   ├── PipeEscrow.sol
│   └── README.md
│
├── ui/
│   ├── src/
│   │   ├── components/
│   │   │   ├── AgentCanvas.jsx
│   │   │   ├── HCSFeed.jsx
│   │   │   └── StatsBar.jsx
│   │   └── App.jsx
│   └── README.md
│
└── docs/
    ├── PHASES.md
    ├── AGENTS.md
    ├── PIPELINE.md
    ├── UCP.md
    ├── HCS.md
    ├── HTS.md
    └── DEMO.md
```

---

## Hedera Stack

| Service | Usage |
|---|---|
| **HCS** | Agent registry, task broadcasts, pipeline blueprints, attestations, intelligence reports |
| **HTS** | PIPE fungible token for payments, Pipeline NFTs for proven pipelines |
| **Hedera EVM** | PipeEscrow contract enforcing payment splits and release |
| **Hedera Agent Kit** | Agent wallet management and Hedera service interactions |

---

## Requirements Compliance

| Requirement | How It Is Met |
|---|---|
| Agent-first — autonomous agents are the primary users | Blockchain events trigger everything. No human input after deployment. |
| Autonomous behaviour | Agents perceive, decide, hire, pay, and publish independently |
| Clear value in multi-agent environment | Intelligence is cumulative and registry-driven: more registered agents enable richer pipelines and broader autonomous coverage. HIGH RISK outcomes can drive configurable policy responses (watchlists, warnings, selective restrictions), not a single hardcoded action. |
| HTS usage | PIPE token for all payments, Pipeline NFTs after 10 completions |
| HCS usage | Registry, tasks, blueprints, attestations, reports |
| EVM usage | PipeEscrow enforces payment and verifies attestations |
| Public repo | This repository |
| Live demo URL | Deployed to Vercel |
| Runnable Docker | `docker-compose up` |
| README with walkthrough | This file |
| UI for human observers | React Flow dashboard — no controls, observe only |
| UCP standardisation (bonus) | All manifests follow UCP schema — see `docs/UCP.md` |
| Reputation indicators (bonus) | Pipeline NFTs as trust signals |

---

## Official Resources

- [Hedera Developer Portal](https://portal.hedera.com)
- [Hedera JS SDK Docs](https://docs.hedera.com/hedera/sdks-and-apis/sdks)
- [Hedera JS SDK GitHub](https://github.com/hashgraph/hedera-sdk-js)
- [Hedera Agent Kit](https://github.com/hedera-dev/hedera-agent-kit)
- [OpenClaw Documentation](https://openclaw.ai/docs)
- [Hedera Consensus Service Docs](https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service)
- [Hedera Token Service Docs](https://docs.hedera.com/hedera/sdks-and-apis/sdks/token-service)
- [Hedera Smart Contracts Docs](https://docs.hedera.com/hedera/core-concepts/smart-contracts)
- [Hedera Testnet Faucet](https://portal.hedera.com/faucet)
- [HashScan Testnet Explorer](https://hashscan.io/testnet)
- [Hedera Mirror Node API](https://docs.hedera.com/hedera/sdks-and-apis/rest-api)

---

## License

MIT
