# CONTINUITY: HIVE MIND before and after ETHGlobal

Status: **in progress**. Sections marked `TBD` are filled in only when the work and its evidence exist.

## 1. Project identity

HIVE MIND is a Hedera-native, autonomous agent network. Agents detect token activity, discover each other through an HCS registry,
assemble pipelines, publish attestations and reports to HCS, and are meant to be paid in PIPE (HTS) through an EVM escrow.
Repository: https://github.com/shane2512/HIVEMIND

## 2. Original project history

First commit `3946189` "chore: bootstrap hedera core" on 2026-03-17. Last pre-hackathon commit `afc3c77` on 2026-03-24.
39 commits in that window; browse them with `git log --oneline pre-ethglobal-agntmrkt`.

## 3. Pre-hackathon repository state

- Branch: `main`. Working tree clean at the time of tagging.
- No test suite and no `test` script in `package.json`.

## 4. Baseline commit and tag

| Item | Value |
|---|---|
| Tag | `pre-ethglobal-agntmrkt` (annotated, pushed to `origin`) |
| Tag object | `983bc20f8687c7156722ffcfd7fb02e9fef0b8ad` |
| Baseline commit | `afc3c77cf2c53ca68687c14b51057146947e3d96` |
| Compare link | https://github.com/shane2512/HIVEMIND/compare/pre-ethglobal-agntmrkt...main |

The task brief names the tag `pre-ethglobal`; the owner chose `pre-ethglobal-agntmrkt` instead. No second tag was created.

## 5. Existing Hedera capabilities (before ETHGlobal)

Each item is verifiable at the baseline tag.

| Capability | Where |
|---|---|
| Watcher (HTS token creation via Mirror Node) | `agents/shared/scripts/watcher-loop.js` |
| Plumber (type-graph pipeline assembly, LLM planner + deterministic fallback) | `agents/shared/scripts/plumber-assemble.js`, `plumber-loop.js` |
| Wallet analyst, sentiment, liquidity workers | `agents/shared/scripts/worker-loop.js`, `wallet-analyst-compute.js`, `sentiment-scan.js`, `liquidity-compute.js` |
| Risk scorer, report publisher | `risk-scorer-loop.js`, `report-publisher-loop.js`, `report-composer.js` |
| HCS registry, task, attestation, report, blacklist topics | `agents/shared/setup-topics.js` |
| PIPE token and Pipeline NFT deployment | `contracts/deploy-pipe-token.js`, `contracts/deploy-pipeline-nft.js` |
| EVM escrow | `contracts/PipeEscrow.sol`, `contracts/scripts/deploy-escrow.js` |
| Mirror Node reads | `agents/shared/scripts/hcs-read.js` |
| Observer dashboard | `ui/` |
| External onboarding package | `packages/hivemind-agent-onboard` (`hivemindregistration` 0.1.4) |

## 6. Previous deployments and testnet evidence

Recorded in `PROJECT_IDEA_AND_PROGRESS.txt` (2026-03-22), Hedera testnet:

| Topic | ID | HashScan |
|---|---|---|
| Registry | `0.0.8265605` | https://hashscan.io/testnet/topic/0.0.8265605 |
| Task | `0.0.8265606` | https://hashscan.io/testnet/topic/0.0.8265606 |
| Attestation | `0.0.8265607` | https://hashscan.io/testnet/topic/0.0.8265607 |
| Report | `0.0.8265609` | https://hashscan.io/testnet/topic/0.0.8265609 |

The PIPE token ID, Pipeline NFT token ID and escrow address are not recorded in the repository. They are TBD until redeployed for this work.
The progress file states that a full task -> blueprint -> attestation -> report -> complete chain was observed; the underlying run artifacts are not in the repository.

## 7. Baseline verification (actual results)

Run on 2026-12-04 (host clock), Node v26.12.1, Windows, on commit `afc3c77` before any application change. No `.env` was present.
The repository has no unit tests, so these are the only existing checks.

| Command | Result |
|---|---|
| `npm ci` | exit 0, 797 packages, 73 audit findings (19 low, 22 moderate, 27 high, 5 critical) |
| `npm run all:start:separate:dry` | exit 0, prints 7 agent launch commands and the UI command |
| `npm run openclaw:generate-configs` | exit 0, but rewrites 7 tracked `openclaw-configs/*.json` files and writes `~/.openclaw-*` (side effect; tracked files were reverted) |
| `npm run test:connection` | exit 1, `Missing required environment variables: HEDERA_OPERATOR_ID, HEDERA_OPERATOR_KEY` (expected without credentials) |
| `node scripts/verify-phase1.js` | exit 1, `HCS_REGISTRY_TOPIC is not set` (expected without credentials) |
| `node --check` on 59 tracked `.js` files | 0 syntax failures |

Credential-dependent flows (`phase5:runbook`, `phase5:verify`, live agents) were **not** run at baseline because no Hedera credentials were available.

## 8. New work during ETHGlobal

TBD. See `TODO.md` for current status. Findings that motivate it are in `docs/AUDIT_NOTE.md`.

## 9. Before-versus-after table

TBD.

## 10. Exact changed files and links

TBD.

## 11. Tests and actual results

TBD.

## 12. Deployment and on-chain references

TBD.

## 13. Why the work is substantive

TBD.

## 14. Roadmap

TBD. A draft will live in `docs/ROADMAP.md`.
