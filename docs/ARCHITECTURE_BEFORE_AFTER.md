# Architecture: before and after ETHGlobal

Baseline: tag `pre-ethglobal-agntmrkt` (`afc3c77`). Each "after" statement names the file that implements it.
Items that have only been exercised by unit tests, and not yet on a live testnet, are marked **(unit tested)**.

## Before

```mermaid
flowchart TD
  A[Hedera token activity] --> B[Watcher]
  B --> C[HCS task topic]
  C --> D[Plumber]
  D -->|reads AGENT_MANIFEST only| R[(HCS registry topic)]
  D --> E[Wallet, Sentiment, Liquidity agents]
  E --> F[Risk Scorer]
  F --> G[Report Publisher]
  G --> H[HCS report topic]
  G -->|hardcoded totalPipeSettled 0.013| I[PIPELINE_COMPLETE]
  J[PipeEscrow v1: anyone can release] -.not called by any agent.- G
```

## After

```mermaid
flowchart TD
  A[Hedera token activity] --> B[Watcher]
  B --> C[HCS task topic]
  C --> D[Lifecycle-aware Plumber]
  R[(HCS registry topic: REGISTER, CLAIMED, HEARTBEAT, REVOKED, MANIFEST)] --> L[Lifecycle reducer]
  L -->|ACTIVE agents only| D
  D --> E[Parallel specialist agents]
  E --> F[Risk Scorer]
  F --> G[Report Publisher]
  G --> H[HCS report topic]
  G --> V[Evidence bundle builder]
  V -->|compact EVIDENCE_BUNDLE| T[(HCS attestation topic)]
  V -->|full JSON| ART[artifacts/runs/pipelineId/evidence.json]
  T --> S[Settlement agent]
  S -->|re-verifies against Mirror Node| V2[Evidence verifier]
  S -->|verifier-only release with attestation hash| X[PipeEscrow v2]
  S -->|SETTLEMENT_RECORD| T
  S -->|reputation NFT per template| N[Pipeline NFT]
  T --> UI[Observer dashboard: Network Health]
  R --> UI
```

## What changed at each layer

| Layer | Before | After | Where |
|---|---|---|---|
| Agent identity and state | Only `AGENT_MANIFEST` read. Register, claim, heartbeat and revoke were published but ignored. | State derived from the full registry history: register, claim by an admin, heartbeat lease, revoke, expiry, re-registration. Payer account checked. **(unit tested)** | `agents/shared/core/lifecycle.mjs` |
| Registry reads | Latest 200 messages | Full ascending read with pagination, incremental sync, bounded by `maxMessages`, payer included | `agents/shared/scripts/hcs-read.js`, `plumber-registry.js` |
| Scheduling | Any manifest | `ACTIVE` agents only (`HIVEMIND_LIFECYCLE_MODE=enforce`). `legacy` mode keeps the old behaviour for comparison. | `plumber-loop.js`, `plumber-registry.js` |
| Liveness | None | Every agent publishes `AGENT_HEARTBEAT`; lease capped by `LIFECYCLE_HEARTBEAT_MAX_AGE_SEC` | `agents/shared/scripts/heartbeat.js` |
| Attestation hash | `sha256(JSON.stringify(summary))`, key-order dependent, never re-checked | Canonical JSON hash with `hashAlgorithm`; recomputed by every consumer | `agents/shared/core/canonical.mjs`, `phase4-utils.js` |
| Run record | None | Deterministic evidence bundle plus compact HCS reference; independent verifier | `agents/shared/core/evidence.mjs`, `docs/EVIDENCE_SCHEMA.md` |
| `PIPELINE_COMPLETE` | `allAttestationsVerified: true` and `totalPipeSettled: '0.013'` constants | Verified flag from a real rebuild; settled amount `0.000`, settlement reported separately | `report-publisher-loop.js` |
| Settlement | Escrow scripts existed, no agent called them | Settlement agent funds each blueprint, verifies the evidence against HCS, then releases per agent with the attestation hash. **(unit tested; live run pending)** | `agents/shared/scripts/settlement-engine.js`, `settlement-loop.js` |
| Escrow contract | `releasePayment(pipelineId, wallet)` open to anyone, wallet-keyed payees | Verifier-only, attestation hash required and stored, agentId-keyed payees, no release after timeout. 12 hardhat tests pass. | `contracts/PipeEscrow.sol` |
| Reputation | Counted per `pipelineId`, so the threshold of 10 was unreachable | Counted per pipeline template after verified settlement, NFT metadata bound to the evidence hash. **(unit tested)** | `settlement.mjs` (`templateKey`), `settlement-engine.js` |
| Dashboard | Hardcoded agent count fallback of 7, `PIPE Settled` summed a constant | Network Health tab: lifecycle state, heartbeat age, queue depth, stage, duration, evidence, settlement. Missing data shows "unavailable". | `ui/src/components/NetworkHealth.jsx`, `agents/shared/core/telemetry.mjs` |

## Message schema changes

| Message | Change |
|---|---|
| `PIPELINE_BLUEPRINT.payload.stages[]` | adds `walletId` (from the manifest) |
| `PIPELINE_BLUEPRINT.payload.lifecycle` | new: mode, registry sequence, state of each selected agent at planning time |
| `TASK_ATTESTATION.payload` | adds `hashAlgorithm`; `outputHash` is the canonical hash |
| `PIPELINE_COMPLETE.payload` | adds `evidenceStatus`, `evidenceBundleHash`, `evidenceSequence`, `settlementStatus`; `allAttestationsVerified` and `totalPipeSettled` are now real |
| `EVIDENCE_BUNDLE` (new) | compact reference to a bundle, on the attestation topic |
| `SETTLEMENT_RECORD` (new) | `FUNDED`, `SETTLED`, `PARTIAL_PAYMENT`, `PARTIAL_TIMEOUT` with transaction hashes, on the attestation topic |

## HCS changes

No new topics. `EVIDENCE_BUNDLE` and `SETTLEMENT_RECORD` share the attestation topic. Readers that filter on `TASK_ATTESTATION` are unaffected.
Evidence publication is idempotent: the service looks for an existing message with the same `pipelineId` and `bundleHash` before publishing.

## Payment, escrow and reputation changes

```mermaid
sequenceDiagram
  participant P as Plumber
  participant S as Settlement agent
  participant E as PipeEscrow v2
  participant A as Agents
  participant M as Mirror Node
  P->>S: PIPELINE_BLUEPRINT (HCS)
  S->>E: fund(pipelineId, agentIds, wallets, fees)
  A->>M: TASK_ATTESTATION (HCS)
  S->>M: rebuild evidence, verify every message
  alt evidence COMPLETED and verified
    S->>E: releasePayment(pipelineId, agentId, attestationHash) per agent
    S->>M: SETTLEMENT_RECORD SETTLED
  else evidence incomplete after soft deadline
    S->>E: release only attested agents with attested upstream
  else timeout
    S->>E: claimTimeout, remainder returns to payer
  end
```

Safety rules enforced in code and tests: no release on unverified evidence; one release per agent (on-chain `paid` flag is the source of truth, so a restart cannot pay twice);
no plumber fee unless the whole run is `COMPLETED`; no release after the escrow timeout.

## Protocol responsibility table

| Service | Responsibility | Not responsible for |
|---|---|---|
| HCS | Ordered, timestamped record of lifecycle events, tasks, attestations, reports, evidence references, settlement records | Storing large payloads (hash plus artifact path instead) |
| Mirror Node | Independent read path for verification and the dashboard | Authority: it is trusted for reads only; the verifier fails closed when it is unreachable |
| HTS | PIPE token, Pipeline NFT reputation | Deciding who is paid |
| Hedera EVM | Locks funds, pays fixed wallets, enforces verifier-only release and timeout | Reading HCS (it cannot; it trusts the verifier key) |

## Why the change is substantive

The baseline agents already exchange HCS messages, but the registry events did not affect scheduling, the attestation hashes were never re-checked,
no code ran the escrow, and `PIPELINE_COMPLETE` reported a settlement that never happened. The new work closes each of those gaps with enforced behaviour,
tests that include the failure paths, and a verifier that anyone can run.

## Known limits

- The escrow contract trusts its verifier key; it cannot read HCS.
- `ownershipProof.signature` in `AGENT_REGISTER` is still a placeholder. Identity is enforced through the Hedera payer account of each HCS message, not through a signature over the challenge.
- Evidence proves what was published and that it is consistent, not that an agent's analysis is correct.
- Live testnet evidence for lifecycle, evidence and settlement is listed in `CONTINUITY.md` once recorded.
