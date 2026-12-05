// Runs a worker loop as the EXTERNAL agent: it loads the separate account's credentials from .env.external (created by
// scripts/external-agent-setup.js) so its heartbeats and attestations are paid for by that account, not by the registry admin.
// Usage: node scripts/run-external-worker.js [--agent-id ext-liquidity-02] [--mode liquidity]
const fs = require('fs');
const path = require('path');

const file = path.resolve(process.cwd(), '.env.external');
if (!fs.existsSync(file)) {
  console.error('.env.external not found. Run: node scripts/external-agent-setup.js');
  process.exit(1);
}
for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
  const i = line.indexOf('=');
  if (i > 0 && !line.startsWith('#')) process.env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
// The external agent must not use the admin's escrow or settlement settings.
delete process.env.HEDERA_EVM_PRIVATE_KEY;

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const { startWorkerLoop } = require('../agents/shared/scripts/worker-loop');
const agentId = arg('--agent-id', 'ext-liquidity-02');
const mode = arg('--mode', 'liquidity');
console.log(`[external] running ${agentId} (${mode}) as account ${process.env.HEDERA_OPERATOR_ID}`);
startWorkerLoop({ agentId, mode }, { stateFile: path.join(process.cwd(), '.state', `${agentId}-state.json`) }).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
