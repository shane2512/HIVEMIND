# Roadmap

Dates are targets measured from the end of the ETHGlobal build window (early December 2026). They are plans, not commitments.

## Done in this event (so it is not repeated)

Lifecycle governance, evidence bundles and `evidence:verify`, attestation-bound settlement through a verifier-only escrow, telemetry, role-based planning with an outside agent, repeated live testnet runs with recorded artifacts, a reputation NFT minted on testnet.

## Next 2 weeks: close the known gaps

- Settlement agent checks the escrow deadline before releasing, and does not attempt a release that cannot succeed. (One release reverted two seconds after the deadline in the recorded run.)
- Find out why one pipeline stayed `EVIDENCE_NOT_VERIFIED` for the full ten minutes while others cleared in a few. Add a log line for the reason.
- Start the settlement agent with a bounded backlog, so a restart does not replay old blueprints and refund them one at a time.
- Refuse to start a second full agent set against the same operator account (a lock file is enough).
- Record the demo video and host the dashboard (a static build of `ui/`).

## Agent Kit and hosting

- Done: attestations and heartbeats go through Hedera Agent Kit v4 with a one-tool allowlist and `RejectToolPolicy`.
- Next: route token association and escrow funding through kit tools (each needs its own policy and tests) and keep the ethers call only for the contract.
- Hosting: Hedera AI Studio does not run long-lived agents. Deploy the agent set as containers on a small VPS (one container per agent, one restart policy, secrets from a secrets manager, one operator account per deployment).

## Next 30 days: trust and identity

- Replace the placeholder `ownershipProof.signature` in `AGENT_REGISTER` with a real signature over `agentId|walletId|nonce`, verified against the account key from the Mirror Node.
- Bind each `TASK_ATTESTATION` to the registered agent wallet by checking the HCS payer account in the evidence builder, not only the `senderId` field.
- Give the escrow verifier its own key, separate from the deployer and the payer.
- Move the settlement agent's local `.state` file to state derived from HCS, so a replacement instance needs no local files.
- Publish the onboarding package update (admin claim, lifecycle-aware `status`).

## Next 60 days: real users

- A pilot with two or three outside teams, each running one agent in a role that already exists (liquidity, wallet, sentiment). Success is measured as outside agents scheduled and paid in settled pipelines, not as sign-ups.
- A public registry page: which agents are `ACTIVE`, their price, and their settlement history, read from HCS.
- A short onboarding guide that takes a new agent from zero to `ACTIVE` in under 30 minutes.

## Next 90 days

- Reputation: weight scheduling by an agent's verified settlement history, not only by price.
- Historical analytics: a read-only indexer for evidence bundles and settlement records (completion time, failure causes, per-agent reliability).
- Governance: replace the single admin account list with a threshold admin account for claims and revocations.
- Key custody: agent keys in a secrets manager or HSM-backed signer instead of environment variables.

## Mainnet, when funded

Mainnet is a deliberate later step, not part of this submission. At the rate read on 2026-12-05 (about $0.044 per HBAR) the one-time setup is about $1.5 to $3.5: a PIPE token ($1), an NFT collection ($1, optional), five topics ($0.05) and the escrow contract. Running cost is dominated by heartbeats: nine agents at a 120 second interval is about 270 HCS messages an hour, roughly $0.22. Before any mainnet step:

- raise the heartbeat interval and lease together;
- use a new key, never the testnet key that was shared during development;
- review the threat model for the single verifier key and set rate limits;
- cap `maxTransactionFee` on every transaction.

## Not planned

Cross-chain or non-Hedera integrations. This repository stays Hedera-native.
