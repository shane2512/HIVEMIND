# Operations

Every command below exists in this repository (`package.json` scripts or the named file). Network: Hedera testnet.
Items that require a funded testnet operator are marked **needs `.env`**.

## 1. Environment variables

Copy `.env.example` to `.env` and fill it in. `.env` is gitignored; never commit it and never paste keys into logs or issues.

| Variable | Purpose |
|---|---|
| `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY` | Operator account and key. Pays for HCS/HTS transactions. |
| `HEDERA_EVM_PRIVATE_KEY` | EVM key used for escrow calls. For the demo it is also the escrow verifier. |
| `HCS_REGISTRY_TOPIC`, `HCS_TASK_TOPIC`, `HCS_ATTESTATION_TOPIC`, `HCS_REPORT_TOPIC` | Written by `npm run setup:topics`. |
| `PIPE_TOKEN_ID`, `PIPELINE_NFT_TOKEN_ID`, `PIPE_ESCROW_ADDRESS` | Written by the deploy scripts. |
| `ESCROW_TIMEOUT_SECONDS` | On-chain pipeline timeout (default 600). |
| `ESCROW_VERIFIER_ADDRESS` | Account allowed to release payments. Defaults to the deployer. Use a dedicated key outside a demo. |
| `SETTLEMENT_SOFT_DEADLINE_SEC` | After this, an incomplete run pays only attested agents (default 60% of the timeout). |
| `HIVEMIND_LIFECYCLE_MODE` | `enforce` (default) or `legacy` (pre-ETHGlobal scheduling, for comparison). |
| `HIVEMIND_REGISTRY_ADMIN_ACCOUNTS` | Comma separated accounts allowed to claim and revoke agents. Defaults to `HEDERA_OPERATOR_ID`. |
| `LIFECYCLE_HEARTBEAT_MAX_AGE_SEC` | Longest heartbeat lease the planner honours (default 600). |
| `HEARTBEAT_ENABLED`, `HEARTBEAT_INTERVAL_SEC`, `HEARTBEAT_TTL_SEC` | Agent heartbeat cadence (defaults 120 s interval, 360 s ttl). |
| `VITE_*` | Dashboard topic IDs, Mirror Node URL, `VITE_REGISTRY_ADMIN_ACCOUNTS`, `VITE_HASHSCAN_URL`. Put them in `ui/.env.local`. |

Secret handling: keys live only in `.env` and the process environment. The code never prints them. Use a separate testnet account for the demo.
If a key is ever committed or pasted, rotate it: create a new testnet account and redeploy.

## 2. First-time setup (needs `.env`)

```bash
npm ci
npm run test:connection        # confirms operator credentials
npm run setup:topics           # creates the HCS topics and writes their IDs to .env
npm run deploy:pipe-token      # PIPE (HTS)
npm run deploy:pipeline-nft    # Pipeline NFT collection (HTS)
npm run deploy:escrow          # PipeEscrow v2, then associates it with the PIPE token
```

Every account that receives PIPE must be associated with the token first: `node agents/shared/scripts/pipe-associate.js --account 0.0.X --key <that account's key>`.
The built-in agents share the operator wallet, which is normally already associated.
The escrow payer (the account behind `HEDERA_EVM_PRIVATE_KEY`) needs a PIPE balance; `node agents/shared/scripts/pipe-transfer.js --to 0.0.X --amount N` moves PIPE.

## 3. Lifecycle

```bash
npm run lifecycle:bootstrap -- --dry-run   # shows what would be published
npm run lifecycle:bootstrap                # register + claim + manifest for the built-in agents; skips anything already present
npm run lifecycle:status                   # effective state of every agent, from the registry history
npm run lifecycle:status -- --json
```

Lifecycle events, who may publish them, and the effective state (enforced by `agents/shared/core/lifecycle.mjs`):

| Event | Accepted when |
|---|---|
| `AGENT_REGISTER` | The HCS payer is the agent wallet or an admin. A new registration after revocation restarts the lifecycle. |
| `AGENT_CLAIMED` | The HCS payer is an admin, `claimRef` matches, and it arrives before the challenge expires. |
| `AGENT_HEARTBEAT` | The agent is claimed and not revoked; the payer is the agent wallet or an admin. Lease = `min(ttlSec, LIFECYCLE_HEARTBEAT_MAX_AGE_SEC)` from the consensus time. |
| `AGENT_MANIFEST` | The agent is claimed and not revoked; the payer is the agent wallet or an admin; fields validate. |
| `AGENT_REVOKED` | The payer is the agent wallet or an admin. |

States: `ACTIVE` (schedulable), `PENDING_CLAIM`, `AWAITING_HEARTBEAT`, `NO_MANIFEST`, `STALE` (lease expired), `DRAINING`, `REVOKED`.
HCS history cannot be deleted; deactivation is the latest effective state.

Revoke an agent: `npm run agent:revoked -- --agent-id ID --wallet-id 0.0.X --reason "why"` (publish as an admin or as the agent wallet).

## 4. Running the network

```bash
npm run all:start              # watcher, plumber, workers, risk scorer, report publisher, UI, plus settlement when PIPE_ESCROW_ADDRESS is set
npm run all:start:separate     # same, one PowerShell window per process (Windows)
npm run settlement:start       # settlement agent alone
```

Each agent starts a heartbeat. Check with `npm run lifecycle:status`.

## 5. Evidence

```bash
npm run evidence:build -- --pipeline-id pipeline-... [--publish]   # rebuild from HCS, write artifacts/runs/<id>/evidence.json
npm run evidence:verify -- --file artifacts/runs/<id>/evidence.json
```

The report publisher builds, writes and publishes the evidence automatically after each report. See `docs/EVIDENCE_SCHEMA.md` for the format and the verification procedure.
`evidence:verify` exits 0 only when every check passes; a Mirror Node outage fails the run.

## 6. Pipeline execution and payment verification

1. Create a token to trigger the watcher: `npm run token:test:create`, or use `npm run phase5:runbook` for the old one-command evidence run.
2. Watch the dashboard Network Health tab, or read the topics on HashScan (`https://hashscan.io/testnet/topic/<id>`).
3. Payment: the settlement agent logs `fund`, then `settled` with transaction hashes. Verify independently:
   - `SETTLEMENT_RECORD` messages on the attestation topic list every release transaction hash and the attestation hash it was bound to.
   - HashScan `https://hashscan.io/testnet/contract/<PIPE_ESCROW_ADDRESS>` shows `PaymentReleased` events carrying the same hash.
   - Mirror Node: `GET /api/v1/contracts/<address>/results/logs`.

### Extra commands (testnet)

```bash
npm run settlement:once -- --pipeline-id pipeline-...   # settle one pipeline without the long-running agent
node scripts/lifecycle-demo.js                          # live revoke / stale / recover demo, writes artifacts/runs/lifecycle-demo-*/
node scripts/external-agent-setup.js                    # create and PIPE-associate an external agent account (.env.external)
node scripts/external-agent-demo.js                     # onboard it; shows a non-admin self-claim being rejected
node scripts/run-external-worker.js                     # run the external liquidity agent (needs the network running)
```

Notes learned on testnet:
- Run exactly one set of agents (`all:start` once). A second set shares the operator account, collides on transaction nonces and produces duplicate blueprints.
- Escrow payees must be paid at their EVM alias address, not the long-zero form. `agents/shared/escrow-client.js` reads `evm_address` from the Mirror Node.
- Each release uses an explicit gas limit (`ESCROW_RELEASE_GAS_LIMIT`, default 1200000) because the relay's estimate fails for the HTS precompile call.
- `HEDERA_MAX_ATTEMPTS`, `HEDERA_REQUEST_TIMEOUT_MS` and optional `HEDERA_NODES` bound the SDK client when the testnet returns BUSY.
- Consensus time can trail the sender's clock by about 30 s. Keep `HEARTBEAT_TTL_SEC` well above that.
- To mint a reputation NFT sooner, set `PLUMBER_NFT_MINT_THRESHOLD` (default 10) lower; the count is per pipeline template.

## 7. Mirror Node verification by hand

```bash
curl "https://testnet.mirrornode.hedera.com/api/v1/topics/<TOPIC_ID>/messages?limit=5&order=desc"
```

Message bodies are base64 JSON. `node agents/shared/scripts/hcs-read.js --topic <TOPIC_ID> --limit 10` decodes them.
The Mirror Node can lag consensus by several seconds. Verification and onboarding retry for a bounded time and then fail rather than pass.

## 8. Recovery

| Situation | Action |
|---|---|
| Agent shows `STALE` | It stopped heartbeating. Restart it. Its next heartbeat reactivates it. The planner stops using it within one poll of the lease expiring. |
| Agent shows `REVOKED` | Re-register (`agent:register`), have an admin claim it (`agent:claimed`), then it heartbeats and republishes its manifest. |
| Agent shows `PENDING_CLAIM` | An admin account must publish `AGENT_CLAIMED` before the challenge expires (default 600 s); otherwise register again. |
| Pipeline stuck `STALLED` | Check which agent is missing in the dashboard. Fix or restart it. The settlement agent pays attested agents after the soft deadline and refunds the rest after the timeout. |
| `PIPELINE_FAILED` | No valid plan existed, usually because a required agent was not `ACTIVE`. `npm run lifecycle:status` shows why. |
| Evidence status `INCOMPLETE` | Re-run `npm run evidence:build -- --pipeline-id ID` after the missing attestations arrive. |
| Settlement agent restarted | Safe. The escrow `paid` flag is the source of truth, so no agent is paid twice. |
| Escrow timed out with funds locked | The settlement agent calls `claimTimeout`. Anyone can also call it on-chain once the timeout has passed. |

## 9. Safe shutdown

Press Ctrl+C in the `all:start` terminal (it signals every child), or close the PowerShell windows. State files under `.state/` let each agent resume without republishing.
To retire an agent permanently, publish `AGENT_REVOKED` first so the planner stops scheduling it.

## 10. Tests

```bash
npm test                  # unit tests (node:test), no network, no credentials
npm run test:contracts    # PipeEscrow v2 on the in-process hardhat network
```
