# Five-minute demo script

Focus on what is new. Record only after a real testnet run has produced the artifacts referenced below; replace every `<...>` with the real value from that run.
Do not show mocks. The unit tests are shown only as test output.

## 0:00–0:25 Continuity context

Show the README continuity section and the tag `pre-ethglobal-agntmrkt` (`afc3c77`).
Say: HIVE MIND existed before ETHGlobal. A watcher detects new HTS tokens, a plumber assembles a pipeline of specialist agents from an HCS registry, agents attest on HCS, a report is published, and PIPE is meant to be paid through an EVM escrow.

## 0:25–0:55 Original limitation

Show `docs/AUDIT_NOTE.md`, findings 1, 3 and 4. Say:
- registry lifecycle events were published but never used when scheduling;
- `PIPELINE_COMPLETE` reported `0.013` PIPE settled, and no code ran the escrow;
- the escrow's release function had no caller restriction and no attestation reference.

## 0:55–1:30 New architecture

Show `docs/ARCHITECTURE_BEFORE_AFTER.md`, the "After" diagram, and:
1. the lifecycle state machine in `agents/shared/core/lifecycle.mjs`;
2. the evidence bundle fields in `docs/EVIDENCE_SCHEMA.md`;
3. `PipeEscrow.releasePayment(pipelineId, agentId, attestationHash)` with `onlyVerifier`.

## 1:30–3:20 Live workflow

1. Onboard an external agent (second terminal, its own testnet account):
   `npm run lifecycle:status` shows it `PENDING_CLAIM`. The admin claims it, it heartbeats, and it shows `ACTIVE`. <agent id, claim and heartbeat HashScan links>
2. Show the plumber excluding an agent that is not `ACTIVE`: stop one agent, wait for its lease to expire, and show `STALE` in the dashboard and the `[PLUMBER] Excluded ...` log line.
3. Trigger a real pipeline: `npm run token:test:create`. <token id, transaction link>
4. Dashboard Network Health tab: the plumber selects only active agents, stage progress, attestation count N/5.
5. Show the attestations and the `HIVE_REPORT` on HashScan. <topic ids and sequence numbers>
6. Show `artifacts/runs/<pipelineId>/evidence.json` and the `EVIDENCE_BUNDLE` message that carries its hash.
7. Show the settlement agent log: `fund`, then `settled`. Show `SETTLEMENT_RECORD` and the escrow's `PaymentReleased` events with the same attestation hashes. <escrow address, transaction links>

## 3:20–4:15 Verification

Run `npm run evidence:verify -- --file artifacts/runs/<pipelineId>/evidence.json` and show `VERIFIED: N checks passed`.
Open the same messages on the Mirror Node (`/api/v1/topics/<id>/messages/<seq>`) and HashScan.
Edit one field in a copy of the JSON and run the verifier again to show it failing on `bundleHash`.
Show the failure path from the unit tests: `npm test` output for evidence tampering, missing attestations, timeout refund.

## 4:15–4:40 Before and after proof

Show `git log --oneline pre-ethglobal-agntmrkt..HEAD`, the changed files (`git diff --stat pre-ethglobal-agntmrkt..HEAD`), and the README continuity section with its links.

## 4:40–5:00 Roadmap

Show `docs/ROADMAP.md`: real ownership signatures, wallet-bound attestations, a separate verifier key, more external agents, historical analytics, threshold admin, stronger key custody.
