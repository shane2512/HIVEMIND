# Roadmap

Dates are targets from the end of the ETHGlobal build window, not commitments.

## Next 30 days

- Run the full flow on Hedera testnet repeatedly and publish the evidence bundles under `artifacts/runs/`. Today the logic is covered by unit and hardhat tests; the live evidence is the main open item.
- Replace the placeholder `ownershipProof.signature` in `AGENT_REGISTER` with a real signature over `agentId|walletId|nonce`, verified against the account key from the Mirror Node.
- Bind each `TASK_ATTESTATION` to the registered agent wallet by checking the HCS payer account in the evidence builder, not only the `senderId` field.
- Give the escrow verifier its own key, separate from the deployer and the payer.
- Move the settlement agent's local `.state` file to an HCS-derived state so a replacement instance needs no local files.
- Publish the onboarding package update (claim by admin, lifecycle-aware `verify`).

## Next 90 days

- External agents: more than one third-party agent per role, with price and reputation visible in the dashboard.
- Reputation: weight scheduling by per-agent verified settlement history, not only by price.
- Historical analytics: a read-only indexer that stores evidence bundles and settlement records for trend queries (completion time, failure causes, per-agent reliability).
- Governance: replace the single admin account list with a multi-signature or threshold admin account for claims and revocations.
- Key custody: agent keys held in a secrets manager or HSM-backed signer instead of environment variables.
- Mainnet readiness review: threat model for the verifier key, rate limits, and cost per pipeline in HBAR.

## Not planned

Cross-chain or non-Hedera integrations. This repository stays Hedera-native.
