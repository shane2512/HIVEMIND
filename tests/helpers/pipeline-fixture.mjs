// TEST-ONLY synthetic HCS pipeline. Builds task/attestation/report message lists shaped like Mirror Node decoded output.
import { hashCanonical, hashLegacy, HASH_ALGORITHM } from '../../agents/shared/core/canonical.mjs';

export const TOPICS = { task: '0.0.100', attestation: '0.0.101', report: '0.0.102' };
export const PIPELINE_ID = 'pipeline-test-1';
export const TASK_ID = 'task-test-1';
const BASE = Date.UTC(2026, 0, 2, 0, 0, 0);

export const ts = (offsetMs) => {
  const ms = BASE + offsetMs;
  return `${Math.floor(ms / 1000)}.${String((ms % 1000) * 1_000_000).padStart(9, '0')}`;
};

export function wrap(seq, offsetMs, messageType, senderId, payload) {
  return {
    sequenceNumber: seq,
    consensusTimestamp: ts(offsetMs),
    payerAccountId: '0.0.1001',
    message: { ucpVersion: '1.0', messageType, senderId, timestamp: new Date(BASE + offsetMs).toISOString(), payload }
  };
}

export const STAGES = [
  { stageIndex: 0, agentId: 'wallet-analyst-01', walletId: '0.0.2001', inputType: 'WalletAddress', outputType: 'WalletHistory', fee: '0.002', parallel: true },
  { stageIndex: 0, agentId: 'sentiment-01', walletId: '0.0.2002', inputType: 'TokenId', outputType: 'SentimentScore', fee: '0.002', parallel: true },
  { stageIndex: 0, agentId: 'liquidity-01', walletId: '0.0.2003', inputType: 'TokenId', outputType: 'LiquidityReport', fee: '0.002', parallel: true },
  { stageIndex: 1, agentId: 'risk-scorer-01', walletId: '0.0.2004', inputType: 'WalletHistory+SentimentScore+LiquidityReport', outputType: 'RiskScore', fee: '0.004', parallel: false, dependsOn: [0] },
  { stageIndex: 2, agentId: 'report-publisher-01', walletId: '0.0.2005', inputType: 'RiskScore+AllInputs', outputType: 'HCSPublication', fee: '0.002', parallel: false, dependsOn: [1] }
];

const SUMMARIES = {
  'wallet-analyst-01': { walletId: '0.0.8000', accountAgeHours: 720, totalTransactions: 145, activityScore: 65 },
  'sentiment-01': { tokenId: '0.0.9000', mentionCount: 3, sentimentLabel: 'NEUTRAL', sentimentScore: 50 },
  'liquidity-01': { tokenId: '0.0.9000', holderCount: 3, top1HolderPercent: 95, liquidityScore: 20 },
  'risk-scorer-01': { tokenId: '0.0.9000', riskScore: 78, riskLabel: 'HIGH', recommendation: 'CAUTION' },
  'report-publisher-01': { reportId: 'report-test-1', riskScore: 78, riskLabel: 'HIGH' }
};

export function attestation(seq, offsetMs, agentId, { pipelineId = PIPELINE_ID, stageIndex, summary, legacy = false, senderId = agentId, outputHash } = {}) {
  const stage = STAGES.find((s) => s.agentId === agentId);
  const outputSummary = summary || SUMMARIES[agentId];
  const payload = {
    pipelineId,
    taskId: TASK_ID,
    stageIndex: stageIndex === undefined ? stage.stageIndex : stageIndex,
    agentId,
    outputHash: outputHash || (legacy ? hashLegacy(outputSummary) : hashCanonical(outputSummary)),
    outputSummary,
    executionTimeMs: 1200,
    ...(legacy ? {} : { hashAlgorithm: HASH_ALGORITHM })
  };
  return wrap(seq, offsetMs, 'TASK_ATTESTATION', senderId, payload);
}

export function fullPipeline(options = {}) {
  const pid = options.pipelineId || PIPELINE_ID;
  const taskMessages = [
    wrap(10, 0, 'TASK_BUNDLE', 'watcher-01', {
      taskId: TASK_ID,
      triggerType: 'HTS_TOKEN_CREATED',
      triggerData: { tokenId: '0.0.9000', creatorWallet: '0.0.8000' },
      requiredOutputType: 'HCSPublication',
      maxBudget: '0.020'
    }),
    wrap(11, 5000, 'PIPELINE_BLUEPRINT', 'plumber-01', {
      pipelineId: pid,
      taskId: TASK_ID,
      planner: { mode: 'deterministic', provider: 'local' },
      stages: STAGES,
      totalAgentFees: '0.012',
      plumberRoutingFee: '0.001',
      totalCost: '0.013'
    })
  ];
  const legacy = Boolean(options.legacy);
  const attestationMessages = [
    attestation(20, 20000, 'wallet-analyst-01', { legacy, pipelineId: pid }),
    attestation(21, 21000, 'sentiment-01', { legacy, pipelineId: pid }),
    attestation(22, 22000, 'liquidity-01', { legacy, pipelineId: pid }),
    attestation(23, 30000, 'risk-scorer-01', { legacy, pipelineId: pid }),
    attestation(24, 40000, 'report-publisher-01', { legacy, pipelineId: pid })
  ];
  const reportMessages = [
    wrap(30, 39000, 'HIVE_REPORT', 'report-publisher-01', {
      reportId: 'report-test-1', pipelineId: pid, tokenId: '0.0.9000', riskScore: options.reportRiskScore ?? 78, riskLabel: 'HIGH', summary: 'test report'
    })
  ];
  return { taskMessages, attestationMessages, reportMessages };
}

// Fake Mirror Node lookup over fixture messages.
export function fetcherFor({ taskMessages, attestationMessages, reportMessages }, { fail = false } = {}) {
  const byTopic = { [TOPICS.task]: taskMessages, [TOPICS.attestation]: attestationMessages, [TOPICS.report]: reportMessages };
  return async (topicId, seq) => {
    if (fail) throw new Error('Mirror Node request failed (503)');
    return (byTopic[topicId] || []).find((m) => m.sequenceNumber === seq) || null;
  };
}
