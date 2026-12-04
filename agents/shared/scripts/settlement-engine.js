// Settlement engine. All side effects (escrow, evidence, HCS) are injected, so the same code runs against
// testnet in settlement-loop.js and against fakes in unit tests.
//
// Guarantees:
//  - funding happens once per pipeline (checked on-chain and in local state)
//  - a payment is released only if the evidence bundle verifies against HCS and justifies it
//  - every release is idempotent: already-paid agents are skipped (on-chain `paid` flag is the source of truth)
//  - the escrow contract also enforces verifier-only release, one release per agent, and the timeout
const { loadModule } = require('../core-loader');

const FINAL_STATUSES = new Set(['SETTLED', 'REJECTED_REFUNDED', 'PARTIAL_TIMEOUT']);

function newState() {
  return { funded: {}, released: {}, finalized: {}, templateCounts: {}, mintedTemplates: [] };
}

async function fundPipeline({ deps, state, blueprint }) {
  const settlement = await loadModule('settlement');
  const pipelineId = blueprint.pipelineId;
  if (state.funded[pipelineId]) return { action: 'skip', reason: 'already funded (state)' };

  const summary = await deps.escrow.getSummary(pipelineId);
  if (summary.status !== settlement.ESCROW_STATUS.UNFUNDED) {
    state.funded[pipelineId] = { fundedAtMs: deps.nowMs(), txHash: null, templateKey: settlement.templateKey(blueprint.stages), adopted: true };
    return { action: 'adopted', reason: 'escrow already funded on-chain' };
  }

  const plan = settlement.buildFundingPlan(blueprint, { plumberId: deps.plumberId, plumberWallet: deps.plumberWallet });
  const result = await deps.escrow.fund(pipelineId, plan.payees);
  state.funded[pipelineId] = {
    fundedAtMs: deps.nowMs(),
    txHash: result.txHash,
    total: String(plan.total),
    templateKey: settlement.templateKey(blueprint.stages),
    taskId: blueprint.taskId || null
  };
  await deps.publishRecord(settlement.buildSettlementRecord({
    status: 'FUNDED',
    pipelineId,
    taskId: blueprint.taskId || null,
    funding: { txHash: result.txHash, total: String(plan.total), payees: plan.payees.length }
  }));
  return { action: 'funded', txHash: result.txHash };
}

async function settlePipeline({ deps, state, pipelineId }) {
  const settlement = await loadModule('settlement');
  const evidenceCore = await loadModule('evidence');
  const info = state.funded[pipelineId];
  if (!info) return { action: 'skip', reason: 'not funded by this settler' };
  if (state.finalized[pipelineId]) return { action: 'skip', reason: 'finalized' };

  const nowMs = deps.nowMs();
  const summary = await deps.escrow.getSummary(pipelineId);

  if (summary.status === settlement.ESCROW_STATUS.SETTLED || summary.status === settlement.ESCROW_STATUS.PARTIAL_TIMEOUT) {
    state.finalized[pipelineId] = summary.status === settlement.ESCROW_STATUS.SETTLED ? 'SETTLED' : 'PARTIAL_TIMEOUT';
    return { action: 'finalized', status: state.finalized[pipelineId], reason: 'escrow already terminal on-chain' };
  }

  // Past the on-chain timeout the remainder goes back to the payer, whatever the evidence says. Paid agents keep their payment.
  const refundAtTimeout = async (reason, bundleForRecord, finalLabel) => {
    const current = await deps.escrow.getSummary(pipelineId);
    const refundAmount = current.totalLocked - current.totalReleased;
    const tx = await deps.escrow.claimTimeout(pipelineId);
    state.finalized[pipelineId] = finalLabel;
    await deps.publishRecord(settlement.buildSettlementRecord({
      status: 'PARTIAL_TIMEOUT',
      pipelineId,
      taskId: bundleForRecord ? bundleForRecord.taskId : info.taskId || null,
      bundleHash: bundleForRecord ? bundleForRecord.bundleHash : null,
      refund: { txHash: tx.txHash, amount: String(refundAmount), payer: current.payer },
      reason
    }));
    return { action: 'timeout-refund', txHash: tx.txHash, refund: refundAmount };
  };

  let bundle;
  try {
    bundle = await deps.buildEvidence(pipelineId);
  } catch (err) {
    if (nowMs >= summary.timeoutAtMs) return refundAtTimeout('EVIDENCE_UNAVAILABLE', null, 'REJECTED_REFUNDED');
    return { action: 'retry', reason: `evidence unavailable: ${err.message}` };
  }

  const verification = await deps.verifyBundle(bundle);
  if (!verification.ok) {
    const failed = verification.checks.filter((c) => !c.ok).map((c) => c.name);
    // Never pay on unverified evidence. If the network is the problem the next poll retries until the timeout.
    if (nowMs >= summary.timeoutAtMs) return refundAtTimeout('EVIDENCE_NOT_VERIFIED', bundle, 'REJECTED_REFUNDED');
    return { action: 'blocked', reason: 'EVIDENCE_NOT_VERIFIED', failedChecks: failed };
  }

  const softDeadlineMs = info.fundedAtMs + deps.softDeadlineSec * 1000;
  const decision = settlement.evaluateSettlement({ bundle, nowMs, softDeadlineMs, plumberId: deps.plumberId });
  const released = state.released[pipelineId] || (state.released[pipelineId] = {});
  const newReleases = [];

  if (nowMs < summary.timeoutAtMs) {
    for (const payment of decision.payments) {
      if (released[payment.agentId]) continue;
      const payee = await deps.escrow.getPayee(pipelineId, payment.agentId);
      if (/^0x0{40}$/i.test(String(payee.wallet))) continue; // not a funded payee (for example a zero routing fee)
      if (payee.paid) {
        released[payment.agentId] = { txHash: null, attestationHash: payment.attestationHash, adopted: true };
        continue;
      }
      const tx = await deps.escrow.release(pipelineId, payment.agentId, payment.attestationHashBytes32);
      released[payment.agentId] = { txHash: tx.txHash, attestationHash: payment.attestationHash };
      newReleases.push({ agentId: payment.agentId, wallet: payee.wallet, amount: String(payee.amount), attestationHash: payment.attestationHash, txHash: tx.txHash });
    }
  }

  const after = await deps.escrow.getSummary(pipelineId);

  if (after.status === settlement.ESCROW_STATUS.SETTLED) {
    state.finalized[pipelineId] = 'SETTLED';
    state.templateCounts[info.templateKey] = (state.templateCounts[info.templateKey] || 0) + 1;
    await deps.publishRecord(settlement.buildSettlementRecord({
      status: 'SETTLED', pipelineId, taskId: bundle.taskId, bundleHash: bundle.bundleHash,
      releases: Object.entries(released).map(([agentId, r]) => ({ agentId, attestationHash: r.attestationHash, txHash: r.txHash })),
      reason: 'COMPLETED'
    }));
    const reputation = await maybeMintReputation({ deps, state, templateKey: info.templateKey, pipelineId, bundleHash: bundle.bundleHash });
    return { action: 'settled', releases: newReleases, reputation };
  }

  if (decision.state === settlement.SETTLEMENT_STATE.WAITING) {
    return { action: 'waiting', reason: decision.reason };
  }

  if (newReleases.length > 0) {
    await deps.publishRecord(settlement.buildSettlementRecord({
      status: 'PARTIAL_PAYMENT', pipelineId, taskId: bundle.taskId, bundleHash: bundle.bundleHash, releases: newReleases, reason: decision.reason
    }));
  }

  // Past the on-chain timeout: return the unreleased remainder. Paid agents keep their payment.
  if (nowMs >= summary.timeoutAtMs) {
    return refundAtTimeout(
      decision.reason,
      bundle,
      decision.state === settlement.SETTLEMENT_STATE.REJECTED ? 'REJECTED_REFUNDED' : 'PARTIAL_TIMEOUT'
    );
  }

  return { action: 'partial', released: newReleases, blocked: decision.blocked, reason: decision.reason };
}

// Reputation: after every `threshold` verified, settled pipelines that share a template (same agents and roles),
// mint one Pipeline NFT whose metadata carries the evidence bundle hash of the pipeline that reached the threshold.
// The pre-ETHGlobal plumber counted per pipelineId, which can never exceed 1.
async function maybeMintReputation({ deps, state, templateKey, pipelineId, bundleHash }) {
  if (!deps.mintNft || !deps.reputationThreshold) return { minted: false, reason: 'reputation disabled' };
  const count = state.templateCounts[templateKey] || 0;
  const tier = Math.floor(count / deps.reputationThreshold);
  if (tier < 1) return { minted: false, count, threshold: deps.reputationThreshold };
  const marker = `${templateKey}:${tier}`;
  if (state.mintedTemplates.includes(marker)) return { minted: false, count, reason: 'already minted for this tier' };
  const serial = await deps.mintNft(pipelineId, { pipelineId, completionCount: count, evidenceBundleHash: bundleHash, templateKey });
  state.mintedTemplates.push(marker);
  return { minted: true, serial, count };
}

module.exports = { fundPipeline, settlePipeline, maybeMintReputation, newState, FINAL_STATUSES };
