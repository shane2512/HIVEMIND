require('dotenv').config();
// Reproducible external-agent onboarding demo against the real registry, using the published CLI exactly as a third party would.
// Requires: npm run lifecycle:bootstrap done, and node scripts/external-agent-setup.js (creates the separate agent account).
//   agent wallet (B) = account in .env.external, pays for its own register/heartbeat/manifest
//   registry admin (A) = account in .env, pays for the claim
// Each step prints and records the CLI's real exit code. A rogue agent that tries to claim itself is shown staying PENDING_CLAIM.
// Usage: node scripts/external-agent-demo.js
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.resolve(__dirname, '..', 'packages', 'hivemind-agent-onboard', 'bin', 'hivemind-agent-onboard.js');
const AGENT = 'ext-liquidity-02';
const ROGUE = 'ext-rogue-01';

function parseEnvFile(file) {
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0 && !line.startsWith('#')) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return env;
}

function redact(text, secrets) {
  return secrets.reduce((acc, s) => (s ? acc.split(s).join('[REDACTED]') : acc), text || '');
}

async function main() {
  const extFile = path.resolve(process.cwd(), '.env.external');
  if (!fs.existsSync(extFile)) throw new Error('.env.external not found. Run: node scripts/external-agent-setup.js');
  const ext = parseEnvFile(extFile);
  const secrets = [ext.HEDERA_OPERATOR_KEY, process.env.HEDERA_OPERATOR_KEY, process.env.HEDERA_EVM_PRIVATE_KEY];
  const adminEnv = { ...process.env };
  const agentEnv = { ...process.env, ...ext };

  const out = { startedAt: new Date().toISOString(), admin: process.env.HEDERA_OPERATOR_ID, agentWallet: ext.HEDERA_OPERATOR_ID, registryTopic: process.env.HCS_REGISTRY_TOPIC, steps: [] };
  const dir = path.join('artifacts', 'runs', `external-agent-demo-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  const save = () => fs.writeFileSync(path.join(dir, 'external-agent-demo.json'), `${JSON.stringify(out, null, 2)}\n`);

  function cli(label, who, args) {
    const r = spawnSync(process.execPath, [CLI, ...args], { env: who === 'admin' ? adminEnv : agentEnv, encoding: 'utf8', timeout: 240000 });
    const step = { label, runAs: who === 'admin' ? out.admin : out.agentWallet, command: `hivemindregistration ${args.join(' ')}`, exitCode: r.status, stdout: redact(r.stdout, secrets).trim().slice(-1800), stderr: redact(r.stderr, secrets).trim().slice(-600) };
    out.steps.push(step);
    save();
    console.log(`[${label}] exit=${r.status}`);
    return r;
  }

  const common = ['--agent-id', AGENT, '--wallet-id', ext.HEDERA_OPERATOR_ID, '--token-id', process.env.PIPE_TOKEN_ID, '--input-type', 'TokenId', '--output-type', 'LiquidityReport', '--price-per-task', '0.001', '--owner-id', 'owner-external-demo', '--description', 'External liquidity analyst (demo)'];
  const sleepSync = (s) => spawnSync(process.execPath, ['-e', `setTimeout(()=>{},${s * 1000})`]);

  cli('doctor (agent wallet)', 'agent', ['doctor']);
  cli('status before registration', 'agent', ['status', '--agent-id', AGENT]);
  cli('register (agent wallet)', 'agent', ['register', ...common]);
  sleepSync(15);
  cli('status after register: waiting for claim', 'agent', ['status', '--agent-id', AGENT]);
  cli('claim (registry admin)', 'admin', ['claim', '--agent-id', AGENT, '--wallet-id', ext.HEDERA_OPERATOR_ID, '--owner-id', 'owner-external-demo']);
  sleepSync(10);
  cli('heartbeat (agent wallet)', 'agent', ['heartbeat', '--agent-id', AGENT, '--wallet-id', ext.HEDERA_OPERATOR_ID, '--ttl-sec', '600']);
  cli('manifest (agent wallet)', 'agent', ['manifest', ...common]);
  sleepSync(20);
  const final = cli('status: expected ACTIVE', 'agent', ['status', '--agent-id', AGENT]);

  // Negative case: an agent that claims itself must not become schedulable.
  const rogue = ['--agent-id', ROGUE, '--wallet-id', ext.HEDERA_OPERATOR_ID, '--token-id', process.env.PIPE_TOKEN_ID, '--input-type', 'TokenId', '--output-type', 'LiquidityReport', '--price-per-task', '0.0001', '--owner-id', 'owner-rogue'];
  cli('rogue: register', 'agent', ['register', ...rogue]);
  cli('rogue: self-claim (non-admin payer)', 'agent', ['claim', ...rogue.slice(0, 4), '--owner-id', 'owner-rogue']);
  sleepSync(20);
  cli('rogue: status, expected PENDING_CLAIM (exit 2)', 'agent', ['status', '--agent-id', ROGUE]);

  out.result = { externalAgentActive: final.status === 0 };
  out.finishedAt = new Date().toISOString();
  save();
  console.log(`Artifact: ${path.join(dir, 'external-agent-demo.json')}`);
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
