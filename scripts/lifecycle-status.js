require('dotenv').config();
// Prints the effective lifecycle state of every agent, derived from the HCS registry history.
// Usage: node scripts/lifecycle-status.js [--json] [--agent-id ID]
const { readTopicMessagesRange } = require('../agents/shared/scripts/hcs-read');
const { loadModule } = require('../agents/shared/core-loader');
const { getLifecycleOptions } = require('../agents/shared/lifecycle-config');

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const idIdx = args.indexOf('--agent-id');
  const only = idIdx >= 0 ? args[idIdx + 1] : null;

  const topic = process.env.HCS_REGISTRY_TOPIC;
  if (!topic) throw new Error('HCS_REGISTRY_TOPIC is not set');

  const lifecycle = await loadModule('lifecycle');
  const events = await readTopicMessagesRange(topic, { maxMessages: 20000 });
  const states = lifecycle.reduceLifecycle(events, { ...getLifecycleOptions(), now: Date.now() });

  const rows = [...states.values()]
    .filter((s) => !only || s.agentId === only)
    .map((s) => ({
      agentId: s.agentId,
      status: s.status,
      eligible: s.eligible,
      walletId: s.walletId,
      heartbeatAgeSec: s.heartbeatAgeSec,
      lastHeartbeatSequence: s.lastHeartbeatSequence,
      reasons: s.reasons,
      rejectedEvents: s.rejected.length
    }));

  const out = { topic, registryEvents: events.length, counts: lifecycle.summarizeStates(states), agents: rows };
  if (asJson) {
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  console.log(`registry ${topic}: ${events.length} events, ${JSON.stringify(out.counts)}`);
  for (const r of rows) {
    console.log(`${r.agentId.padEnd(24)} ${r.status.padEnd(18)} hb-age=${r.heartbeatAgeSec === null ? 'n/a' : `${r.heartbeatAgeSec}s`} rejected=${r.rejectedEvents} ${r.reasons.join('; ')}`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
