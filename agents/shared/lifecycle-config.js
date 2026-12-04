// Lifecycle configuration read from environment variables. No defaults contain secrets or IDs.
//
//   HIVEMIND_LIFECYCLE_MODE            enforce (default) | legacy   legacy = pre-ETHGlobal behaviour: any AGENT_MANIFEST is schedulable
//   HIVEMIND_REGISTRY_ADMIN_ACCOUNTS   comma separated Hedera account IDs allowed to claim/revoke. Defaults to HEDERA_OPERATOR_ID.
//   LIFECYCLE_HEARTBEAT_MAX_AGE_SEC    maximum lease the planner honours (default 600)
//   LIFECYCLE_ENFORCE_PAYER            true (default) | false. false accepts events whose HCS payer is unknown (tests only).
function parseBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return String(value).toLowerCase() === 'true';
}

function getLifecycleMode(env = process.env) {
  return String(env.HIVEMIND_LIFECYCLE_MODE || 'enforce').toLowerCase() === 'legacy' ? 'legacy' : 'enforce';
}

function getLifecycleOptions(env = process.env) {
  const admins = String(env.HIVEMIND_REGISTRY_ADMIN_ACCOUNTS || env.HEDERA_OPERATOR_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    adminAccounts: admins,
    heartbeatMaxAgeSec: Number(env.LIFECYCLE_HEARTBEAT_MAX_AGE_SEC || 600),
    enforcePayer: parseBool(env.LIFECYCLE_ENFORCE_PAYER, true)
  };
}

function getHeartbeatSettings(env = process.env) {
  const intervalSec = Number(env.HEARTBEAT_INTERVAL_SEC || 120);
  return {
    enabled: parseBool(env.HEARTBEAT_ENABLED, true),
    intervalSec,
    ttlSec: Number(env.HEARTBEAT_TTL_SEC || intervalSec * 3)
  };
}

module.exports = { getLifecycleMode, getLifecycleOptions, getHeartbeatSettings };
