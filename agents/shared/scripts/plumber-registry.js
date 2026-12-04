require('dotenv').config();
const { readTopicMessagesRange } = require('./hcs-read');
const { loadModule } = require('../core-loader');
const { getLifecycleMode, getLifecycleOptions } = require('../lifecycle-config');

// Incremental, lifecycle-aware view of the HCS registry topic.
//   mode "enforce": only agents whose latest effective lifecycle state is ACTIVE are schedulable.
//   mode "legacy":  pre-ETHGlobal behaviour, every AGENT_MANIFEST is schedulable (kept for regression comparison).
function createRegistryView({ topicId = process.env.HCS_REGISTRY_TOPIC, readRange = readTopicMessagesRange, mode = getLifecycleMode(), options = getLifecycleOptions() } = {}) {
  if (!topicId) {
    throw new Error('HCS_REGISTRY_TOPIC is not set in .env');
  }

  const events = [];
  let lastSequence = 0;

  async function sync({ maxMessages = Number(process.env.PLUMBER_REGISTRY_READ_LIMIT || 5000) } = {}) {
    const fresh = await readRange(topicId, { afterSequence: lastSequence, maxMessages });
    for (const event of fresh) {
      events.push(event);
      lastSequence = Math.max(lastSequence, Number(event.sequenceNumber || 0));
    }
    return fresh.length;
  }

  async function states(nowMs = Date.now()) {
    const lifecycle = await loadModule('lifecycle');
    return lifecycle.reduceLifecycle(events, { ...options, now: nowMs });
  }

  // Returns { manifests: Map, excluded: [{agentId, status, reasons}], states }
  async function eligible(nowMs = Date.now()) {
    const lifecycle = await loadModule('lifecycle');
    const stateMap = lifecycle.reduceLifecycle(events, { ...options, now: nowMs });

    if (mode === 'legacy') {
      const manifests = new Map();
      for (const event of [...events].sort((a, b) => Number(a.sequenceNumber) - Number(b.sequenceNumber))) {
        const m = event.message;
        if (m && m.messageType === 'AGENT_MANIFEST' && m.payload && m.payload.agentId) {
          manifests.set(m.payload.agentId, {
            agentId: m.payload.agentId,
            agentType: m.payload.agentType,
            inputType: m.payload.inputType,
            outputType: m.payload.outputType,
            pricePerTask: String(m.payload.pricePerTask || '0'),
            description: m.payload.description || '',
            walletId: m.payload.walletId || '',
            version: m.payload.version || 1,
            lastSeenSequence: Number(event.sequenceNumber || 0),
            lastSeenTimestamp: event.consensusTimestamp || null
          });
        }
      }
      return { manifests, excluded: [], states: stateMap, mode };
    }

    const manifests = lifecycle.selectEligibleManifests(stateMap);
    const excluded = [];
    for (const state of stateMap.values()) {
      if (!state.eligible) {
        excluded.push({ agentId: state.agentId, status: state.status, reasons: state.reasons });
      }
    }
    return { manifests, excluded, states: stateMap, mode };
  }

  return {
    sync,
    states,
    eligible,
    get lastSequence() { return lastSequence; },
    get eventCount() { return events.length; },
    mode
  };
}

module.exports = { createRegistryView };
