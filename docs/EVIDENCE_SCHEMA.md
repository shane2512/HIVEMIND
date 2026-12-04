# Evidence schema

An evidence bundle is a deterministic record of one pipeline run. Every field comes from HCS messages (sequence numbers, consensus
timestamps, content hashes), so anyone with Mirror Node access can rebuild the same bundle and get the same `bundleHash`.

Code: [`agents/shared/core/evidence.mjs`](../agents/shared/core/evidence.mjs) (builder, compact form, verifier),
[`agents/shared/core/canonical.mjs`](../agents/shared/core/canonical.mjs) (hashing).
Tests: [`tests/evidence.test.mjs`](../tests/evidence.test.mjs).

## Hashing rules (`sha256-canonical-json-v1`)

- Serialize with canonical JSON: object keys sorted by UTF-16 code unit order, recursively; array order preserved; no whitespace.
- `undefined`, `NaN` and `Infinity` are rejected. A value that cannot be serialized stably cannot be hashed.
- Hash is `sha256:` followed by 64 lowercase hex characters of the UTF-8 bytes of that string.
- Equivalent objects serialize identically, so key order never changes a hash.
- `bundleHash` is the hash of the bundle with the `bundleHash` field removed.
- Attestations published before this work used `JSON.stringify` in insertion order (`sha256-json-legacy`). The verifier accepts them and labels them.
  New attestations carry `hashAlgorithm: "sha256-canonical-json-v1"`.

## Identifiers

| Item | Format | Source |
|---|---|---|
| Pipeline ID | `pipeline-<uuid>` | `PIPELINE_BLUEPRINT.payload.pipelineId`, assigned by the plumber. It is the correlation ID for the whole run. |
| Task ID | `task-<uuid>` | `TASK_BUNDLE.payload.taskId` |
| Agent ID | `<role>-<nn>`, e.g. `liquidity-01` | `AGENT_MANIFEST.payload.agentId` |
| Failed-task evidence | `failed:<taskId>` | Used when the plumber published `PIPELINE_FAILED` and no blueprint exists. |
| HCS message reference | `topicId` + `sequenceNumber` + `consensusTimestamp` + `messageHash` | Mirror Node |

## Bundle (`hivemind.evidence/1`)

```json
{
  "schema": "hivemind.evidence/1",
  "network": "testnet",
  "pipelineId": "pipeline-...",
  "taskId": "task-...",
  "topics": { "task": "0.0.T", "attestation": "0.0.A", "report": "0.0.R" },
  "trigger": {
    "topicId": "0.0.T", "sequenceNumber": 10, "consensusTimestamp": "1767312000.000000000", "messageHash": "sha256:...",
    "triggerType": "HTS_TOKEN_CREATED",
    "subject": { "tokenId": "0.0.9000", "creatorWallet": "0.0.8000" }
  },
  "blueprint": {
    "topicId": "0.0.T", "sequenceNumber": 11, "consensusTimestamp": "...", "messageHash": "sha256:...",
    "plannerMode": "deterministic",
    "stages": [ { "stageIndex": 0, "agentId": "liquidity-01", "walletId": "0.0.2003", "inputType": "TokenId", "outputType": "LiquidityReport", "fee": "0.002" } ],
    "totalCost": "0.013"
  },
  "agents": [
    {
      "agentId": "liquidity-01", "role": "LiquidityReport", "stageIndex": 0, "walletId": "0.0.2003", "fee": "0.002",
      "status": "ATTESTED",
      "inputs": [ { "kind": "trigger", "sequenceNumber": 10, "messageHash": "sha256:..." } ],
      "attestation": {
        "topicId": "0.0.A", "sequenceNumber": 22, "consensusTimestamp": "...", "messageHash": "sha256:...",
        "outputHash": "sha256:...", "hashAlgorithm": "sha256-canonical-json-v1", "executionTimeMs": 1200
      }
    }
  ],
  "result": {
    "riskScore": 78, "riskLabel": "HIGH", "reportId": "report-...", "reportRiskScore": 78, "scoreConsistent": true,
    "report": { "topicId": "0.0.R", "sequenceNumber": 30, "consensusTimestamp": "...", "messageHash": "sha256:...", "reportHash": "sha256:..." }
  },
  "anomalies": { "duplicateAttestations": 0, "rejectedAttestations": [] },
  "timing": { "startedAt": "ISO-8601", "completedAt": "ISO-8601", "durationMs": 39000 },
  "status": "COMPLETED",
  "failure": null,
  "bundleHash": "sha256:..."
}
```

### Required fields

`schema`, `network`, `pipelineId`, `taskId`, `topics`, `blueprint`, `agents`, `anomalies`, `timing`, `status`, `failure`, `bundleHash`.
`trigger` and `result` are required when `status` is `COMPLETED`.

### Optional or nullable

`trigger` (null when the `TASK_BUNDLE` cannot be found), `result` (null for failed-task evidence), `agents[].attestation` (null when `status` is `MISSING`),
`stage.walletId` (null when the manifest declared none), `timing.*` (null when the bounding messages are absent).

### How fields are chosen

- **Trigger**: the earliest `TASK_BUNDLE` whose `taskId` matches the blueprint.
- **Attestation per agent**: the earliest `TASK_ATTESTATION` that passes every check below. Later duplicates are counted in `anomalies.duplicateAttestations`, never used.
  1. `payload.pipelineId` equals the bundle pipeline.
  2. `payload.agentId` is a stage agent in the blueprint.
  3. `message.senderId` equals `payload.agentId`.
  4. `payload.stageIndex` equals the blueprint stage index.
  5. `outputHash` equals the hash of `outputSummary`.
  Failures are listed in `anomalies.rejectedAttestations` with the reason.
- **Inputs**: stage 0 agents list the trigger. Later stages list every attested agent in lower stages.
- **Result**: `riskScore` and `riskLabel` come from the attestation of the stage whose `outputType` is `RiskScore`. `reportRiskScore` comes from the `HIVE_REPORT`.
- **Report**: the earliest `HIVE_REPORT` for the pipeline. `reportHash` is the hash of its `payload`; `messageHash` is the hash of the full envelope.

### Status

| status | Meaning |
|---|---|
| `COMPLETED` | Trigger, blueprint, a valid attestation for every stage, and a report whose risk score equals the attested one. |
| `INCOMPLETE` | Something has not arrived yet: `MISSING_TRIGGER`, `MISSING_ATTESTATIONS` (with `failure.missingAgents`), or `MISSING_REPORT`. Retrying later may complete it. |
| `FAILED` | Terminal: `RISK_SCORE_MISMATCH`, or `PIPELINE_FAILED` published by the plumber (failed-task evidence). |

### Failure format

```json
{ "code": "MISSING_ATTESTATIONS", "reason": "Not every blueprint stage has a valid attestation", "missingAgents": ["sentiment-01"] }
```

## HCS message format (`EVIDENCE_BUNDLE`)

The full bundle lives in `artifacts/runs/<pipelineId>/evidence.json`. HCS carries a compact reference (limit 5800 characters; the publisher hard limit is 6000).
It is a UCP envelope published to the attestation topic by `report-publisher-01`:

```json
{
  "ucpVersion": "1.0",
  "messageType": "EVIDENCE_BUNDLE",
  "senderId": "report-publisher-01",
  "timestamp": "ISO-8601",
  "payload": {
    "schema": "hivemind.evidence.ref/1",
    "bundleSchema": "hivemind.evidence/1",
    "pipelineId": "pipeline-...", "taskId": "task-...",
    "bundleHash": "sha256:...", "status": "COMPLETED",
    "riskScore": 78, "riskLabel": "HIGH",
    "reportHash": "sha256:...", "reportSequence": 30,
    "triggerSequence": 10, "blueprintSequence": 11,
    "attestations": [ { "agentId": "liquidity-01", "sequenceNumber": 22, "outputHash": "sha256:..." } ],
    "failure": null,
    "artifact": "artifacts/runs/pipeline-.../evidence.json"
  }
}
```

Publication is idempotent: before publishing, the service looks for an existing `EVIDENCE_BUNDLE` with the same `pipelineId` and `bundleHash` and skips if found.
Only `COMPLETED` bundles are published.

## Verification procedure

```bash
npm run evidence:verify -- --file artifacts/runs/<pipelineId>/evidence.json
```

1. Check `schema`.
2. Recompute `bundleHash` from the file. A changed field fails here.
3. For the trigger, blueprint, every attestation and the report: fetch the message from the Mirror Node by topic and sequence number and check
   that it exists, has the recorded `consensusTimestamp`, has the expected `messageType`, and that its content hashes to the recorded `messageHash`.
4. Re-check message contents against the bundle: pipeline ID, agent identity (`agentId` equals `senderId`), stage index, `outputHash` recomputed from `outputSummary`,
   blueprint stage list, report hash and report risk score.
5. A `COMPLETED` bundle must have every agent `ATTESTED`, a report, and `scoreConsistent: true`.

Exit code 0 means every check passed. Exit code 1 means a check failed or the Mirror Node was unreachable.

## Tampering and mismatch behavior

| Case | Result |
|---|---|
| Any bundle field edited | `bundleHash` check fails |
| Bundle edited and `bundleHash` recomputed | Passes step 2, fails step 3 or 4 because HCS content no longer matches (for example `agent:<id>:outputHash`) |
| HCS message differs from the recorded hash | `<label>:messageHash` fails |
| Referenced message does not exist | `<label>:exists` fails |
| Attestation `outputSummary` altered after publication | Attestation is rejected when building; the agent is listed as `MISSING` and the bundle is `INCOMPLETE` |
| Attestation from the wrong sender, pipeline or stage | Not counted; listed in `anomalies.rejectedAttestations` |
| Duplicate attestation | Earliest valid one is used, the rest counted |
| Mirror Node unreachable | Check fails with `MIRROR_UNAVAILABLE`; verification never passes on a network error |

## Known limit

Evidence proves what was published on HCS and that it is internally consistent. It does not prove that an agent's analysis was correct, and
an attestation's `senderId` is a claim inside the payload. The Mirror Node `payerAccountId` is recorded by the lifecycle reducer for agent identity,
but the evidence builder does not yet bind attestations to the registered agent wallet. That is listed in `docs/ROADMAP.md`.
