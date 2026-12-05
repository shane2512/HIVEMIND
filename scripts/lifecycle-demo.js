require('dotenv').config();
// Live lifecycle demonstration against the real registry topic. Every lifecycle event it publishes is a real HCS message, and after
// each step it reads the registry back from the Mirror Node, derives the effective agent states with the production reducer, and asks
// the production planner whether it can still build a pipeline from the ACTIVE agents.
// The planning probe uses a synthetic TASK_BUNDLE that is never published; only lifecycle events are.
//
// Stop the running agents first (their heartbeats would revive the agent this demo deactivates).
// Usage: node scripts/lifecycle-demo.js [--agent sentiment-01] [--stale-agent liquidity-01]
// Output: artifacts/runs/lifecycle-demo-<timestamp>/lifecycle-demo.json
const fs = require('fs');
const path = require('path');

process.env.PLUMBER_PLANNER_MODE = 'deterministic';
const { readTopicMessagesRange } = require('../agents/shared/scripts/hcs-read');
const { publishToHCS } = require('../agents/shared/scripts/hcs-publish');
const { loadModule } = require('../agents/shared/core-loader');
const { getLifecycleOptions } = require('../agents/shared/lifecycle-config');
const { assemblePipeline } = require('../agents/shared/scripts/plumber-assemble');
const { buildMessage } = require('./agent-lifecycle');
const { manifestPayloads } = require('./publish-manifests');

const WORKERS = ['wallet-analyst-01', 'sentiment-01', 'liquidity-01', 'risk-scorer-01', 'report-publisher-01'];
const PROBE = {
  messageType: 'TASK_BUNDLE',
  payload: { taskId: 'planning-probe', triggerData: { tokenId: '0.0.1', creatorWallet: '0.0.2' }, requiredOutputType: 'HCSPublication', maxBudget: '0.020' }
};

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const topic = process.env.HCS_REGISTRY_TOPIC;
  const walletId = process.env.HEDERA_OPERATOR_ID;
  if (!topic || !walletId) throw new Error('HCS_REGISTRY_TOPIC and HEDERA_OPERATOR_ID are required');
  const victim = arg('--agent', 'sentiment-01');
  const staleAgent = arg('--stale-agent', 'liquidity-01');
  const lifecycle = await loadModule('lifecycle');
  const options = getLifecycleOptions();
  const manifests = new Map(manifestPayloads().map((m) => [m.payload.agentId, m.payload]));

  const out = { startedAt: new Date().toISOString(), topic, admin: walletId, events: [], snapshots: [] };
  const dir = path.join('artifacts', 'runs', `lifecycle-demo-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  const save = () => fs.writeFileSync(path.join(dir, 'lifecycle-demo.json'), `${JSON.stringify(out, null, 2)}\n`);

  async function publish(label, message) {
    const receipt = await publishToHCS(topic, message);
    const seq = Number(receipt.topicSequenceNumber);
    out.events.push({ label, messageType: message.messageType, agentId: message.payload.agentId, topicSequenceNumber: seq });
    save();
    return seq;
  }

  async function waitFor(seq) {
    for (let i = 0; i < 30; i += 1) {
      const found = await readTopicMessagesRange(topic, { afterSequence: seq - 1, maxMessages: 5 });
      if (found.some((m) => Number(m.sequenceNumber) >= seq)) return;
      await sleep(3000);
    }
    throw new Error(`Mirror Node did not index registry sequence ${seq} within 90s`);
  }

  async function snapshot(label) {
    const events = await readTopicMessagesRange(topic, { maxMessages: 20000 });
    const states = lifecycle.reduceLifecycle(events, { ...options, now: Date.now() });
    const eligible = lifecycle.selectEligibleManifests(states);
    const plan = await assemblePipeline(eligible, PROBE);
    const snap = {
      label,
      at: new Date().toISOString(),
      registryEvents: events.length,
      workers: WORKERS.map((id) => {
        const s = states.get(id);
        return { agentId: id, status: s ? s.status : 'UNREGISTERED', eligible: s ? s.eligible : false, heartbeatAgeSec: s ? s.heartbeatAgeSec : null, reasons: s ? s.reasons : [] };
      }),
      plan: plan.ok
        ? { ok: true, agents: plan.message.payload.stages.map((s) => s.agentId) }
        : { ok: false, result: plan.message.messageType, reason: plan.message.payload.reason }
    };
    out.snapshots.push(snap);
    save();
    console.log(`[${label}] ${snap.workers.map((w) => `${w.agentId}=${w.status}`).join(' ')} | plan ${snap.plan.ok ? 'OK' : `FAILED (${snap.plan.reason})`}`);
    return snap;
  }

  const heartbeat = (agentId, ttlSec) => buildMessage({ action: 'heartbeat', 'agent-id': agentId, 'wallet-id': walletId, 'ttl-sec': String(ttlSec) });

  // 1. Healthy baseline: fresh heartbeats for all workers.
  let last = 0;
  for (const id of WORKERS) last = await publish(`heartbeat ${id}`, heartbeat(id, 600));
  await waitFor(last);
  await snapshot('1 healthy');

  // 2. Revocation: an admin revokes one agent. The planner must stop using it.
  last = await publish(`revoke ${victim}`, buildMessage({ action: 'revoked', 'agent-id': victim, 'wallet-id': walletId, reason: 'lifecycle-demo-revocation', 'sender-id': walletId }));
  await waitFor(last);
  await snapshot(`2 ${victim} revoked`);

  // 3. A heartbeat after revocation must not revive it (history is immutable; revocation is the latest effective state).
  last = await publish(`heartbeat after revocation ${victim}`, heartbeat(victim, 600));
  await waitFor(last);
  await snapshot(`3 heartbeat after revocation is ignored`);

  // 4. Reactivation: register again, admin claim, heartbeat, manifest.
  const m = manifests.get(victim);
  const common = {
    'agent-id': victim, 'wallet-id': walletId, 'token-id': m.tokenId, 'input-type': m.inputType, 'output-type': m.outputType,
    'agent-type': m.agentType, 'price-per-task': m.pricePerTask, description: m.description, 'ttl-sec': '600', 'owner-id': `owner-${walletId}`, 'sender-id': walletId
  };
  await publish(`re-register ${victim}`, buildMessage({ action: 'register', ...common }));
  await publish(`claim ${victim}`, buildMessage({ action: 'claimed', ...common }));
  await publish(`heartbeat ${victim}`, heartbeat(victim, 600));
  last = await publish(`manifest ${victim}`, { ucpVersion: '1.0', messageType: 'AGENT_MANIFEST', senderId: victim, timestamp: new Date().toISOString(), payload: { ...m } });
  await waitFor(last);
  await snapshot(`4 ${victim} reactivated`);

  // 5. Staleness: a 20 second lease that is allowed to run out. Leases are measured from the heartbeat's CONSENSUS time, which on
  // testnet can trail the local clock by tens of seconds, so wait for consensus time + ttl, not for local time + ttl.
  const leaseSec = 20;
  last = await publish(`short lease ${staleAgent}`, heartbeat(staleAgent, leaseSec));
  await waitFor(last);
  const landed = (await readTopicMessagesRange(topic, { afterSequence: last - 1, maxMessages: 5 })).find((m) => Number(m.sequenceNumber) === last);
  const consensusMs = lifecycle.consensusToMs(landed.consensusTimestamp);
  const leaseEndsMs = consensusMs + leaseSec * 1000;
  out.staleness = { heartbeatSequence: last, consensusTimestamp: landed.consensusTimestamp, leaseSec, leaseEndsAt: new Date(leaseEndsMs).toISOString(), localClockAtRead: new Date().toISOString() };
  save();
  if (Date.now() < leaseEndsMs) {
    await snapshot(`5a ${staleAgent} lease still valid (ends ${new Date(leaseEndsMs).toISOString()})`);
    const waitMs = leaseEndsMs - Date.now() + 3000;
    console.log(`waiting ${Math.ceil(waitMs / 1000)}s for the lease to expire (measured from consensus time)...`);
    await sleep(waitMs);
  } else {
    console.log('lease had already expired by the time the heartbeat reached the Mirror Node (consensus lag exceeds the lease)');
  }
  await snapshot(`5b ${staleAgent} lease expired`);

  // 6. Recovery: a normal heartbeat.
  last = await publish(`heartbeat ${staleAgent}`, heartbeat(staleAgent, 600));
  await waitFor(last);
  await snapshot(`6 ${staleAgent} recovered`);

  out.finishedAt = new Date().toISOString();
  out.artifact = path.join(dir, 'lifecycle-demo.json');
  save();
  console.log(`Artifact: ${out.artifact}`);
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
