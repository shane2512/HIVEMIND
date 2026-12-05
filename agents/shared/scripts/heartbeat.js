require('dotenv').config();
const { publishPreferKit } = require('./hcs-publish-kit');
const { getHeartbeatSettings } = require('../lifecycle-config');

function buildHeartbeatMessage({ agentId, walletId, ttlSec, status = 'active', now = new Date() }) {
  return {
    ucpVersion: '1.0',
    messageType: 'AGENT_HEARTBEAT',
    senderId: agentId,
    timestamp: now.toISOString(),
    payload: {
      agentId,
      walletId,
      status,
      lease: {
        ttlSec,
        activeUntil: new Date(now.getTime() + ttlSec * 1000).toISOString()
      },
      runtime: {
        version: process.env.npm_package_version || '0.1.0',
        network: `hedera-${String(process.env.HEDERA_NETWORK || 'testnet').toLowerCase()}`
      }
    }
  };
}

// Starts a periodic AGENT_HEARTBEAT publisher. Failures are logged and retried on the next tick; they never crash the agent.
// Returns { stop() }. The timer is unref'd so it cannot keep a finished process alive.
function startHeartbeat({ agentId, walletId = process.env.HEDERA_OPERATOR_ID, publish = publishPreferKit, settings = getHeartbeatSettings() }) {
  if (!settings.enabled) {
    console.log(`[${agentId}] heartbeat disabled (HEARTBEAT_ENABLED=false)`);
    return { stop() {} };
  }
  const topic = process.env.HCS_REGISTRY_TOPIC;
  if (!topic || !walletId) {
    console.warn(`[${agentId}] heartbeat not started: HCS_REGISTRY_TOPIC or wallet id missing`);
    return { stop() {} };
  }

  let stopped = false;
  let inFlight = false;

  const beat = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      await publish(topic, buildHeartbeatMessage({ agentId, walletId, ttlSec: settings.ttlSec }));
    } catch (err) {
      console.error(`[${agentId}] heartbeat failed: ${err.message}`);
    } finally {
      inFlight = false;
    }
  };

  beat();
  const timer = setInterval(beat, settings.intervalSec * 1000);
  if (timer.unref) timer.unref();
  console.log(`[${agentId}] heartbeat every ${settings.intervalSec}s (ttl ${settings.ttlSec}s)`);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    }
  };
}

module.exports = { startHeartbeat, buildHeartbeatMessage };
