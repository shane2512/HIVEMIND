require('dotenv').config();
// Brings the seven built-in agents into the lifecycle: AGENT_REGISTER, AGENT_CLAIMED (by a registry admin), AGENT_MANIFEST.
// Idempotent: it reads the registry first and publishes only what is missing, so re-running never duplicates events.
// Heartbeats are published by the running agents themselves (agents/shared/scripts/heartbeat.js).
//
// Usage: node scripts/lifecycle-bootstrap.js [--dry-run]
const { readTopicMessagesRange } = require('../agents/shared/scripts/hcs-read');
const { publishToHCS } = require('../agents/shared/scripts/hcs-publish');
const { loadModule } = require('../agents/shared/core-loader');
const { getLifecycleOptions } = require('../agents/shared/lifecycle-config');
const { buildMessage } = require('./agent-lifecycle');
const { manifestPayloads } = require('./publish-manifests');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const topic = process.env.HCS_REGISTRY_TOPIC;
  if (!topic) throw new Error('HCS_REGISTRY_TOPIC is not set');
  const operator = process.env.HEDERA_OPERATOR_ID;
  if (!operator) throw new Error('HEDERA_OPERATOR_ID is not set');

  const options = getLifecycleOptions();
  if (!options.adminAccounts.includes(operator)) {
    throw new Error(`Operator ${operator} is not in HIVEMIND_REGISTRY_ADMIN_ACCOUNTS; claims would be rejected by the reducer`);
  }

  const lifecycle = await loadModule('lifecycle');
  const events = await readTopicMessagesRange(topic, { maxMessages: 20000 });
  const states = lifecycle.reduceLifecycle(events, { ...options, now: Date.now() });

  const published = [];
  for (const item of manifestPayloads()) {
    const p = item.payload;
    const state = states.get(p.agentId);
    const common = {
      'agent-id': p.agentId,
      'wallet-id': p.walletId,
      'token-id': p.tokenId,
      'input-type': p.inputType,
      'output-type': p.outputType,
      'agent-type': p.agentType,
      'price-per-task': p.pricePerTask,
      description: p.description,
      'ttl-sec': '600',
      'owner-id': `owner-${operator}`
    };

    const plan = [];
    const needsRegister = !state || !state.registrationSequence || state.status === lifecycle.AGENT_STATUS.REVOKED;
    if (needsRegister) plan.push('register');
    if (needsRegister || !state.claimed) plan.push('claimed');
    if (needsRegister || !state.manifest) plan.push('manifest');

    for (const step of plan) {
      let message;
      if (step === 'manifest') {
        message = {
          ucpVersion: '1.0',
          messageType: 'AGENT_MANIFEST',
          senderId: p.agentId,
          timestamp: new Date().toISOString(),
          payload: { ...p }
        };
      } else {
        message = buildMessage({ action: step, ...common, 'sender-id': operator });
      }
      if (dryRun) {
        console.log(`[dry-run] would publish ${message.messageType} for ${p.agentId}`);
      } else {
        await publishToHCS(topic, message);
      }
      published.push(`${message.messageType}:${p.agentId}`);
    }
  }

  console.log(JSON.stringify({ dryRun, published, skippedAgents: manifestPayloads().length - new Set(published.map((x) => x.split(':')[1])).size }, null, 2));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
