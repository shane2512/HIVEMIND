// Role resolution tests with synthetic attestations (TEST-ONLY fixtures).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { STAGES, attestation } from './helpers/pipeline-fixture.mjs';

const require = createRequire(import.meta.url);
const { summariesByRole, summariesByLegacyAgentId } = require('../agents/shared/scripts/role-map.js');

const EXT_STAGES = STAGES.map((s) => (s.agentId === 'liquidity-01' ? { ...s, agentId: 'ext-liquidity-02' } : s));

function ext(seq, summary) {
  const m = attestation(seq, seq * 1000, 'liquidity-01', { summary });
  m.message.senderId = 'ext-liquidity-02';
  m.message.payload.agentId = 'ext-liquidity-02';
  return m;
}

test('a third-party agent that fills the LiquidityReport role is consumed like the built-in one', () => {
  const atts = [
    attestation(1, 1000, 'wallet-analyst-01'),
    attestation(2, 2000, 'sentiment-01'),
    ext(3, { tokenId: '0.0.9000', liquidityScore: 33 })
  ];
  const roles = summariesByRole(EXT_STAGES, atts);
  assert.equal(roles.get('LiquidityReport').agentId, 'ext-liquidity-02');
  assert.equal(roles.get('LiquidityReport').summary.liquidityScore, 33);
  assert.ok(roles.has('WalletHistory') && roles.has('SentimentScore'));
});

test('the legacy id lookup would have missed that agent (the gap this change closes)', () => {
  const atts = [attestation(1, 1000, 'wallet-analyst-01'), attestation(2, 2000, 'sentiment-01'), ext(3, { liquidityScore: 33 })];
  assert.equal(summariesByLegacyAgentId(atts).has('LiquidityReport'), false);
});

test('attestations from agents outside the blueprint, or with a mismatched sender, are not used', () => {
  const stranger = attestation(1, 1000, 'liquidity-01', { summary: { liquidityScore: 1 } });
  stranger.message.senderId = 'attacker-01';
  stranger.message.payload.agentId = 'attacker-01';
  const spoof = attestation(2, 2000, 'liquidity-01', { summary: { liquidityScore: 2 } });
  spoof.message.senderId = 'someone-else';
  const roles = summariesByRole(EXT_STAGES, [stranger, spoof]);
  assert.equal(roles.has('LiquidityReport'), false);
});

test('the first valid attestation per role wins and later duplicates are ignored', () => {
  const first = ext(5, { liquidityScore: 10 });
  const later = ext(9, { liquidityScore: 99 });
  const roles = summariesByRole(EXT_STAGES, [later, first]);
  assert.equal(roles.get('LiquidityReport').summary.liquidityScore, 10);
});

test('built-in agents still resolve through the blueprint exactly as before', () => {
  const atts = STAGES.map((s, i) => attestation(i + 1, (i + 1) * 1000, s.agentId));
  const roles = summariesByRole(STAGES, atts);
  assert.deepEqual([...roles.keys()].sort(), ['HCSPublication', 'LiquidityReport', 'RiskScore', 'SentimentScore', 'WalletHistory']);
  assert.equal(roles.get('RiskScore').agentId, 'risk-scorer-01');
});

test('legacy fallback still works when no blueprint is available', () => {
  const atts = STAGES.map((s, i) => attestation(i + 1, (i + 1) * 1000, s.agentId));
  const roles = summariesByLegacyAgentId(atts);
  assert.equal(roles.get('LiquidityReport').agentId, 'liquidity-01');
  assert.equal(roles.has('RiskScore'), true);
});
