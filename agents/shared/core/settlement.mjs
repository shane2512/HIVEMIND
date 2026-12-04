// Settlement decisions. Pure functions: given an evidence bundle, decide which payments are justified.
// Payment is never released because an agent claims completion. Each payment must be backed by a validated
// attestation in the evidence bundle (matching pipeline, agent, stage and recomputed output hash).
import { hashCanonical, hashToBytes32 } from './canonical.mjs';

export const SETTLEMENT_STATE = Object.freeze({
  READY: 'READY',
  WAITING: 'WAITING',
  PARTIAL: 'PARTIAL',
  REJECTED: 'REJECTED'
});

export const ESCROW_STATUS = Object.freeze({ UNFUNDED: 0, FUNDED: 1, IN_PROGRESS: 2, SETTLED: 3, PARTIAL_TIMEOUT: 4 });

export function toTinyUnits(amount, decimals = 6) {
  const text = String(amount).trim();
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`Invalid PIPE amount: ${amount}`);
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals));
}

// Escrow payees for a blueprint: every stage agent plus the plumber routing fee. Fails closed on missing wallets.
export function buildFundingPlan(blueprintPayload, { plumberId = 'plumber-01', plumberWallet, decimals = 6 } = {}) {
  if (!blueprintPayload || !blueprintPayload.pipelineId || !Array.isArray(blueprintPayload.stages) || blueprintPayload.stages.length === 0) {
    throw new Error('buildFundingPlan: blueprint with stages is required');
  }
  if (!plumberWallet) throw new Error('buildFundingPlan: plumberWallet is required');

  const seen = new Set();
  const payees = [];
  for (const stage of blueprintPayload.stages) {
    if (!stage.agentId || seen.has(stage.agentId)) throw new Error(`buildFundingPlan: duplicate or missing agentId ${stage.agentId}`);
    if (!stage.walletId) throw new Error(`buildFundingPlan: stage ${stage.agentId} has no walletId; the manifest must declare one`);
    const fee = toTinyUnits(stage.fee, decimals);
    if (fee <= 0n) throw new Error(`buildFundingPlan: stage ${stage.agentId} has a zero fee`);
    seen.add(stage.agentId);
    payees.push({ agentId: stage.agentId, walletId: stage.walletId, fee });
  }
  const routing = toTinyUnits(blueprintPayload.plumberRoutingFee || '0', decimals);
  if (routing > 0n) payees.push({ agentId: plumberId, walletId: plumberWallet, fee: routing });
  return { pipelineId: blueprintPayload.pipelineId, payees, total: payees.reduce((sum, p) => sum + p.fee, 0n) };
}

// Pipelines with the same agents and roles share a template. Reputation accrues per template, because a pipeline ID
// completes exactly once and can never reach a completion threshold on its own.
export function templateKey(stages) {
  const parts = [...stages].map((s) => ({ agentId: s.agentId, role: s.outputType })).sort((a, b) => a.agentId.localeCompare(b.agentId));
  return hashCanonical(parts);
}

function upstreamAttested(bundle, agent) {
  return bundle.agents.filter((a) => a.stageIndex < agent.stageIndex).every((a) => a.status === 'ATTESTED');
}

// Decides what may be paid right now.
//   READY    evidence COMPLETED: pay every agent and the plumber
//   WAITING  evidence INCOMPLETE and the soft deadline has not passed
//   PARTIAL  evidence INCOMPLETE after the soft deadline: pay attested agents whose upstream stages are attested; no plumber fee
//   REJECTED evidence FAILED (for example report/attestation score mismatch): pay nothing, the remainder is refunded at timeout
export function evaluateSettlement({ bundle, nowMs, softDeadlineMs, plumberId = 'plumber-01' }) {
  if (!bundle || bundle.schema !== 'hivemind.evidence/1') {
    return { state: SETTLEMENT_STATE.REJECTED, payments: [], blocked: [], reason: 'invalid evidence bundle' };
  }
  if (bundle.status === 'FAILED') {
    return { state: SETTLEMENT_STATE.REJECTED, payments: [], blocked: [], reason: bundle.failure ? bundle.failure.code : 'FAILED' };
  }

  const payments = [];
  const blocked = [];
  const attestedAgents = bundle.agents.filter((a) => a.status === 'ATTESTED' && a.attestation);
  const allowPartial = bundle.status !== 'COMPLETED';

  if (allowPartial && nowMs < softDeadlineMs) {
    return { state: SETTLEMENT_STATE.WAITING, payments: [], blocked: [], reason: bundle.failure ? bundle.failure.code : 'INCOMPLETE' };
  }

  for (const agent of bundle.agents) {
    if (agent.status !== 'ATTESTED' || !agent.attestation) {
      blocked.push({ agentId: agent.agentId, reason: 'NO_VALID_ATTESTATION' });
      continue;
    }
    if (!upstreamAttested(bundle, agent)) {
      blocked.push({ agentId: agent.agentId, reason: 'UPSTREAM_MISSING' });
      continue;
    }
    payments.push({
      agentId: agent.agentId,
      role: agent.role,
      walletId: agent.walletId,
      fee: agent.fee,
      attestationHash: agent.attestation.outputHash,
      attestationSequence: agent.attestation.sequenceNumber,
      attestationHashBytes32: hashToBytes32(agent.attestation.outputHash)
    });
  }

  if (bundle.status === 'COMPLETED' && attestedAgents.length === bundle.agents.length) {
    payments.push({
      agentId: plumberId,
      role: 'PipelineBlueprint',
      walletId: null,
      fee: null,
      attestationHash: bundle.bundleHash,
      attestationSequence: bundle.blueprint.sequenceNumber,
      attestationHashBytes32: hashToBytes32(bundle.bundleHash)
    });
    return { state: SETTLEMENT_STATE.READY, payments, blocked, reason: 'COMPLETED' };
  }

  return { state: SETTLEMENT_STATE.PARTIAL, payments, blocked, reason: bundle.failure ? bundle.failure.code : 'INCOMPLETE' };
}

export function buildSettlementRecord({ status, pipelineId, taskId = null, bundleHash = null, funding = null, releases = [], refund = null, reason = null }) {
  const record = {
    schema: 'hivemind.settlement/1',
    status,
    pipelineId,
    taskId,
    bundleHash,
    funding,
    releases: releases.map((r) => ({
      agentId: r.agentId,
      wallet: r.wallet || null,
      amount: r.amount || null,
      attestationHash: r.attestationHash,
      txHash: r.txHash
    })),
    refund,
    reason
  };
  const size = JSON.stringify(record).length;
  if (size > 5800) throw new Error(`Settlement record is ${size} chars, over the HCS limit`);
  return record;
}
