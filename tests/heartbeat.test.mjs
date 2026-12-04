import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { reduceLifecycle, AGENT_STATUS } from '../agents/shared/core/lifecycle.mjs';
import { ADMIN, evt, resetSeq, registerPayload, claimedPayload } from './helpers/events.mjs';

const require = createRequire(import.meta.url);
process.env.HCS_REGISTRY_TOPIC = '0.0.77';
const { buildHeartbeatMessage, startHeartbeat } = require('../agents/shared/scripts/heartbeat.js');

test('heartbeat message built by agents is accepted by the lifecycle reducer', () => {
  resetSeq();
  const t0 = Date.UTC(2026, 0, 1, 12);
  const wallet = '0.0.2001';
  const hb = buildHeartbeatMessage({ agentId: 'a1', walletId: wallet, ttlSec: 360, now: new Date(t0 + 2000) });
  const events = [
    evt('AGENT_REGISTER', 'a1', registerPayload('a1', wallet, t0), { atMs: t0, payer: wallet }),
    evt('AGENT_CLAIMED', ADMIN, claimedPayload('a1', wallet), { atMs: t0 + 1000, payer: ADMIN }),
    evt('AGENT_HEARTBEAT', 'a1', hb.payload, { atMs: t0 + 2000, payer: wallet }),
    evt('AGENT_MANIFEST', 'a1', { agentId: 'a1', agentType: 'WORKER', inputType: 'TokenId', outputType: 'X', pricePerTask: '0.1', walletId: wallet }, { atMs: t0 + 3000, payer: wallet })
  ];
  const state = reduceLifecycle(events, { now: t0 + 10_000, adminAccounts: [ADMIN] }).get('a1');
  assert.equal(state.status, AGENT_STATUS.ACTIVE);
  assert.equal(hb.payload.lease.ttlSec, 360);
});

test('startHeartbeat publishes immediately, survives publish failures and stops', async () => {
  const published = [];
  let failNext = true;
  const publish = async (topic, message) => {
    if (failNext) {
      failNext = false;
      throw new Error('simulated HCS outage');
    }
    published.push({ topic, type: message.messageType, agent: message.payload.agentId });
  };
  const handle = startHeartbeat({
    agentId: 'a1',
    walletId: '0.0.2001',
    publish,
    settings: { enabled: true, intervalSec: 0.05, ttlSec: 120 }
  });
  await new Promise((r) => setTimeout(r, 300));
  handle.stop();
  const countAtStop = published.length;
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(countAtStop >= 2, `expected >=2 heartbeats after one failure, got ${countAtStop}`);
  assert.equal(published.length, countAtStop);
  assert.deepEqual(published[0], { topic: '0.0.77', type: 'AGENT_HEARTBEAT', agent: 'a1' });
});

test('startHeartbeat does nothing when disabled', () => {
  let calls = 0;
  const handle = startHeartbeat({ agentId: 'a1', walletId: '0.0.1', publish: async () => { calls += 1; }, settings: { enabled: false, intervalSec: 1, ttlSec: 3 } });
  handle.stop();
  assert.equal(calls, 0);
});
