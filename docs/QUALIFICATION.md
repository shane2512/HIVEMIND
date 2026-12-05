# Qualification checklist

How this submission meets each requirement of the "Built on Hedera: Continuity" track, with the evidence and the honest status.
Commit-pinned links use `99352ea`; the Agent Kit work is in `c439863`. Baseline: tag `pre-ethglobal-agntmrkt`, commit `afc3c77`.

## Requirements

| Requirement | Status | Evidence |
|---|---|---|
| The project existed before the event, in some form on Hedera | Met | The baseline tag holds the earlier build: HCS registry, task, attestation and report topics, a PIPE HTS token, Pipeline NFTs, a Hedera EVM escrow, Mirror Node reads, an observer dashboard and an onboarding package. The earlier testnet topic IDs (`0.0.8265605` to `0.0.8265609`) are listed in [`CONTINUITY.md`](../CONTINUITY.md) section 6. |
| Substantive new work during the event: new features, new Hedera services, or a significant architectural change. Polish and bug fixes alone do not qualify | Met | Five features that change behavior, listed below, plus a new settlement architecture. 21 commits and 125 files since the baseline ([compare](https://github.com/shane2512/HIVEMIND/compare/pre-ethglobal-agntmrkt...main)). The UI redesign is polish and is not counted here. |
| Public GitHub repo; README separates what existed from what is new; commit history or diff as backup | Met | The repository is public. [`README.md`](../README.md) has "what existed before" and "what is new" sections, a before/after table, a compare link and commit-pinned file links. [`CONTINUITY.md`](../CONTINUITY.md) lists every commit. The pre-change audit is [`AUDIT_NOTE.md`](AUDIT_NOTE.md). |
| Demo video of five minutes or less, focused on the new work | **Recorded, not uploaded** | A 1 min 48 s screen recording exists locally: new work first, then one live testnet pipeline in the dashboard, its evidence verification and settlement record. It needs an upload and a link here. A longer motion-graphic video is planned. The timed script is [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md). |

## The new work, and why it is more than polish

Each item below changes what the system does, not how it looks. Each was run on Hedera testnet.

1. **Lifecycle governance.** At the baseline, registry lifecycle events were published but ignored when scheduling. Now the plumber derives each agent's state from HCS events, so stale and revoked agents are never planned, only admin accounts can claim an agent, and leases expire on consensus time. Live proof: `artifacts/runs/lifecycle-demo-*/lifecycle-demo.json`.
2. **Verifiable evidence bundles.** At the baseline, attestation hashes were never recomputed. Now every run produces a bundle whose hashes anyone can recheck against the Mirror Node (`npm run evidence:verify`, 61 checks). A copy with one number edited fails 2 checks.
3. **Attestation-bound settlement.** At the baseline, the escrow was never called, `PIPELINE_COMPLETE` hard-coded a settled amount, and anyone could release funds. Now a settlement agent funds the escrow, verifies the evidence, and releases PIPE per agent with the attestation hash, through a verifier-only contract that pays through the HTS system contract. Live proof: payment transactions in `CONTINUITY.md` section 12.
4. **Operational telemetry.** Heartbeats, lease state, queue depth, stage, duration and failures, derived only from HCS and shown in the observer.
5. **Third-party agent onboarding.** A role-based planner lets an outside agent fill a slot, and onboarding uses the same lifecycle rules as the built-in agents. An agent on its own account was scheduled, attested and paid in four settled pipelines.

6. **Hedera Agent Kit v4 in the runtime.** At the baseline the kit was initialized and never called. Now every agent publishes its attestations and heartbeats through the kit's `submit_topic_message_tool`, with a one-tool allowlist and a `RejectToolPolicy` that blocks 13 fund-moving tools (tested with the real kit). Live proof: one pipeline, `pipeline-d1eb7d13-…`, with all five attestations published through the kit, settled with six releases and a bundle that verifies (`CONTINUITY.md` section 12). Escrow, HTS and NFT actions are still direct SDK or ethers calls.

## Extra points

| Item | Status | Honest note |
|---|---|---|
| Real users, traction, or deployment beyond the demo | **Partly** | Deployed on testnet, with 52 recorded pipelines. There are no external users. The third-party agent was run by the maintainer. Nothing is on mainnet. |
| Newly integrated Hedera services not in the original build | Met, modestly | The Hedera Agent Kit v4 (HCS publishing with tool policies), the HTS system contract called from the escrow, Mirror Node contract results and logs as settlement proof, ECDSA accounts with HTS association for outside agents, and NFT minting driven by verified settlements. See the table in the README. No entirely new service family was added. |
| A clear roadmap | Met | [`ROADMAP.md`](ROADMAP.md): dated, with owners of the risk and the cost of a mainnet step. |

## Known weaknesses a reviewer should expect

- Of 52 recorded pipelines, 25 settled, 20 were refunded and 5 never settled. The refunds include a backlog replayed after a restart and runs made while two agent sets were running by mistake.
- One release reverted ("Pipeline timed out") two seconds after the escrow deadline. The contract behaved correctly, but the agent should check the deadline first.
- The escrow trusts one verifier key. Ownership signatures are still placeholders.
- No video and no hosted dashboard yet.

## What would strengthen the submission most, in order

1. Record the demo video from [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md).
2. Get one real outside agent onboarded, and record it.
3. Host the dashboard (a static build of `ui/`).
4. Fix the deadline check in the settlement agent.
