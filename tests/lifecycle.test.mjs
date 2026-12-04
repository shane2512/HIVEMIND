import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reduceLifecycle,
  selectEligibleManifests,
  summarizeStates,
  validateLifecyclePayload,
  AGENT_STATUS
} from '../agents/shared/core/lifecycle.mjs';
import {
  ADMIN, evt, resetSeq, registerPayload, claimedPayload, heartbeatPayload, manifestPayload, revokedPayload, healthyAgent
} from './helpers/events.mjs';

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
const WALLET = '0.0.2001';
const opts = (now, extra = {}) => ({ now, adminAccounts: [ADMIN], heartbeatMaxAgeSec: 600, ...extra });

test('registration without claim stays PENDING_CLAIM and is not eligible', () => {
  resetSeq();
  const events = [evt('AGENT_REGISTER', 'a1', registerPayload('a1', WALLET, T0), { atMs: T0, payer: WALLET })];
  const states = reduceLifecycle(events, opts(T0 + 5000));
  assert.equal(states.get('a1').status, AGENT_STATUS.PENDING_CLAIM);
  assert.equal(selectEligibleManifests(states).size, 0);
});

test('claim by non-admin payer is rejected', () => {
  resetSeq();
  const events = [
    evt('AGENT_REGISTER', 'a1', registerPayload('a1', WALLET, T0), { atMs: T0, payer: WALLET }),
    evt('AGENT_CLAIMED', 'a1', claimedPayload('a1', WALLET), { atMs: T0 + 1000, payer: WALLET })
  ];
  const state = reduceLifecycle(events, opts(T0 + 5000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.PENDING_CLAIM);
  assert.match(state.rejected[0].reason, /not a registry admin/);
});

test('claim with wrong claimRef or wrong wallet is rejected', () => {
  resetSeq();
  const events = [
    evt('AGENT_REGISTER', 'a1', registerPayload('a1', WALLET, T0), { atMs: T0, payer: WALLET }),
    evt('AGENT_CLAIMED', ADMIN, claimedPayload('a1', WALLET, { claimRef: 'other' }), { atMs: T0 + 1000, payer: ADMIN }),
    evt('AGENT_CLAIMED', ADMIN, claimedPayload('a1', '0.0.9999'), { atMs: T0 + 2000, payer: ADMIN })
  ];
  const state = reduceLifecycle(events, opts(T0 + 5000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.PENDING_CLAIM);
  assert.equal(state.rejected.length, 2);
});

test('claim after challenge expiry is rejected', () => {
  resetSeq();
  const events = [
    evt('AGENT_REGISTER', 'a1', registerPayload('a1', WALLET, T0), { atMs: T0, payer: WALLET }),
    evt('AGENT_CLAIMED', ADMIN, claimedPayload('a1', WALLET), { atMs: T0 + 601_000, payer: ADMIN })
  ];
  const state = reduceLifecycle(events, opts(T0 + 700_000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.PENDING_CLAIM);
  assert.match(state.rejected[0].reason, /challenge expiry/);
});

test('claimed agent without heartbeat is AWAITING_HEARTBEAT', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0).slice(0, 2);
  const state = reduceLifecycle(events, opts(T0 + 5000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.AWAITING_HEARTBEAT);
});

test('healthy agent is ACTIVE and its manifest is selectable', () => {
  resetSeq();
  const states = reduceLifecycle(healthyAgent('a1', WALLET, T0), opts(T0 + 10_000));
  assert.equal(states.get('a1').status, AGENT_STATUS.ACTIVE);
  assert.equal(states.get('a1').heartbeatAgeSec, 8);
  assert.deepEqual([...selectEligibleManifests(states).keys()], ['a1']);
});

test('stale heartbeat makes the agent STALE and excluded', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  // Heartbeat at T0+2s with ttl 300s -> lease until T0+302s.
  const fresh = reduceLifecycle(events, opts(T0 + 300_000)).get('a1');
  assert.equal(fresh.status, AGENT_STATUS.ACTIVE);
  const stale = reduceLifecycle(events, opts(T0 + 303_000)).get('a1');
  assert.equal(stale.status, AGENT_STATUS.STALE);
  assert.equal(stale.eligible, false);
});

test('heartbeatMaxAgeSec caps a long ttl', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  events[2] = evt('AGENT_HEARTBEAT', 'a1', heartbeatPayload('a1', WALLET, 86_000), { atMs: T0 + 2000, payer: WALLET, seq: 3 });
  const state = reduceLifecycle(events, opts(T0 + 2000 + 601_000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.STALE);
});

test('a new heartbeat revives a stale agent', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  events.push(evt('AGENT_HEARTBEAT', 'a1', heartbeatPayload('a1', WALLET), { atMs: T0 + 1_000_000, payer: WALLET }));
  const state = reduceLifecycle(events, opts(T0 + 1_010_000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.ACTIVE);
});

test('heartbeat before claim is rejected', () => {
  resetSeq();
  const events = [
    evt('AGENT_REGISTER', 'a1', registerPayload('a1', WALLET, T0), { atMs: T0, payer: WALLET }),
    evt('AGENT_HEARTBEAT', 'a1', heartbeatPayload('a1', WALLET), { atMs: T0 + 1000, payer: WALLET })
  ];
  const state = reduceLifecycle(events, opts(T0 + 2000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.PENDING_CLAIM);
  assert.match(state.rejected[0].reason, /before claim/);
});

test('heartbeat paid by an unrelated account is rejected', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  events[2] = evt('AGENT_HEARTBEAT', 'a1', heartbeatPayload('a1', WALLET), { atMs: T0 + 2000, payer: '0.0.6666', seq: 3 });
  const state = reduceLifecycle(events, opts(T0 + 3000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.AWAITING_HEARTBEAT);
});

test('malformed heartbeat and manifest are rejected, not applied', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0).slice(0, 2);
  events.push(evt('AGENT_HEARTBEAT', 'a1', heartbeatPayload('a1', WALLET, -5), { atMs: T0 + 2000, payer: WALLET }));
  events.push(evt('AGENT_MANIFEST', 'a1', manifestPayload('a1', WALLET, { inputType: '' }), { atMs: T0 + 3000, payer: WALLET }));
  const state = reduceLifecycle(events, opts(T0 + 4000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.AWAITING_HEARTBEAT);
  assert.equal(state.rejected.length, 2);
  assert.equal(state.manifest, null);
});

test('manifest before registration is rejected', () => {
  resetSeq();
  const events = [evt('AGENT_MANIFEST', 'ghost', manifestPayload('ghost', WALLET), { atMs: T0, payer: WALLET })];
  const states = reduceLifecycle(events, opts(T0 + 1000));
  assert.equal(selectEligibleManifests(states).size, 0);
  assert.match(states.get('ghost').rejected[0].reason, /before AGENT_REGISTER/);
});

test('revocation by the admin deactivates the agent and blocks later events', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  events.push(evt('AGENT_REVOKED', ADMIN, revokedPayload('a1', WALLET, 'heartbeat-timeout'), { atMs: T0 + 10_000, payer: ADMIN }));
  events.push(evt('AGENT_HEARTBEAT', 'a1', heartbeatPayload('a1', WALLET), { atMs: T0 + 11_000, payer: WALLET }));
  const state = reduceLifecycle(events, opts(T0 + 12_000)).get('a1');
  assert.equal(state.status, AGENT_STATUS.REVOKED);
  assert.equal(state.revokedReason, 'heartbeat-timeout');
  assert.match(state.rejected[state.rejected.length - 1].reason, /after revocation/);
});

test('an agent can revoke itself through its own wallet', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  events.push(evt('AGENT_REVOKED', 'a1', revokedPayload('a1', WALLET, 'self-shutdown'), { atMs: T0 + 10_000, payer: WALLET }));
  assert.equal(reduceLifecycle(events, opts(T0 + 12_000)).get('a1').status, AGENT_STATUS.REVOKED);
});

test('revocation by an unrelated account is rejected', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  events.push(evt('AGENT_REVOKED', 'x', revokedPayload('a1', WALLET), { atMs: T0 + 10_000, payer: '0.0.6666' }));
  assert.equal(reduceLifecycle(events, opts(T0 + 12_000)).get('a1').status, AGENT_STATUS.ACTIVE);
});

test('re-registration after revocation requires a new claim (reactivation path)', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  events.push(evt('AGENT_REVOKED', ADMIN, revokedPayload('a1', WALLET), { atMs: T0 + 10_000, payer: ADMIN }));
  const t1 = T0 + 100_000;
  events.push(evt('AGENT_REGISTER', 'a1', registerPayload('a1', WALLET, t1), { atMs: t1, payer: WALLET }));
  assert.equal(reduceLifecycle(events, opts(t1 + 1000)).get('a1').status, AGENT_STATUS.PENDING_CLAIM);
  events.push(evt('AGENT_CLAIMED', ADMIN, claimedPayload('a1', WALLET), { atMs: t1 + 1000, payer: ADMIN }));
  events.push(evt('AGENT_HEARTBEAT', 'a1', heartbeatPayload('a1', WALLET), { atMs: t1 + 2000, payer: WALLET }));
  events.push(evt('AGENT_MANIFEST', 'a1', manifestPayload('a1', WALLET), { atMs: t1 + 3000, payer: WALLET }));
  assert.equal(reduceLifecycle(events, opts(t1 + 4000)).get('a1').status, AGENT_STATUS.ACTIVE);
});

test('re-registering a live agent id with another wallet is rejected', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  events.push(evt('AGENT_REGISTER', 'a1', registerPayload('a1', '0.0.7777', T0 + 5000), { atMs: T0 + 5000, payer: '0.0.7777' }));
  const state = reduceLifecycle(events, opts(T0 + 6000)).get('a1');
  assert.equal(state.walletId, WALLET);
  assert.equal(state.status, AGENT_STATUS.ACTIVE);
});

test('draining heartbeat removes the agent from selection', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0);
  events.push(evt('AGENT_HEARTBEAT', 'a1', heartbeatPayload('a1', WALLET, 300, { status: 'draining' }), { atMs: T0 + 5000, payer: WALLET }));
  const states = reduceLifecycle(events, opts(T0 + 6000));
  assert.equal(states.get('a1').status, AGENT_STATUS.DRAINING);
  assert.equal(selectEligibleManifests(states).size, 0);
});

test('events are applied in sequence order regardless of input order', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0).reverse();
  assert.equal(reduceLifecycle(events, opts(T0 + 10_000)).get('a1').status, AGENT_STATUS.ACTIVE);
});

test('enforcePayer=false accepts events without payer information (legacy compatibility)', () => {
  resetSeq();
  const events = healthyAgent('a1', WALLET, T0).map((e) => ({ ...e, payerAccountId: undefined }));
  assert.equal(reduceLifecycle(events, opts(T0 + 10_000, { enforcePayer: false })).get('a1').status, AGENT_STATUS.ACTIVE);
  assert.equal(reduceLifecycle(events, opts(T0 + 10_000, { enforcePayer: true })).get('a1').status, AGENT_STATUS.PENDING_CLAIM);
});

test('summarizeStates counts every status', () => {
  resetSeq();
  const events = [
    ...healthyAgent('a1', WALLET, T0),
    ...healthyAgent('a2', '0.0.2002', T0),
    evt('AGENT_REVOKED', ADMIN, revokedPayload('a2', '0.0.2002'), { atMs: T0 + 9000, payer: ADMIN }),
    evt('AGENT_REGISTER', 'a3', registerPayload('a3', '0.0.2003', T0), { atMs: T0, payer: '0.0.2003' })
  ];
  const counts = summarizeStates(reduceLifecycle(events, opts(T0 + 10_000)));
  assert.equal(counts.total, 3);
  assert.equal(counts.ACTIVE, 1);
  assert.equal(counts.REVOKED, 1);
  assert.equal(counts.PENDING_CLAIM, 1);
});

test('validateLifecyclePayload rejects bad wallet ids and ownerless claims', () => {
  assert.equal(validateLifecyclePayload('AGENT_CLAIMED', { agentId: 'a', walletId: 'abc', claimRef: 'c', status: 'claimed' }).ok, false);
  assert.equal(validateLifecyclePayload('AGENT_REVOKED', { agentId: 'a', walletId: '0.0.1', status: 'revoked' }).ok, false);
  assert.equal(validateLifecyclePayload('NOT_A_TYPE', { agentId: 'a', walletId: '0.0.1' }).ok, false);
});
