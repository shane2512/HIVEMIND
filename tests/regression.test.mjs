// Regression: facts about the pre-ETHGlobal pipeline that must keep working. No network, no mocks of protocol behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validateUCPMessage, buildUCPMessage, VALID_MESSAGE_TYPES } = require('../agents/shared/ucp-schema.js');
const { manifestPayloads } = require('../scripts/publish-manifests.js');
const { splitTypes, deriveInitialTypes } = require('../agents/shared/scripts/plumber-assemble.js');

process.env.PIPE_TOKEN_ID = '0.0.5000';
process.env.HEDERA_OPERATOR_ID = '0.0.1001';

test('every original message type is still valid UCP', () => {
  for (const type of ['AGENT_MANIFEST', 'AGENT_REGISTER', 'AGENT_CLAIMED', 'AGENT_HEARTBEAT', 'AGENT_REVOKED', 'TASK_BUNDLE',
    'PIPELINE_BLUEPRINT', 'TASK_ASSIGNMENT', 'TASK_ATTESTATION', 'HIVE_REPORT', 'PIPELINE_COMPLETE', 'PIPELINE_FAILED']) {
    assert.ok(VALID_MESSAGE_TYPES.includes(type), type);
    assert.equal(validateUCPMessage(buildUCPMessage(type, 'x', {})), true);
  }
});

test('new message types are valid UCP and unknown types are still rejected', () => {
  assert.equal(validateUCPMessage(buildUCPMessage('EVIDENCE_BUNDLE', 'x', {})), true);
  assert.equal(validateUCPMessage(buildUCPMessage('SETTLEMENT_RECORD', 'x', {})), true);
  assert.throws(() => validateUCPMessage(buildUCPMessage('NOT_REAL', 'x', {})), /Unknown messageType/);
  assert.throws(() => validateUCPMessage({ ucpVersion: '2.0', messageType: 'TASK_BUNDLE', senderId: 'x', timestamp: 't', payload: {} }), /Unsupported UCP version/);
  assert.throws(() => validateUCPMessage({ messageType: 'TASK_BUNDLE' }), /Missing UCP field/);
});

test('the seven original agents keep their roles, types and prices in the manifest set', () => {
  const byId = new Map(manifestPayloads().map((m) => [m.payload.agentId, m.payload]));
  const expected = {
    'watcher-01': ['HTSEventStream', 'TaskBundle', '0.001'],
    'plumber-01': ['AgentManifest+TaskBundle', 'PipelineBlueprint', '0'],
    'wallet-analyst-01': ['WalletAddress', 'WalletHistory', '0.002'],
    'sentiment-01': ['TokenId', 'SentimentScore', '0.002'],
    'liquidity-01': ['TokenId', 'LiquidityReport', '0.002'],
    'risk-scorer-01': ['WalletHistory+SentimentScore+LiquidityReport', 'RiskScore', '0.004'],
    'report-publisher-01': ['RiskScore+AllInputs', 'HCSPublication', '0.002']
  };
  for (const [id, [input, output, price]] of Object.entries(expected)) {
    const m = byId.get(id);
    assert.ok(m, `${id} missing`);
    assert.deepEqual([m.inputType, m.outputType, m.pricePerTask], [input, output, price], id);
  }
});

test('the settlement agent is a coordinator, so the planner never schedules it as a worker', () => {
  const settlement = manifestPayloads().find((m) => m.payload.agentId === 'settlement-01').payload;
  assert.equal(settlement.agentType, 'COORDINATOR');
});

test('type helpers used by the planner behave as before', () => {
  assert.deepEqual(splitTypes('A+B + C'), ['A', 'B', 'C']);
  assert.deepEqual([...deriveInitialTypes({ payload: { triggerData: { tokenId: '0.0.1', creatorWallet: '0.0.2' } } })].sort(), ['TokenId', 'WalletAddress']);
});
