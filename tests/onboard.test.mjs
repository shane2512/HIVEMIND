// Onboarding CLI tests. `globalThis.fetch` is replaced by a TEST-ONLY fake Mirror Node; nothing touches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ADMIN = '0.0.1001';
const AGENT_WALLET = '0.0.5005';

process.env.HCS_REGISTRY_TOPIC = '0.0.77';
process.env.MIRROR_NODE_URL = 'https://mirror.test';
process.env.HIVEMIND_REGISTRY_ADMIN_ACCOUNTS = ADMIN;
process.env.HEDERA_OPERATOR_ID = AGENT_WALLET;

const cli = require('../packages/hivemind-agent-onboard/bin/hivemind-agent-onboard.js');
const { reduceLifecycle } = await import('../agents/shared/core/lifecycle.mjs');

const args = {
  'agent-id': 'ext-liquidity-02',
  'wallet-id': AGENT_WALLET,
  'token-id': '0.0.6000',
  'input-type': 'TokenId',
  'output-type': 'LiquidityReport',
  'price-per-task': '0.002',
  'owner-id': 'owner-9c3d',
  'ttl-sec': '600'
};

const b64 = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
let seq = 0;
function raw(message, payer, atMs) {
  seq += 1;
  const sec = Math.floor(atMs / 1000);
  return {
    sequence_number: seq,
    consensus_timestamp: `${sec}.${String((atMs % 1000) * 1_000_000).padStart(9, '0')}`,
    payer_account_id: payer,
    message: b64(message)
  };
}

function installFetch(pages) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    const pageIndex = Number(u.searchParams.get('page') || 0);
    const page = typeof pages === 'function' ? pages(calls.length, pageIndex) : pages[pageIndex];
    if (!page) return { ok: false, status: 404, json: async () => ({}) };
    const next = page.next ? `${u.pathname}?limit=100&order=asc&page=${pageIndex + 1}` : null;
    return { ok: true, status: 200, json: async () => ({ messages: page.messages, links: { next } }) };
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

test('sync check: the onboarding package carries an identical copy of the lifecycle reducer', () => {
  const core = fs.readFileSync(path.join(here, '..', 'agents', 'shared', 'core', 'lifecycle.mjs'), 'utf8');
  const copy = fs.readFileSync(path.join(here, '..', 'packages', 'hivemind-agent-onboard', 'lib', 'lifecycle.mjs'), 'utf8');
  assert.equal(copy, core, 'run: node scripts/sync-onboard-core.js');
});

test('CLI messages follow the lifecycle and are accepted by the reducer (admin claims, agent pays for its own messages)', () => {
  const t0 = Date.now() - 60_000;
  const reg = cli.registerMessage(args);
  const claim = cli.claimMessage({ ...args, 'sender-id': ADMIN });
  const hb = cli.heartbeatMessage(args);
  const manifest = cli.manifestMessage(args);
  const mk = (n, message, payer, at) => ({ sequenceNumber: n, consensusTimestamp: `${Math.floor(at / 1000)}.000000000`, payerAccountId: payer, message });
  const events = [
    mk(1, reg, AGENT_WALLET, t0),
    mk(2, claim, ADMIN, t0 + 1000),
    mk(3, hb, AGENT_WALLET, t0 + 2000),
    mk(4, manifest, AGENT_WALLET, t0 + 3000)
  ];
  const state = reduceLifecycle(events, { adminAccounts: [ADMIN], now: Date.now() }).get(args['agent-id']);
  assert.equal(state.status, 'ACTIVE');
  assert.equal(state.rejected.length, 0);
});

test('a self-published claim from a non-admin account leaves the agent PENDING_CLAIM', () => {
  const t0 = Date.now() - 60_000;
  const mk = (n, message, payer, at) => ({ sequenceNumber: n, consensusTimestamp: `${Math.floor(at / 1000)}.000000000`, payerAccountId: payer, message });
  const events = [
    mk(1, cli.registerMessage(args), AGENT_WALLET, t0),
    mk(2, cli.claimMessage(args), AGENT_WALLET, t0 + 1000)
  ];
  const state = reduceLifecycle(events, { adminAccounts: [ADMIN], now: Date.now() }).get(args['agent-id']);
  assert.equal(state.status, 'PENDING_CLAIM');
  assert.match(state.rejected[0].reason, /not a registry admin/);
});

test('malformed manifests and registrations are rejected before publishing', async () => {
  await assert.rejects(() => cli.assertValid(cli.manifestMessage({ ...args, 'wallet-id': 'not-an-account' })), /walletId/);
  await assert.rejects(() => cli.assertValid(cli.manifestMessage({ ...args, 'price-per-task': '-1' })), /pricePerTask/);
  await assert.rejects(() => cli.assertValid(cli.manifestMessage({ ...args, 'agent-type': 'BOSS' })), /agentType/);
  await assert.rejects(() => cli.assertValid(cli.registerMessage({ ...args, 'input-type': ' ' })), /inputType/);
  await assert.rejects(() => cli.assertValid(cli.heartbeatMessage({ ...args, 'ttl-sec': '0' })), /ttlSec/);
  assert.throws(() => cli.manifestMessage({ ...args, 'agent-id': undefined }), /Missing required flag --agent-id/);
  await cli.assertValid(cli.manifestMessage(args));
});

test('effectiveState follows Mirror pagination and returns ACTIVE for a healthy external agent', async () => {
  seq = 0;
  const t0 = Date.now() - 30_000;
  const page0 = [raw(cli.registerMessage(args), AGENT_WALLET, t0), raw(cli.claimMessage({ ...args, 'sender-id': ADMIN }), ADMIN, t0 + 1000)];
  const page1 = [raw(cli.heartbeatMessage(args), AGENT_WALLET, t0 + 2000), raw(cli.manifestMessage(args), AGENT_WALLET, t0 + 3000)];
  const fake = installFetch([{ messages: page0, next: true }, { messages: page1, next: false }]);
  try {
    const result = await cli.effectiveState('0.0.77', args['agent-id']);
    assert.equal(result.state.status, 'ACTIVE');
    assert.equal(result.payerChecked, true);
    assert.equal(result.eventCount, 4);
    assert.equal(fake.calls.length, 2);
  } finally {
    fake.restore();
  }
});

test('Mirror indexing delay: state is UNREGISTERED until the messages appear, then ACTIVE', async () => {
  seq = 0;
  const t0 = Date.now() - 30_000;
  const all = [
    raw(cli.registerMessage(args), AGENT_WALLET, t0),
    raw(cli.claimMessage({ ...args, 'sender-id': ADMIN }), ADMIN, t0 + 1000),
    raw(cli.heartbeatMessage(args), AGENT_WALLET, t0 + 2000),
    raw(cli.manifestMessage(args), AGENT_WALLET, t0 + 3000)
  ];
  let visible = false;
  const fake = installFetch(() => ({ messages: visible ? all : [], next: false }));
  try {
    const before = await cli.effectiveState('0.0.77', args['agent-id']);
    assert.equal(before.state, null);
    visible = true;
    const after = await cli.effectiveState('0.0.77', args['agent-id']);
    assert.equal(after.state.status, 'ACTIVE');
  } finally {
    fake.restore();
  }
});

test('a Mirror Node error surfaces instead of being read as "no agent"', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  try {
    await assert.rejects(() => cli.effectiveState('0.0.77', args['agent-id']), /503/);
  } finally {
    globalThis.fetch = original;
  }
});

test('a revoked external agent is reported REVOKED by the CLI view', async () => {
  seq = 0;
  const t0 = Date.now() - 30_000;
  const fake = installFetch([{
    messages: [
      raw(cli.registerMessage(args), AGENT_WALLET, t0),
      raw(cli.claimMessage({ ...args, 'sender-id': ADMIN }), ADMIN, t0 + 1000),
      raw(cli.heartbeatMessage(args), AGENT_WALLET, t0 + 2000),
      raw(cli.manifestMessage(args), AGENT_WALLET, t0 + 3000),
      raw(cli.revokeMessage({ ...args, reason: 'decommissioned' }), AGENT_WALLET, t0 + 4000)
    ],
    next: false
  }]);
  try {
    const result = await cli.effectiveState('0.0.77', args['agent-id']);
    assert.equal(result.state.status, 'REVOKED');
    assert.equal(result.state.eligible, false);
  } finally {
    fake.restore();
  }
});

void createRequire;
