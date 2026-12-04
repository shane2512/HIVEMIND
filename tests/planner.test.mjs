// Planner regression + lifecycle exclusion tests.
// Synthetic registry events below are TEST-ONLY fixtures; no network access happens in this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ADMIN, evt, resetSeq, registerPayload, claimedPayload, heartbeatPayload, manifestPayload, revokedPayload } from './helpers/events.mjs';

const require = createRequire(import.meta.url);
process.env.PLUMBER_PLANNER_MODE = 'deterministic';
process.env.PLUMBER_ROUTING_FEE_PERCENT = '8';
const { assemblePipeline } = require('../agents/shared/scripts/plumber-assemble.js');
const { createRegistryView } = require('../agents/shared/scripts/plumber-registry.js');

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
const WALLET = '0.0.2001';

const BUILTIN = [
  { agentId: 'wallet-analyst-01', agentType: 'WORKER', inputType: 'WalletAddress', outputType: 'WalletHistory', pricePerTask: '0.002' },
  { agentId: 'sentiment-01', agentType: 'WORKER', inputType: 'TokenId', outputType: 'SentimentScore', pricePerTask: '0.002' },
  { agentId: 'liquidity-01', agentType: 'WORKER', inputType: 'TokenId', outputType: 'LiquidityReport', pricePerTask: '0.002' },
  { agentId: 'risk-scorer-01', agentType: 'WORKER', inputType: 'WalletHistory+SentimentScore+LiquidityReport', outputType: 'RiskScore', pricePerTask: '0.004' },
  { agentId: 'report-publisher-01', agentType: 'WORKER', inputType: 'RiskScore+AllInputs', outputType: 'HCSPublication', pricePerTask: '0.002' }
];

const TASK_BUNDLE = {
  messageType: 'TASK_BUNDLE',
  payload: {
    taskId: 'task-1',
    triggerData: { tokenId: '0.0.9000', creatorWallet: '0.0.8000' },
    requiredOutputType: 'HCSPublication',
    maxBudget: '0.020'
  }
};

function manifestMap(list = BUILTIN, wallet = WALLET) {
  return new Map(list.map((m) => [m.agentId, { ...m, walletId: wallet }]));
}

function lifecycleEventsFor(list, { staleIds = [], revokedIds = [], unclaimedIds = [] } = {}) {
  resetSeq();
  const events = [];
  for (const m of list) {
    const reg = registerPayload(m.agentId, WALLET, T0, { agentType: m.agentType, inputType: m.inputType, outputType: m.outputType });
    events.push(evt('AGENT_REGISTER', m.agentId, reg, { atMs: T0, payer: WALLET }));
    if (unclaimedIds.includes(m.agentId)) continue;
    events.push(evt('AGENT_CLAIMED', ADMIN, claimedPayload(m.agentId, WALLET), { atMs: T0 + 1000, payer: ADMIN }));
    const hbAt = staleIds.includes(m.agentId) ? T0 + 2000 : T0 + 1_000_000;
    events.push(evt('AGENT_HEARTBEAT', m.agentId, heartbeatPayload(m.agentId, WALLET), { atMs: hbAt, payer: WALLET }));
    events.push(evt('AGENT_MANIFEST', m.agentId, manifestPayload(m.agentId, WALLET, {
      agentType: m.agentType, inputType: m.inputType, outputType: m.outputType, pricePerTask: m.pricePerTask
    }), { atMs: T0 + 3000, payer: WALLET }));
    if (revokedIds.includes(m.agentId)) {
      events.push(evt('AGENT_REVOKED', ADMIN, revokedPayload(m.agentId, WALLET), { atMs: T0 + 4000, payer: ADMIN }));
    }
  }
  return events;
}

function viewFor(events, mode = 'enforce') {
  return createRegistryView({
    topicId: '0.0.1',
    mode,
    options: { adminAccounts: [ADMIN], heartbeatMaxAgeSec: 600, enforcePayer: true },
    readRange: async (_topic, { afterSequence = 0 }) => events.filter((e) => e.sequenceNumber > afterSequence)
  });
}

const NOW = T0 + 1_100_000;

test('regression: original planner builds the 5-agent chain for the baseline manifests', async () => {
  const out = await assemblePipeline(manifestMap(), TASK_BUNDLE);
  assert.equal(out.ok, true);
  const stages = out.message.payload.stages;
  assert.deepEqual(stages.map((s) => s.agentId).sort(), BUILTIN.map((b) => b.agentId).sort());
  assert.equal(stages.find((s) => s.agentId === 'risk-scorer-01').stageIndex, 1);
  assert.equal(stages.find((s) => s.agentId === 'report-publisher-01').stageIndex, 2);
  assert.equal(out.message.payload.totalAgentFees, '0.012');
  assert.equal(out.message.payload.plumberRoutingFee, '0.001');
});

test('blueprint stages carry the agent walletId when the manifest has one', async () => {
  const out = await assemblePipeline(manifestMap(), TASK_BUNDLE);
  assert.ok(out.message.payload.stages.every((s) => s.walletId === WALLET));
});

test('planner returns PIPELINE_FAILED when a required agent is missing', async () => {
  const withoutLiquidity = manifestMap(BUILTIN.filter((b) => b.agentId !== 'liquidity-01'));
  const out = await assemblePipeline(withoutLiquidity, TASK_BUNDLE);
  assert.equal(out.ok, false);
  assert.equal(out.message.messageType, 'PIPELINE_FAILED');
});

test('registry view: all healthy agents are schedulable and plan succeeds', async () => {
  const view = viewFor(lifecycleEventsFor(BUILTIN));
  await view.sync();
  const { manifests, excluded } = await view.eligible(NOW);
  assert.equal(manifests.size, 5);
  assert.equal(excluded.length, 0);
  assert.equal((await assemblePipeline(manifests, TASK_BUNDLE)).ok, true);
});

test('registry view: stale agent is excluded and the pipeline fails instead of using it', async () => {
  const view = viewFor(lifecycleEventsFor(BUILTIN, { staleIds: ['liquidity-01'] }));
  await view.sync();
  const { manifests, excluded } = await view.eligible(NOW);
  assert.equal(manifests.has('liquidity-01'), false);
  assert.deepEqual(excluded.map((e) => [e.agentId, e.status]), [['liquidity-01', 'STALE']]);
  assert.equal((await assemblePipeline(manifests, TASK_BUNDLE)).ok, false);
});

test('registry view: revoked and unclaimed agents are excluded', async () => {
  const view = viewFor(lifecycleEventsFor(BUILTIN, { revokedIds: ['sentiment-01'], unclaimedIds: ['wallet-analyst-01'] }));
  await view.sync();
  const { manifests, excluded } = await view.eligible(NOW);
  assert.equal(manifests.has('sentiment-01'), false);
  assert.equal(manifests.has('wallet-analyst-01'), false);
  assert.deepEqual(excluded.map((e) => e.status).sort(), ['PENDING_CLAIM', 'REVOKED']);
});

test('registry view: planner prefers a healthy duplicate over a stale cheaper one', async () => {
  const extra = { agentId: 'liquidity-02', agentType: 'WORKER', inputType: 'TokenId', outputType: 'LiquidityReport', pricePerTask: '0.003' };
  const cheapButStale = { ...BUILTIN[2] };
  const list = [BUILTIN[0], BUILTIN[1], cheapButStale, extra, BUILTIN[3], BUILTIN[4]];
  const view = viewFor(lifecycleEventsFor(list, { staleIds: ['liquidity-01'] }));
  await view.sync();
  const { manifests } = await view.eligible(NOW);
  const out = await assemblePipeline(manifests, TASK_BUNDLE);
  assert.equal(out.ok, true);
  const ids = out.message.payload.stages.map((s) => s.agentId);
  assert.ok(ids.includes('liquidity-02'));
  assert.ok(!ids.includes('liquidity-01'));
});

test('registry view: a late heartbeat reactivates a stale agent without re-reading old events', async () => {
  const events = lifecycleEventsFor(BUILTIN, { staleIds: ['liquidity-01'] });
  const view = viewFor(events);
  await view.sync();
  assert.equal((await view.eligible(NOW)).manifests.has('liquidity-01'), false);
  events.push(evt('AGENT_HEARTBEAT', 'liquidity-01', heartbeatPayload('liquidity-01', WALLET), { atMs: NOW - 5000, payer: WALLET, seq: 9999 }));
  const added = await view.sync();
  assert.equal(added, 1);
  assert.equal((await view.eligible(NOW)).manifests.has('liquidity-01'), true);
});

test('registry view: legacy mode keeps pre-ETHGlobal behaviour (manifest-only agents are schedulable)', async () => {
  resetSeq();
  const events = BUILTIN.map((m) => evt('AGENT_MANIFEST', m.agentId, manifestPayload(m.agentId, WALLET, {
    agentType: m.agentType, inputType: m.inputType, outputType: m.outputType, pricePerTask: m.pricePerTask
  }), { atMs: T0, payer: WALLET }));
  const legacy = viewFor(events, 'legacy');
  await legacy.sync();
  assert.equal((await legacy.eligible(NOW)).manifests.size, 5);
  const enforce = viewFor(events, 'enforce');
  await enforce.sync();
  assert.equal((await enforce.eligible(NOW)).manifests.size, 0);
});

test('registry view: sync is incremental and does not re-add events', async () => {
  const view = viewFor(lifecycleEventsFor(BUILTIN));
  assert.ok((await view.sync()) > 0);
  assert.equal(await view.sync(), 0);
});
