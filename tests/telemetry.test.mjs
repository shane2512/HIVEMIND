// Telemetry derivation tests over synthetic HCS events (TEST-ONLY fixtures).
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTelemetry } from '../agents/shared/core/telemetry.mjs';
import { ADMIN, healthyAgent, resetSeq, evt } from './helpers/events.mjs';
import { fullPipeline, wrap, ts, PIPELINE_ID, TASK_ID } from './helpers/pipeline-fixture.mjs';

const BASE = Date.UTC(2026, 0, 2, 0, 0, 0); // fixture consensus time origin
const opts = { adminAccounts: [ADMIN], heartbeatMaxAgeSec: 600 };

function registryFor(ids, t0) {
  resetSeq();
  return ids.flatMap((id, i) => healthyAgent(id, `0.0.${2000 + i}`, t0));
}

test('agent counts and heartbeat age come from lifecycle state', () => {
  const t0 = BASE - 100_000;
  const registryEvents = [...registryFor(['a1', 'a2'], t0)];
  const stale = healthyAgent('a3', '0.0.2999', t0 - 2_000_000);
  registryEvents.push(...stale.map((e, i) => ({ ...e, sequenceNumber: 500 + i })));
  const t = computeTelemetry({ registryEvents, nowMs: BASE, lifecycleOptions: opts });
  assert.equal(t.counts.active, 2);
  assert.equal(t.counts.stale, 1);
  const a1 = t.agents.find((a) => a.agentId === 'a1');
  assert.equal(a1.status, 'ACTIVE');
  assert.equal(a1.heartbeatAgeSec, 98);
});

test('empty registry is reported unavailable instead of a fabricated agent count', () => {
  const t = computeTelemetry({ nowMs: BASE });
  assert.equal(t.counts.total, 0);
  assert.ok(t.unavailable.some((u) => u.startsWith('agents')));
});

test('completed pipeline reports duration, risk, attestation count and unavailable settlement without a settlement agent', () => {
  const msgs = fullPipeline();
  const t = computeTelemetry({ ...{ taskEvents: msgs.taskMessages, attestationEvents: msgs.attestationMessages, reportEvents: msgs.reportMessages }, nowMs: BASE + 60_000 });
  const p = t.pipelines[0];
  assert.equal(p.status, 'COMPLETED');
  assert.equal(p.durationMs, 39_000);
  assert.equal(p.attestationCount, 5);
  assert.equal(p.currentStage, null);
  assert.equal(p.riskScore, 78);
  assert.equal(p.settlement, 'UNAVAILABLE');
  assert.equal(t.totals.completed, 1);
  assert.equal(t.totals.avgDurationMs, 39_000);
  assert.ok(t.unavailable.some((u) => u.startsWith('settlement')));
});

test('running pipeline shows the current stage, missing agents and per-agent pending age', () => {
  const msgs = fullPipeline();
  msgs.attestationMessages = msgs.attestationMessages.filter((m) => m.message.payload.agentId !== 'sentiment-01' && m.message.payload.stageIndex === 0);
  msgs.reportMessages = [];
  const t = computeTelemetry({ taskEvents: msgs.taskMessages, attestationEvents: msgs.attestationMessages, reportEvents: [], nowMs: BASE + 65_000 });
  const p = t.pipelines[0];
  assert.equal(p.status, 'RUNNING');
  assert.equal(p.currentStage, 0);
  assert.deepEqual(p.missingAgents.sort(), ['report-publisher-01', 'risk-scorer-01', 'sentiment-01']);
  assert.equal(p.durationFinal, false);
  assert.equal(p.durationMs, 65_000);
});

test('a pipeline that exceeds the timeout without a report is STALLED and its agent shows pending work age', () => {
  const msgs = fullPipeline();
  msgs.attestationMessages = msgs.attestationMessages.filter((m) => m.message.payload.agentId !== 'sentiment-01' && m.message.payload.stageIndex === 0);
  const registryEvents = registryFor(['sentiment-01'], BASE - 100_000);
  const t = computeTelemetry({ registryEvents, taskEvents: msgs.taskMessages, attestationEvents: msgs.attestationMessages, reportEvents: [], nowMs: BASE + 700_000, pipelineTimeoutSec: 600, lifecycleOptions: opts });
  assert.equal(t.pipelines[0].status, 'STALLED');
  assert.equal(t.totals.stalled, 1);
  assert.equal(t.agents.find((a) => a.agentId === 'sentiment-01').pendingWorkAgeSec, 695);
});

test('queue depth counts task bundles that have neither a blueprint nor a failure', () => {
  const msgs = fullPipeline();
  const extra = [
    wrap(70, 100_000, 'TASK_BUNDLE', 'watcher-01', { taskId: 'task-waiting', triggerType: 'HTS_TOKEN_CREATED', triggerData: {}, requiredOutputType: 'HCSPublication' }),
    wrap(71, 101_000, 'TASK_BUNDLE', 'watcher-01', { taskId: 'task-failed', triggerType: 'HTS_TOKEN_CREATED', triggerData: {}, requiredOutputType: 'HCSPublication' }),
    wrap(72, 102_000, 'PIPELINE_FAILED', 'plumber-01', { taskId: 'task-failed', reason: 'No valid pipeline found' })
  ];
  const t = computeTelemetry({ taskEvents: [...msgs.taskMessages, ...extra], attestationEvents: msgs.attestationMessages, reportEvents: msgs.reportMessages, nowMs: BASE + 200_000 });
  assert.equal(t.queueDepth, 1);
  assert.equal(t.totals.failed, 1);
  assert.equal(t.totals.failedTasksWithoutPipeline, 1);
});

test('evidence, settlement and refund state are read from HCS records', () => {
  const msgs = fullPipeline();
  const registryEvents = registryFor(['settlement-01'], BASE - 100_000);
  const att = [
    ...msgs.attestationMessages,
    wrap(80, 50_000, 'EVIDENCE_BUNDLE', 'report-publisher-01', { pipelineId: PIPELINE_ID, taskId: TASK_ID, bundleHash: 'sha256:abc', status: 'COMPLETED' }),
    wrap(81, 55_000, 'SETTLEMENT_RECORD', 'settlement-01', { status: 'FUNDED', pipelineId: PIPELINE_ID, releases: [] })
  ];
  let t = computeTelemetry({ registryEvents, taskEvents: msgs.taskMessages, attestationEvents: att, reportEvents: msgs.reportMessages, nowMs: BASE + 60_000, lifecycleOptions: opts });
  assert.equal(t.pipelines[0].evidence.bundleHash, 'sha256:abc');
  assert.equal(t.pipelines[0].settlement, 'FUNDED');

  att.push(wrap(82, 58_000, 'SETTLEMENT_RECORD', 'settlement-01', { status: 'SETTLED', pipelineId: PIPELINE_ID, releases: [{ agentId: 'a', txHash: '0xabc' }] }));
  t = computeTelemetry({ registryEvents, taskEvents: msgs.taskMessages, attestationEvents: att, reportEvents: msgs.reportMessages, nowMs: BASE + 60_000, lifecycleOptions: opts });
  assert.equal(t.pipelines[0].settlement, 'SETTLED');
  assert.deepEqual(t.pipelines[0].settlementTxHashes, ['0xabc']);

  att.push(wrap(83, 59_000, 'SETTLEMENT_RECORD', 'settlement-01', { status: 'PARTIAL_TIMEOUT', pipelineId: 'pipeline-other', releases: [], refund: { txHash: '0xdef', amount: '9' } }));
  t = computeTelemetry({ registryEvents, taskEvents: msgs.taskMessages, attestationEvents: att, reportEvents: msgs.reportMessages, nowMs: BASE + 60_000, lifecycleOptions: opts });
  assert.equal(t.pipelines[0].settlement, 'SETTLED');
});

test('an active settlement agent with no record yet means PENDING, not SETTLED', () => {
  const msgs = fullPipeline();
  const registryEvents = registryFor(['settlement-01'], BASE - 100_000);
  const t = computeTelemetry({ registryEvents, taskEvents: msgs.taskMessages, attestationEvents: msgs.attestationMessages, reportEvents: msgs.reportMessages, nowMs: BASE + 60_000, lifecycleOptions: opts });
  assert.equal(t.pipelines[0].settlement, 'PENDING');
});

test('PIPELINE_COMPLETE verification flag is surfaced, and is null when no completion exists', () => {
  const msgs = fullPipeline();
  let t = computeTelemetry({ taskEvents: msgs.taskMessages, attestationEvents: msgs.attestationMessages, reportEvents: msgs.reportMessages, nowMs: BASE + 60_000 });
  assert.equal(t.pipelines[0].allAttestationsVerified, null);
  const complete = wrap(90, 41_000, 'PIPELINE_COMPLETE', 'report-publisher-01', { pipelineId: PIPELINE_ID, taskId: TASK_ID, allAttestationsVerified: true });
  t = computeTelemetry({ taskEvents: [...msgs.taskMessages, complete], attestationEvents: msgs.attestationMessages, reportEvents: msgs.reportMessages, nowMs: BASE + 60_000 });
  assert.equal(t.pipelines[0].allAttestationsVerified, true);
});

void evt; void ts;
