# Five-minute demo script

Focus: the new work only. Total length 5:00 or less. Every value below comes from the recorded testnet run in `CONTINUITY.md` section 12. Show nothing mocked; unit tests appear only as test output.

## Before you record (10 minutes)

1. Fund check: the operator account `0.0.8065270` needs a few HBAR on testnet.
2. Make sure exactly one agent set is running. Two sets share one operator account and collide on nonces (this happened during development).
   - Stop everything first: close old terminals, then check with Task Manager that no `node` processes from this repo remain.
   - Terminal 1: `npm run all:start` (starts the agents, the settlement agent and the dashboard on http://localhost:3000).
   - Terminal 2: `node scripts/run-external-worker.js` (the outside agent `ext-liquidity-02`).
   - Wait about 3 minutes for heartbeats. `npm run lifecycle:status` should list the agents as `ACTIVE`.
3. Open these tabs in order: README on GitHub, `docs/AUDIT_NOTE.md`, the observer at http://localhost:3000/observer, HashScan for the escrow https://hashscan.io/testnet/contract/0.0.11741768, the NFT https://hashscan.io/testnet/token/0.0.11730434/1.
4. Start a screen recorder at 1080p. Hide notifications and any file that shows `.env`.
5. The live pipeline takes about two minutes. Either trigger it (`npm run token:test:create`) before you start talking about it and cut the wait, or speed that section up in the edit.

## 0:00 to 0:25 Continuity context

Show the README section "Continuity submission" and the tag `pre-ethglobal-agntmrkt` (`afc3c77`).
Say: HIVE MIND existed before this event. A watcher detects new tokens on Hedera, a plumber assembles a pipeline of specialist agents from an HCS registry, the agents attest on HCS, and a report is published.

## 0:25 to 0:55 What was broken

Show `docs/AUDIT_NOTE.md`, findings 1, 3 and 4. Say:
- registry lifecycle events were published but never used when scheduling;
- `PIPELINE_COMPLETE` reported a settled amount that no code had paid, and nothing ran the escrow;
- the escrow's release function had no caller restriction and no link to an attestation.

## 0:55 to 1:25 What is new

Show `docs/ARCHITECTURE_BEFORE_AFTER.md` (the "After" diagram), then three files, about ten seconds each:
1. `agents/shared/core/lifecycle.mjs`: agent state comes from HCS history, and the payer account decides who may claim or revoke.
2. `docs/EVIDENCE_SCHEMA.md`: the evidence bundle.
3. `contracts/PipeEscrow.sol`: `releasePayment(pipelineId, agentId, attestationHash)` with `onlyVerifier`, paying through the HTS system contract.

## 1:25 to 2:40 A live pipeline

1. Observer, "Network health" tab: agents listed with their lifecycle state, including `ext-liquidity-02` on its own account `0.0.11742224`. Say it was onboarded through the same claim and heartbeat rules as the built-in agents.
2. Run `npm run token:test:create` in a terminal. Say the watcher will detect it.
3. Observer, "Pipeline and logs" tab: the graph. Point out the planner chose `ext-liquidity-02` for the liquidity slot, connectors animate into the agents that are working, and each agent turns "Attested" as its hash appears. Click one agent to show its attested hash and message number.
4. When the Settlement node turns "Paid", click it: the evidence status, the bundle hash and the payment transactions.

## 2:40 to 3:30 Payment proof

1. Click one transaction link. On HashScan show the `PaymentReleased` event. Use `0x2aef4f533521648e988ae37e5034635b117c276999dd3e14a07d4ee13865a133` if the live run is not ready: it paid 1000 PIPE units to `ext-liquidity-02` for pipeline `02a3447c`.
2. Show the same hash in the `SETTLEMENT_RECORD` on the attestation topic `0.0.11730410`.
3. Open the NFT page: serial 1 on collection `0.0.11730434`, minted after the tenth settled pipeline of one template.

## 3:30 to 4:20 Verification

Run on a bundle that is committed in the repository (it includes the outside agent):

```
npm run evidence:verify -- --file artifacts/runs/pipeline-02a3447c-01aa-4154-8854-3eb4c39ffef3/evidence.json
```

Expect `VERIFIED: 61 checks passed`. Then edit a copy and verify it again:

```
npm run evidence:tamper -- --file artifacts/runs/pipeline-02a3447c-01aa-4154-8854-3eb4c39ffef3/evidence.json
npm run evidence:verify -- --file <the path it prints>
```

Expect `riskScore 38 -> 1`, then `FAIL bundleHash`, `FAIL report:riskScore (38 vs attested 1)` and `NOT VERIFIED: 2 of 61 checks failed`. This was run on 2026-12-05 and gave exactly that.
Then show `npm test` finishing with 122 passing.

## 4:20 to 4:45 Lifecycle and honesty

Show `artifacts/runs/lifecycle-demo-2026-12-05T08-10-12-249Z/lifecycle-demo.json`: revoking an agent made planning fail, a heartbeat after revocation changed nothing, and a lapsed lease made the agent `STALE`.
Say plainly: of 52 recorded runs, 25 settled and 20 were refunded; the refunds include a replayed backlog and a double agent set. One release reverted because it came two seconds after the escrow deadline. These are in the README.

## 4:45 to 5:00 Diff and roadmap

Show `git diff --stat pre-ethglobal-agntmrkt..HEAD` (about 125 files) or the compare page, then `docs/ROADMAP.md`: signed ownership proofs, wallet-bound attestations, a separate verifier key, a deadline check in settlement, and an outside-agent pilot.

## After recording

- Check the length is 5:00 or less and that no key or `.env` content appears in any frame.
- Add the video link to the top of the README and tick it in `TODO.md`.
- Stop all agents (Ctrl+C in each terminal) so the testnet account stops spending HBAR.
