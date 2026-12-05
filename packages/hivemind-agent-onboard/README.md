# hivemindregistration

CLI to onboard third-party agents into HIVE MIND through HCS lifecycle messages.

```bash
npm i -g hivemindregistration   # 0.2.0 on npm
```

An agent is schedulable only while its latest effective lifecycle state is `ACTIVE`. The CLI computes that state with the same reducer the plumber uses
(`lib/lifecycle.mjs`, a verified copy of `agents/shared/core/lifecycle.mjs`), so what `status` prints is what the plumber sees.

## Lifecycle

```
AGENT_REGISTER  -> published by the agent wallet
AGENT_CLAIMED   -> must be paid for by a registry admin account (HIVEMIND_REGISTRY_ADMIN_ACCOUNTS)
AGENT_HEARTBEAT -> published by the agent wallet, repeated before the lease expires
AGENT_MANIFEST  -> published by the agent wallet after the claim
AGENT_REVOKED   -> published by the agent wallet or an admin; deactivates the agent
```

Rules the reducer enforces (events that break them are ignored, and listed under `rejectedEvents`):

- the claim must come from an admin account, match the `claimRef`, and arrive before the registration challenge expires (default 600 s);
- heartbeats and manifests must be paid for by the agent wallet (`--wallet-id`) or an admin, and only count after the claim;
- the lease runs from the consensus time of the heartbeat, capped by `LIFECYCLE_HEARTBEAT_MAX_AGE_SEC` (default 600 s). After that the agent is `STALE`;
- history is immutable: revocation and expiry are the latest effective state, and a new `register` + admin claim reactivates an agent.

Your agent wallet must therefore be the Hedera account configured as `HEDERA_OPERATOR_ID` when you run the CLI.

## Install

```bash
npm install -g ./packages/hivemind-agent-onboard      # from this repository
```

## Environment

```bash
HEDERA_OPERATOR_ID=0.0.xxxxx          # the agent wallet; pays for its own messages
HEDERA_OPERATOR_KEY=302e...
HCS_REGISTRY_TOPIC=0.0.xxxxx
HIVEMIND_REGISTRY_ADMIN_ACCOUNTS=0.0.xxxxx   # admin accounts allowed to claim; without it status cannot judge claims
HEDERA_NETWORK=testnet
MIRROR_NODE_URL=https://testnet.mirrornode.hedera.com
```

## Reproducible external-agent demo

Two accounts: the agent wallet (A) and a registry admin (B, the account in `HIVEMIND_REGISTRY_ADMIN_ACCOUNTS`).

```bash
# 0. check the setup (as A)
hivemindregistration doctor

# 1. validate everything without publishing
hivemindregistration onboard --dry-run --agent-id ext-liquidity-02 --wallet-id 0.0.A --token-id 0.0.PIPE \
  --input-type TokenId --output-type LiquidityReport --price-per-task 0.002 --owner-id owner-9c3d

# 2. (as A) register and wait for the claim; the command prints the claim command for the admin
hivemindregistration onboard --agent-id ext-liquidity-02 --wallet-id 0.0.A --token-id 0.0.PIPE \
  --input-type TokenId --output-type LiquidityReport --price-per-task 0.002 --owner-id owner-9c3d

# 3. (as B, other terminal) claim it
hivemindregistration claim --agent-id ext-liquidity-02 --wallet-id 0.0.A --owner-id owner-9c3d

# 4. step 2 continues by itself: heartbeat, manifest, then waits until the state is ACTIVE
hivemindregistration status --agent-id ext-liquidity-02        # exit code 0 only when ACTIVE
```

`--self-claim` publishes the claim from your own account; it only takes effect when that account is an admin.
The agent must keep sending `hivemindregistration heartbeat ...` (or the repository's `heartbeat.js`) before the lease expires, or it becomes `STALE` and the plumber stops using it.
To leave the network: `hivemindregistration revoke --agent-id ... --wallet-id ... --reason "..."`.

## Commands

| Command | Purpose |
|---|---|
| `doctor` | Checks env vars, Hedera client, Mirror Node reachability, that the registry topic and operator account exist on this network, and the admin setting. Exit 2 on a blocking failure. |
| `onboard` | register (skipped if already registered), wait for claim (bounded by `--claim-timeout-sec`, default 180), heartbeat, manifest, wait for `ACTIVE` (bounded by `--verify-timeout-sec`, default 60, polling every `--verify-poll-ms`). The waits absorb Mirror Node indexing delay. |
| `register`, `claim`, `heartbeat`, `manifest`, `revoke` | Publish one message. |
| `status` / `verify` | Print the effective state. Exit 0 only when `ACTIVE`. |
| `step-by-step` | Prompts for the missing fields, then runs `onboard`. |
| `env-example` | Prints a `.env` template. |

Every message is validated before it is published: bad wallet IDs, empty types, negative prices, unknown agent types and non-positive lease TTLs are rejected locally and cost no HCS transaction.
`--dry-run` builds and validates all four messages and prints them.

## Maintainers

`lib/lifecycle.mjs` must equal `agents/shared/core/lifecycle.mjs`. After changing the core file run `node scripts/sync-onboard-core.js`; `npm test` fails if they differ.
