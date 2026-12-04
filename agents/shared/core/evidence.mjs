// Evidence bundles: a deterministic, HCS-derived record of one pipeline run, plus an independent verifier.
// Everything in a bundle comes from HCS messages (sequence numbers, consensus timestamps, content hashes), so any party
// with Mirror Node access rebuilds the same bundle and the same bundleHash. See docs/EVIDENCE_SCHEMA.md.
import { hashCanonical, hashLegacy, HASH_ALGORITHM } from './canonical.mjs';
import { consensusToMs } from './lifecycle.mjs';

export const EVIDENCE_SCHEMA = 'hivemind.evidence/1';
export const EVIDENCE_REF_SCHEMA = 'hivemind.evidence.ref/1';
export const MAX_HCS_MESSAGE_CHARS = 5800; // publisher hard limit is 6000

const seqOf = (m) => Number(m && m.sequenceNumber ? m.sequenceNumber : 0);
const ascending = (list) => [...list].sort((a, b) => seqOf(a) - seqOf(b));
const typeOf = (m) => (m && m.message && m.message.messageType) || null;
const payloadOf = (m) => (m && m.message && m.message.payload) || {};

function isoFromConsensus(ts) {
  const ms = consensusToMs(ts);
  return ms === null ? null : new Date(ms).toISOString();
}

function messageRef(topicId, m) {
  return {
    topicId,
    sequenceNumber: seqOf(m),
    consensusTimestamp: m.consensusTimestamp,
    messageHash: hashCanonical(m.message)
  };
}

// Verifies an attestation's outputHash against its outputSummary. Accepts the pre-ETHGlobal JSON.stringify hash.
export function checkAttestationHash(payload) {
  if (!payload || payload.outputSummary === undefined || !payload.outputHash) {
    return { ok: false, algorithm: null };
  }
  try {
    if (hashCanonical(payload.outputSummary) === payload.outputHash) {
      return { ok: true, algorithm: HASH_ALGORITHM };
    }
    if (payload.hashAlgorithm !== HASH_ALGORITHM && hashLegacy(payload.outputSummary) === payload.outputHash) {
      return { ok: true, algorithm: 'sha256-json-legacy' };
    }
  } catch (_) {
    return { ok: false, algorithm: null };
  }
  return { ok: false, algorithm: payload.hashAlgorithm || 'sha256-json-legacy' };
}

function normalizeStages(stages) {
  return [...(stages || [])]
    .map((s) => ({
      stageIndex: Number(s.stageIndex || 0),
      agentId: s.agentId,
      walletId: s.walletId || null,
      inputType: s.inputType,
      outputType: s.outputType,
      fee: String(s.fee)
    }))
    .sort((a, b) => a.stageIndex - b.stageIndex || String(a.agentId).localeCompare(String(b.agentId)));
}

function withHash(bundle) {
  const body = { ...bundle };
  delete body.bundleHash;
  return { ...body, bundleHash: hashCanonical(body) };
}

// Builds the evidence bundle for one pipeline from decoded HCS messages ({sequenceNumber, consensusTimestamp, message}).
export function buildEvidenceBundle({ pipelineId, network = 'testnet', topics, taskMessages, attestationMessages, reportMessages }) {
  if (!pipelineId) throw new Error('buildEvidenceBundle: pipelineId is required');
  if (!topics || !topics.task || !topics.attestation || !topics.report) {
    throw new Error('buildEvidenceBundle: topics.task, topics.attestation and topics.report are required');
  }

  const tasks = ascending(taskMessages || []);
  const blueprintMsg = tasks.find((m) => typeOf(m) === 'PIPELINE_BLUEPRINT' && payloadOf(m).pipelineId === pipelineId);
  if (!blueprintMsg) {
    throw new Error(`No PIPELINE_BLUEPRINT found for ${pipelineId}`);
  }
  const bp = payloadOf(blueprintMsg);
  const stages = normalizeStages(bp.stages);
  const taskId = bp.taskId || null;
  const triggerMsg = tasks.find((m) => typeOf(m) === 'TASK_BUNDLE' && payloadOf(m).taskId === taskId) || null;

  const rejectedAttestations = [];
  let duplicateAttestations = 0;
  const accepted = new Map();
  for (const m of ascending(attestationMessages || [])) {
    if (typeOf(m) !== 'TASK_ATTESTATION' || payloadOf(m).pipelineId !== pipelineId) continue;
    const p = payloadOf(m);
    const stage = stages.find((s) => s.agentId === p.agentId);
    const reject = (reason) => rejectedAttestations.push({ sequenceNumber: seqOf(m), agentId: p.agentId || null, reason });
    if (!stage) { reject('agent is not part of the blueprint'); continue; }
    if (m.message.senderId !== p.agentId) { reject('senderId does not match agentId'); continue; }
    if (Number(p.stageIndex) !== stage.stageIndex) { reject('stageIndex does not match blueprint'); continue; }
    const hash = checkAttestationHash(p);
    if (!hash.ok) { reject('outputHash does not match outputSummary'); continue; }
    if (accepted.has(p.agentId)) { duplicateAttestations += 1; continue; }
    accepted.set(p.agentId, { msg: m, hash });
  }

  const reportMsg = ascending(reportMessages || []).find((m) => typeOf(m) === 'HIVE_REPORT' && payloadOf(m).pipelineId === pipelineId) || null;

  const triggerRef = triggerMsg ? messageRef(topics.task, triggerMsg) : null;
  const agents = stages.map((stage) => {
    const entry = accepted.get(stage.agentId);
    const inputs = stage.stageIndex === 0
      ? (triggerRef ? [{ kind: 'trigger', sequenceNumber: triggerRef.sequenceNumber, messageHash: triggerRef.messageHash }] : [])
      : stages
        .filter((s) => s.stageIndex < stage.stageIndex && accepted.has(s.agentId))
        .map((s) => ({
          kind: 'attestation',
          agentId: s.agentId,
          sequenceNumber: seqOf(accepted.get(s.agentId).msg),
          outputHash: payloadOf(accepted.get(s.agentId).msg).outputHash
        }));
    return {
      agentId: stage.agentId,
      role: stage.outputType,
      stageIndex: stage.stageIndex,
      walletId: stage.walletId,
      fee: stage.fee,
      status: entry ? 'ATTESTED' : 'MISSING',
      inputs,
      attestation: entry
        ? {
          ...messageRef(topics.attestation, entry.msg),
          outputHash: payloadOf(entry.msg).outputHash,
          hashAlgorithm: entry.hash.algorithm,
          executionTimeMs: Number(payloadOf(entry.msg).executionTimeMs || 0)
        }
        : null
    };
  });

  const riskStage = stages.find((s) => s.outputType === 'RiskScore');
  const riskSummary = riskStage && accepted.has(riskStage.agentId) ? payloadOf(accepted.get(riskStage.agentId).msg).outputSummary || {} : null;
  const reportPayload = reportMsg ? payloadOf(reportMsg) : null;
  const attestedScore = riskSummary && Number.isFinite(Number(riskSummary.riskScore)) ? Number(riskSummary.riskScore) : null;
  const reportScore = reportPayload && Number.isFinite(Number(reportPayload.riskScore)) ? Number(reportPayload.riskScore) : null;
  const scoreConsistent = attestedScore !== null && reportScore !== null && attestedScore === reportScore;

  const missingAgents = agents.filter((a) => a.status === 'MISSING').map((a) => a.agentId);
  let status = 'COMPLETED';
  let failure = null;
  if (!triggerMsg) {
    status = 'INCOMPLETE';
    failure = { code: 'MISSING_TRIGGER', reason: `No TASK_BUNDLE for taskId ${taskId}`, missingAgents };
  } else if (missingAgents.length > 0) {
    status = 'INCOMPLETE';
    failure = { code: 'MISSING_ATTESTATIONS', reason: 'Not every blueprint stage has a valid attestation', missingAgents };
  } else if (!reportMsg) {
    status = 'INCOMPLETE';
    failure = { code: 'MISSING_REPORT', reason: 'No HIVE_REPORT for this pipeline', missingAgents };
  } else if (!scoreConsistent) {
    status = 'FAILED';
    failure = { code: 'RISK_SCORE_MISMATCH', reason: `Attested risk score ${attestedScore} differs from report risk score ${reportScore}`, missingAgents };
  }

  const startedAtMs = triggerMsg ? consensusToMs(triggerMsg.consensusTimestamp) : null;
  const completedAtMs = reportMsg ? consensusToMs(reportMsg.consensusTimestamp) : null;

  return withHash({
    schema: EVIDENCE_SCHEMA,
    network,
    pipelineId,
    taskId,
    topics: { task: topics.task, attestation: topics.attestation, report: topics.report },
    trigger: triggerMsg
      ? {
        ...triggerRef,
        triggerType: payloadOf(triggerMsg).triggerType || null,
        subject: {
          tokenId: (payloadOf(triggerMsg).triggerData || {}).tokenId || null,
          creatorWallet: (payloadOf(triggerMsg).triggerData || {}).creatorWallet || null
        }
      }
      : null,
    blueprint: {
      ...messageRef(topics.task, blueprintMsg),
      plannerMode: (bp.planner && bp.planner.mode) || null,
      stages,
      totalCost: String(bp.totalCost || '')
    },
    agents,
    result: {
      riskScore: attestedScore,
      riskLabel: riskSummary ? riskSummary.riskLabel || null : null,
      reportId: reportPayload ? reportPayload.reportId || null : null,
      reportRiskScore: reportScore,
      scoreConsistent,
      report: reportMsg
        ? { ...messageRef(topics.report, reportMsg), reportHash: hashCanonical(reportPayload) }
        : null
    },
    anomalies: { duplicateAttestations, rejectedAttestations },
    timing: {
      startedAt: startedAtMs === null ? null : new Date(startedAtMs).toISOString(),
      completedAt: completedAtMs === null ? null : new Date(completedAtMs).toISOString(),
      durationMs: startedAtMs !== null && completedAtMs !== null ? completedAtMs - startedAtMs : null
    },
    status,
    failure
  });
}

// Evidence for a task that never produced a blueprint (the plumber published PIPELINE_FAILED).
export function buildFailedTaskEvidence({ taskId, network = 'testnet', topics, taskMessages }) {
  const tasks = ascending(taskMessages || []);
  const failedMsg = tasks.find((m) => typeOf(m) === 'PIPELINE_FAILED' && payloadOf(m).taskId === taskId);
  if (!failedMsg) throw new Error(`No PIPELINE_FAILED found for task ${taskId}`);
  const triggerMsg = tasks.find((m) => typeOf(m) === 'TASK_BUNDLE' && payloadOf(m).taskId === taskId) || null;
  return withHash({
    schema: EVIDENCE_SCHEMA,
    network,
    pipelineId: `failed:${taskId}`,
    taskId,
    topics: { task: topics.task, attestation: topics.attestation, report: topics.report },
    trigger: triggerMsg ? { ...messageRef(topics.task, triggerMsg), triggerType: payloadOf(triggerMsg).triggerType || null } : null,
    blueprint: null,
    agents: [],
    result: null,
    anomalies: { duplicateAttestations: 0, rejectedAttestations: [] },
    timing: { startedAt: triggerMsg ? isoFromConsensus(triggerMsg.consensusTimestamp) : null, completedAt: isoFromConsensus(failedMsg.consensusTimestamp), durationMs: null },
    status: 'FAILED',
    failure: { code: 'PIPELINE_FAILED', reason: String(payloadOf(failedMsg).reason || 'unknown'), failedMessage: messageRef(topics.task, failedMsg), missingAgents: [] }
  });
}

// Compact representation published to HCS. Full bundle stays in the JSON artifact; the bundleHash binds the two.
export function toCompactEvidence(bundle, { artifactPath } = {}) {
  const ref = {
    schema: EVIDENCE_REF_SCHEMA,
    bundleSchema: bundle.schema,
    pipelineId: bundle.pipelineId,
    taskId: bundle.taskId,
    bundleHash: bundle.bundleHash,
    status: bundle.status,
    riskScore: bundle.result ? bundle.result.riskScore : null,
    riskLabel: bundle.result ? bundle.result.riskLabel : null,
    reportHash: bundle.result && bundle.result.report ? bundle.result.report.reportHash : null,
    reportSequence: bundle.result && bundle.result.report ? bundle.result.report.sequenceNumber : null,
    triggerSequence: bundle.trigger ? bundle.trigger.sequenceNumber : null,
    blueprintSequence: bundle.blueprint ? bundle.blueprint.sequenceNumber : null,
    attestations: bundle.agents
      .filter((a) => a.attestation)
      .map((a) => ({ agentId: a.agentId, sequenceNumber: a.attestation.sequenceNumber, outputHash: a.attestation.outputHash })),
    failure: bundle.failure ? { code: bundle.failure.code } : null,
    ...(artifactPath ? { artifact: artifactPath } : {})
  };
  const size = JSON.stringify(ref).length;
  if (size > MAX_HCS_MESSAGE_CHARS) {
    throw new Error(`Compact evidence is ${size} chars, over the ${MAX_HCS_MESSAGE_CHARS} limit`);
  }
  return ref;
}

// Re-reads the referenced HCS messages and recomputes every hash.
// fetchMessage(topicId, sequenceNumber) -> decoded message {sequenceNumber, consensusTimestamp, message} | null (throws if the network is unreachable)
export async function verifyEvidenceBundle(bundle, { fetchMessage, compactRef = null } = {}) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

  if (!bundle || bundle.schema !== EVIDENCE_SCHEMA) {
    add('schema', false, `expected ${EVIDENCE_SCHEMA}`);
    return { ok: false, checks };
  }
  add('schema', true, bundle.schema);

  let recomputed = null;
  try {
    const body = { ...bundle };
    delete body.bundleHash;
    recomputed = hashCanonical(body);
  } catch (err) {
    add('bundleHash', false, `cannot canonicalize: ${err.message}`);
  }
  if (recomputed !== null) {
    add('bundleHash', recomputed === bundle.bundleHash, recomputed === bundle.bundleHash ? bundle.bundleHash : `recomputed ${recomputed} != recorded ${bundle.bundleHash}`);
  }

  if (compactRef) {
    add('compactRef.bundleHash', compactRef.bundleHash === bundle.bundleHash, `ref ${compactRef.bundleHash}`);
    add('compactRef.pipelineId', compactRef.pipelineId === bundle.pipelineId, compactRef.pipelineId);
  }

  const fetchChecked = async (label, ref, expectedType, inspect) => {
    let msg;
    try {
      msg = await fetchMessage(ref.topicId, ref.sequenceNumber);
    } catch (err) {
      add(`${label}:fetch`, false, `MIRROR_UNAVAILABLE ${err.message}`);
      return null;
    }
    if (!msg) {
      add(`${label}:exists`, false, `no message at ${ref.topicId}#${ref.sequenceNumber}`);
      return null;
    }
    add(`${label}:exists`, true, `${ref.topicId}#${ref.sequenceNumber}`);
    add(`${label}:consensusTimestamp`, msg.consensusTimestamp === ref.consensusTimestamp, msg.consensusTimestamp);
    add(`${label}:type`, typeOf(msg) === expectedType, `${typeOf(msg)}`);
    let actualHash = null;
    try { actualHash = hashCanonical(msg.message); } catch (_) { /* reported below */ }
    add(`${label}:messageHash`, actualHash === ref.messageHash, actualHash === ref.messageHash ? ref.messageHash : `HCS content hashes to ${actualHash}, bundle recorded ${ref.messageHash}`);
    if (inspect) inspect(msg);
    return msg;
  };

  if (bundle.status === 'FAILED' && !bundle.blueprint) {
    // Failed-task evidence: only the trigger and the PIPELINE_FAILED message exist.
    if (bundle.trigger) await fetchChecked('trigger', bundle.trigger, 'TASK_BUNDLE');
    if (bundle.failure && bundle.failure.failedMessage) await fetchChecked('failure', bundle.failure.failedMessage, 'PIPELINE_FAILED');
    return { ok: checks.every((c) => c.ok), checks };
  }

  if (bundle.trigger) {
    await fetchChecked('trigger', bundle.trigger, 'TASK_BUNDLE', (msg) => {
      add('trigger:taskId', payloadOf(msg).taskId === bundle.taskId, String(payloadOf(msg).taskId));
    });
  } else {
    add('trigger:exists', bundle.status !== 'COMPLETED', 'no trigger recorded');
  }

  await fetchChecked('blueprint', bundle.blueprint, 'PIPELINE_BLUEPRINT', (msg) => {
    add('blueprint:pipelineId', payloadOf(msg).pipelineId === bundle.pipelineId, String(payloadOf(msg).pipelineId));
    let stagesMatch = false;
    try { stagesMatch = hashCanonical(normalizeStages(payloadOf(msg).stages)) === hashCanonical(bundle.blueprint.stages); } catch (_) { /* false */ }
    add('blueprint:stages', stagesMatch, 'stage list equals bundle');
  });

  for (const agent of bundle.agents) {
    if (!agent.attestation) {
      add(`agent:${agent.agentId}:attested`, bundle.status !== 'COMPLETED', 'no attestation recorded');
      continue;
    }
    await fetchChecked(`agent:${agent.agentId}`, agent.attestation, 'TASK_ATTESTATION', (msg) => {
      const p = payloadOf(msg);
      const hash = checkAttestationHash(p);
      add(`agent:${agent.agentId}:pipelineId`, p.pipelineId === bundle.pipelineId, String(p.pipelineId));
      add(`agent:${agent.agentId}:identity`, p.agentId === agent.agentId && msg.message.senderId === agent.agentId, `${p.agentId}/${msg.message.senderId}`);
      add(`agent:${agent.agentId}:stageIndex`, Number(p.stageIndex) === agent.stageIndex, String(p.stageIndex));
      add(`agent:${agent.agentId}:outputHash`, hash.ok && p.outputHash === agent.attestation.outputHash, hash.ok ? p.outputHash : 'outputHash does not match outputSummary');
    });
  }

  if (bundle.result && bundle.result.report) {
    await fetchChecked('report', bundle.result.report, 'HIVE_REPORT', (msg) => {
      let reportHash = null;
      try { reportHash = hashCanonical(payloadOf(msg)); } catch (_) { /* false */ }
      add('report:pipelineId', payloadOf(msg).pipelineId === bundle.pipelineId, String(payloadOf(msg).pipelineId));
      add('report:reportHash', reportHash === bundle.result.report.reportHash, reportHash || 'unhashable');
      add('report:riskScore', Number(payloadOf(msg).riskScore) === bundle.result.riskScore, `${payloadOf(msg).riskScore} vs attested ${bundle.result.riskScore}`);
    });
  } else {
    add('report:exists', bundle.status !== 'COMPLETED', 'no report recorded');
  }

  const allAttested = bundle.agents.length > 0 && bundle.agents.every((a) => a.status === 'ATTESTED');
  add('status:consistent', bundle.status !== 'COMPLETED' || (allAttested && Boolean(bundle.result && bundle.result.report) && bundle.result.scoreConsistent), `status=${bundle.status}`);

  return { ok: checks.every((c) => c.ok), checks };
}
