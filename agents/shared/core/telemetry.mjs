// Operational telemetry derived from HCS events only. Pure and browser-safe (imported by the observer dashboard).
// A metric that cannot be derived from the events it was given is null and listed in `unavailable`; nothing is invented.
import { reduceLifecycle, summarizeStates, consensusToMs, AGENT_STATUS } from './lifecycle.mjs';

const seqOf = (m) => Number(m && m.sequenceNumber ? m.sequenceNumber : 0);
const typeOf = (m) => (m && m.message && m.message.messageType) || null;
const payloadOf = (m) => (m && m.message && m.message.payload) || {};

function timeOf(m) {
  const consensus = consensusToMs(m && m.consensusTimestamp);
  if (consensus !== null) return consensus;
  const iso = Date.parse(String(m && m.message && m.message.timestamp));
  return Number.isFinite(iso) ? iso : null;
}

const SETTLEMENT_LABEL = {
  FUNDED: 'FUNDED',
  SETTLED: 'SETTLED',
  PARTIAL_PAYMENT: 'PARTIAL_PAYMENT',
  PARTIAL_TIMEOUT: 'REFUNDED'
};

export function computeTelemetry({
  registryEvents = [],
  taskEvents = [],
  attestationEvents = [],
  reportEvents = [],
  nowMs = Date.now(),
  lifecycleOptions = {},
  pipelineTimeoutSec = 600
} = {}) {
  const unavailable = [];

  // ---- agents ----
  const states = reduceLifecycle(registryEvents, { ...lifecycleOptions, now: nowMs });
  const agents = [...states.values()]
    .map((s) => ({
      agentId: s.agentId,
      status: s.status,
      eligible: s.eligible,
      walletId: s.walletId,
      lastHeartbeatAtMs: s.lastHeartbeatAtMs,
      heartbeatAgeSec: s.heartbeatAgeSec,
      lastHeartbeatSequence: s.lastHeartbeatSequence,
      reasons: s.reasons,
      rejectedEvents: s.rejected.length,
      agentType: s.manifest ? s.manifest.agentType : null,
      role: s.manifest ? s.manifest.outputType : null,
      pendingWorkAgeSec: null
    }))
    .sort((a, b) => a.agentId.localeCompare(b.agentId));
  const counts = summarizeStates(states);
  if (registryEvents.length === 0) unavailable.push('agents (no registry events)');

  const tasks = [...taskEvents].sort((a, b) => seqOf(a) - seqOf(b));
  const attestations = [...attestationEvents].sort((a, b) => seqOf(a) - seqOf(b));
  const reports = [...reportEvents].sort((a, b) => seqOf(a) - seqOf(b));

  const bundlesByTask = new Map();
  const blueprintByTask = new Set();
  const failedTasks = new Map();
  const blueprints = [];
  const completeByPipeline = new Map();
  for (const m of tasks) {
    const t = typeOf(m);
    const p = payloadOf(m);
    if (t === 'TASK_BUNDLE' && p.taskId && !bundlesByTask.has(p.taskId)) bundlesByTask.set(p.taskId, m);
    else if (t === 'PIPELINE_BLUEPRINT' && p.pipelineId) { blueprints.push(m); if (p.taskId) blueprintByTask.add(p.taskId); }
    else if (t === 'PIPELINE_FAILED' && p.taskId && !failedTasks.has(p.taskId)) failedTasks.set(p.taskId, m);
    else if (t === 'PIPELINE_COMPLETE' && p.pipelineId && !completeByPipeline.has(p.pipelineId)) completeByPipeline.set(p.pipelineId, m);
  }

  const attestedByPipeline = new Map();
  const evidenceByPipeline = new Map();
  const settlementByPipeline = new Map();
  for (const m of attestations) {
    const t = typeOf(m);
    const p = payloadOf(m);
    if (!p.pipelineId) continue;
    if (t === 'TASK_ATTESTATION' && p.agentId) {
      if (!attestedByPipeline.has(p.pipelineId)) attestedByPipeline.set(p.pipelineId, new Map());
      const byAgent = attestedByPipeline.get(p.pipelineId);
      if (!byAgent.has(p.agentId)) byAgent.set(p.agentId, m);
    } else if (t === 'EVIDENCE_BUNDLE') {
      evidenceByPipeline.set(p.pipelineId, m);
    } else if (t === 'SETTLEMENT_RECORD') {
      if (!settlementByPipeline.has(p.pipelineId)) settlementByPipeline.set(p.pipelineId, []);
      settlementByPipeline.get(p.pipelineId).push(m);
    }
  }

  const reportByPipeline = new Map();
  for (const m of reports) {
    const p = payloadOf(m);
    if (typeOf(m) === 'HIVE_REPORT' && p.pipelineId && !reportByPipeline.has(p.pipelineId)) reportByPipeline.set(p.pipelineId, m);
  }

  const settlementAgent = states.get('settlement-01');
  const settlementAgentActive = Boolean(settlementAgent && settlementAgent.status === AGENT_STATUS.ACTIVE);

  // ---- pipelines ----
  const pipelines = [];
  const pendingAgeByAgent = new Map();
  for (const bpMsg of [...blueprints].reverse()) {
    const bp = payloadOf(bpMsg);
    const stages = [...(bp.stages || [])].sort((a, b) => Number(a.stageIndex) - Number(b.stageIndex));
    const attested = attestedByPipeline.get(bp.pipelineId) || new Map();
    const trigger = bundlesByTask.get(bp.taskId) || null;
    const report = reportByPipeline.get(bp.pipelineId) || null;
    const complete = completeByPipeline.get(bp.pipelineId) || null;
    const evidenceMsg = evidenceByPipeline.get(bp.pipelineId) || null;
    const evidence = evidenceMsg ? payloadOf(evidenceMsg) : null;
    const startedAtMs = timeOf(trigger) ?? timeOf(bpMsg);
    const blueprintAtMs = timeOf(bpMsg);
    const reportAtMs = report ? timeOf(report) : null;

    const missing = stages.filter((s) => !attested.has(s.agentId));
    const currentStage = missing.length ? Math.min(...missing.map((s) => Number(s.stageIndex))) : null;

    let status;
    if (evidence && evidence.status === 'FAILED') status = 'FAILED';
    else if (report || complete) status = 'COMPLETED';
    else if (nowMs - (startedAtMs ?? nowMs) > pipelineTimeoutSec * 1000) status = 'STALLED';
    else status = 'RUNNING';

    if (status === 'RUNNING' || status === 'STALLED') {
      for (const s of missing) {
        if (Number(s.stageIndex) === currentStage && blueprintAtMs !== null) {
          const age = Math.max(0, Math.round((nowMs - blueprintAtMs) / 1000));
          pendingAgeByAgent.set(s.agentId, Math.max(age, pendingAgeByAgent.get(s.agentId) || 0));
        }
      }
    }

    const records = (settlementByPipeline.get(bp.pipelineId) || []).sort((a, b) => seqOf(a) - seqOf(b));
    const lastRecord = records.length ? records[records.length - 1] : null;
    let settlement;
    if (lastRecord) settlement = SETTLEMENT_LABEL[payloadOf(lastRecord).status] || payloadOf(lastRecord).status;
    else if (settlementAgentActive) settlement = 'PENDING';
    else settlement = 'UNAVAILABLE';

    pipelines.push({
      pipelineId: bp.pipelineId,
      taskId: bp.taskId || null,
      status,
      currentStage,
      stageCount: new Set(stages.map((s) => Number(s.stageIndex))).size,
      attestationCount: attested.size,
      expectedAttestations: stages.length,
      missingAgents: missing.map((s) => s.agentId),
      startedAtMs,
      durationMs: startedAtMs !== null ? (reportAtMs !== null ? reportAtMs - startedAtMs : status === 'COMPLETED' ? null : nowMs - startedAtMs) : null,
      durationFinal: reportAtMs !== null,
      reportPublished: Boolean(report),
      riskScore: report ? payloadOf(report).riskScore ?? null : null,
      riskLabel: report ? payloadOf(report).riskLabel ?? null : null,
      evidence: evidence ? { status: evidence.status, bundleHash: evidence.bundleHash, sequenceNumber: seqOf(evidenceMsg) } : null,
      allAttestationsVerified: complete ? payloadOf(complete).allAttestationsVerified === true : null,
      settlement,
      settlementTxHashes: records.flatMap((r) => (payloadOf(r).releases || []).map((x) => x.txHash).filter(Boolean)),
      refund: lastRecord && payloadOf(lastRecord).refund ? payloadOf(lastRecord).refund : null,
      sequences: {
        blueprint: seqOf(bpMsg),
        trigger: trigger ? seqOf(trigger) : null,
        report: report ? seqOf(report) : null,
        evidence: evidenceMsg ? seqOf(evidenceMsg) : null,
        settlement: lastRecord ? seqOf(lastRecord) : null
      }
    });
  }

  for (const a of agents) {
    if (pendingAgeByAgent.has(a.agentId)) a.pendingWorkAgeSec = pendingAgeByAgent.get(a.agentId);
  }

  const queueDepth = [...bundlesByTask.keys()].filter((id) => !blueprintByTask.has(id) && !failedTasks.has(id)).length;
  const completed = pipelines.filter((p) => p.status === 'COMPLETED').length;
  const failedPipelines = pipelines.filter((p) => p.status === 'FAILED').length;
  const failed = failedPipelines + failedTasks.size;
  const stalled = pipelines.filter((p) => p.status === 'STALLED').length;
  const running = pipelines.filter((p) => p.status === 'RUNNING').length;

  const doneDurations = pipelines.filter((p) => p.durationFinal && p.durationMs !== null).map((p) => p.durationMs);
  const avgDurationMs = doneDurations.length ? Math.round(doneDurations.reduce((s, n) => s + n, 0) / doneDurations.length) : null;
  if (avgDurationMs === null) unavailable.push('averageDurationMs (no completed pipeline in window)');
  if (!settlementAgentActive) unavailable.push('settlement (no active settlement-01 agent)');

  return {
    generatedAtMs: nowMs,
    agents,
    counts: {
      total: counts.total,
      active: counts[AGENT_STATUS.ACTIVE],
      stale: counts[AGENT_STATUS.STALE],
      revoked: counts[AGENT_STATUS.REVOKED],
      pending: counts[AGENT_STATUS.PENDING_CLAIM] + counts[AGENT_STATUS.AWAITING_HEARTBEAT] + counts[AGENT_STATUS.NO_MANIFEST],
      draining: counts[AGENT_STATUS.DRAINING]
    },
    queueDepth,
    pipelines,
    totals: { completed, failed, running, stalled, avgDurationMs, failedTasksWithoutPipeline: failedTasks.size },
    settlementAgentActive,
    unavailable
  };
}
