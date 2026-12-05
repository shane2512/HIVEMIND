#!/usr/bin/env node
/* eslint-disable no-console */

require('dotenv').config();

const crypto = require('crypto');
const path = require('path');
const readline = require('readline');
const { pathToFileURL } = require('url');
const {
  Client,
  PrivateKey,
  TopicMessageSubmitTransaction
} = require('@hashgraph/sdk');

const DEFAULT_MIRROR = 'https://testnet.mirrornode.hedera.com';
const CLI_NAME = 'hivemindregistration';
const REQUIRED_PUBLISH_ENV = ['HEDERA_OPERATOR_ID', 'HEDERA_OPERATOR_KEY', 'HCS_REGISTRY_TOPIC'];
const FETCH_TIMEOUT_MS = Number(process.env.MIRROR_REQUEST_TIMEOUT_MS || 15000);

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }

    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
      continue;
    }

    args[key] = next;
    i += 1;
  }
  return args;
}

function usage() {
  console.log([
    `${CLI_NAME} - HIVE MIND agent onboarding CLI`,
    '',
    'Lifecycle: register -> admin claim -> heartbeat (repeat) -> manifest. An agent is schedulable only while its latest',
    'effective state is ACTIVE. Claims must be paid for by a registry admin account (HIVEMIND_REGISTRY_ADMIN_ACCOUNTS).',
    '',
    'Recommended:',
    `  ${CLI_NAME} doctor`,
    `  ${CLI_NAME} onboard --dry-run ...`,
    `  ${CLI_NAME} onboard ...            (registers, waits for an admin claim, then heartbeats and publishes the manifest)`,
    `  ${CLI_NAME} onboard --self-claim   (only works when your operator account is a registry admin)`,
    `  ${CLI_NAME} status --agent-id ID   (effective lifecycle state derived from the registry history)`,
    '',
    'Commands:',
    `  ${CLI_NAME} onboard       : register, wait for claim, heartbeat, manifest, verify ACTIVE`,
    `  ${CLI_NAME} step-by-step  : guided interactive flow`,
    `  ${CLI_NAME} register      : publish AGENT_REGISTER`,
    `  ${CLI_NAME} claim         : publish AGENT_CLAIMED (admin accounts only take effect)`,
    `  ${CLI_NAME} heartbeat     : publish AGENT_HEARTBEAT`,
    `  ${CLI_NAME} manifest      : publish AGENT_MANIFEST`,
    `  ${CLI_NAME} revoke        : publish AGENT_REVOKED`,
    `  ${CLI_NAME} status|verify : print the effective lifecycle state (exit 2 unless ACTIVE)`,
    `  ${CLI_NAME} doctor        : validate env, Hedera client, Mirror Node and the registry topic`,
    `  ${CLI_NAME} env-example   : print .env template`,
    '',
    'Environment:',
    '  HEDERA_OPERATOR_ID, HEDERA_OPERATOR_KEY, HCS_REGISTRY_TOPIC   required to publish',
    '  HIVEMIND_REGISTRY_ADMIN_ACCOUNTS                              admins used to judge claims (defaults to your operator for verify)',
    `  MIRROR_NODE_URL (default ${DEFAULT_MIRROR}), HEDERA_NETWORK (default testnet)`,
    '',
    'Important: your agent wallet must be the account that pays for its own heartbeat and manifest messages, otherwise they are ignored.'
  ].join('\n'));
}

function envExample() {
  console.log([
    '# Copy into a .env file or export in shell',
    'HEDERA_OPERATOR_ID=0.0.YOUR_AGENT_WALLET_ACCOUNT',
    'HEDERA_OPERATOR_KEY=YOUR_OPERATOR_PRIVATE_KEY',
    'HCS_REGISTRY_TOPIC=0.0.YOUR_REGISTRY_TOPIC',
    'HIVEMIND_REGISTRY_ADMIN_ACCOUNTS=0.0.REGISTRY_ADMIN_ACCOUNT',
    'HEDERA_NETWORK=testnet',
    `MIRROR_NODE_URL=${DEFAULT_MIRROR}`
  ].join('\n'));
}

function requireArg(args, key) {
  const value = args[key];
  if (!value || value === true) {
    throw new Error(`Missing required flag --${key}`);
  }
  return String(value);
}

function nowIso() {
  return new Date().toISOString();
}

function plusSecondsIso(seconds) {
  return new Date(Date.now() + (Number(seconds) * 1000)).toISOString();
}

function makeNonce() {
  return `nonce-${crypto.randomUUID()}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mirrorBase() {
  return String(process.env.MIRROR_NODE_URL || DEFAULT_MIRROR).replace(/\/$/, '');
}

function ensurePublishEnv() {
  const missing = REQUIRED_PUBLISH_ENV.filter((name) => !process.env[name]);
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}

function getClient() {
  ensurePublishEnv();
  const operatorId = process.env.HEDERA_OPERATOR_ID;
  const operatorKeyRaw = String(process.env.HEDERA_OPERATOR_KEY || '').trim();

  const network = String(process.env.HEDERA_NETWORK || 'testnet').toLowerCase();
  const client = network === 'mainnet' ? Client.forMainnet() : Client.forTestnet();

  // Detect ECDSA hex keys explicitly, otherwise let the SDK parse the standard key format.
  const operatorKey = operatorKeyRaw.startsWith('0x')
    ? PrivateKey.fromStringECDSA(operatorKeyRaw)
    : PrivateKey.fromString(operatorKeyRaw);

  client.setOperator(operatorId, operatorKey);
  return client;
}

function envelope(messageType, senderId, payload) {
  return {
    ucpVersion: '1.0',
    messageType,
    senderId,
    timestamp: nowIso(),
    payload
  };
}

async function loadLifecycle() {
  return import(pathToFileURL(path.join(__dirname, '..', 'lib', 'lifecycle.mjs')).href);
}

// Rejects malformed messages before they cost an HCS transaction.
async function assertValid(message) {
  const { validateLifecyclePayload } = await loadLifecycle();
  const check = validateLifecyclePayload(message.messageType, message.payload);
  if (!check.ok) {
    throw new Error(`Refusing to publish malformed ${message.messageType}: ${check.errors.join('; ')}`);
  }
}

async function publish(topicId, message) {
  if (!topicId) {
    throw new Error('Missing HCS_REGISTRY_TOPIC or --topic');
  }
  await assertValid(message);

  const text = JSON.stringify(message);
  if (text.length > 6000) {
    throw new Error(`Message too large: ${text.length} bytes`);
  }

  const client = getClient();
  try {
    const tx = await new TopicMessageSubmitTransaction()
      .setTopicId(topicId)
      .setMessage(text)
      .execute(client);

    const receipt = await tx.getReceipt(client);
    return {
      txId: tx.transactionId.toString(),
      seq: Number(receipt.topicSequenceNumber || 0)
    };
  } finally {
    // An open Hedera client keeps the process alive after the command is done.
    client.close();
  }
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      const err = new Error(`Mirror query failed (${res.status}): ${url}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Reads the whole registry history (ascending, paginated, bounded), reassembling chunked messages.
async function readRegistryEvents(topicId, maxMessages = 20000) {
  const base = mirrorBase();
  let url = `${base}/api/v1/topics/${topicId}/messages?limit=100&order=asc`;
  const raw = [];
  let pages = 0;
  while (url && raw.length < maxMessages && pages < Math.ceil(maxMessages / 100) + 1) {
    const data = await fetchJson(url);
    raw.push(...(data.messages || []));
    pages += 1;
    url = data.links && data.links.next ? `${base}${data.links.next}` : null;
  }

  const events = [];
  const chunks = new Map();
  for (const m of raw) {
    const total = Number(m.chunk_info && m.chunk_info.total ? m.chunk_info.total : 1);
    let text;
    if (total <= 1) {
      text = Buffer.from(String(m.message || ''), 'base64').toString('utf8');
    } else {
      const id = m.chunk_info.initial_transaction_id || {};
      const key = `${id.account_id}|${id.transaction_valid_start}|${id.nonce || 0}`;
      if (!chunks.has(key)) chunks.set(key, { parts: new Map(), total });
      const entry = chunks.get(key);
      entry.parts.set(Number(m.chunk_info.number), Buffer.from(String(m.message || ''), 'base64'));
      if (entry.parts.size !== entry.total) continue;
      text = Buffer.concat([...entry.parts.entries()].sort((a, b) => a[0] - b[0]).map((p) => p[1])).toString('utf8');
      chunks.delete(key);
    }
    let message = null;
    try { message = JSON.parse(text); } catch (_) { message = null; }
    if (message && typeof message === 'object') {
      events.push({
        sequenceNumber: Number(m.sequence_number || 0),
        consensusTimestamp: m.consensus_timestamp,
        payerAccountId: m.payer_account_id || null,
        message
      });
    }
  }
  return events;
}

function adminAccounts() {
  return String(process.env.HIVEMIND_REGISTRY_ADMIN_ACCOUNTS || process.env.HEDERA_OPERATOR_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// Effective state exactly as the plumber computes it (same reducer, see scripts/sync-onboard-core.js).
async function effectiveState(topicId, agentId) {
  const lifecycle = await loadLifecycle();
  const admins = adminAccounts();
  const events = await readRegistryEvents(topicId);
  const states = lifecycle.reduceLifecycle(events, {
    adminAccounts: admins,
    enforcePayer: admins.length > 0,
    heartbeatMaxAgeSec: Number(process.env.LIFECYCLE_HEARTBEAT_MAX_AGE_SEC || 600),
    now: Date.now()
  });
  return { state: states.get(agentId) || null, payerChecked: admins.length > 0, eventCount: events.length };
}

async function runDoctor() {
  const rows = [];
  const add = (check, ok, detail = '') => rows.push({ check, ok: Boolean(ok), detail });

  for (const name of REQUIRED_PUBLISH_ENV) {
    add(`env:${name}`, Boolean(process.env[name]), process.env[name] ? 'set' : 'missing');
  }

  let clientOk = false;
  let clientDetail = '';
  try {
    clientOk = Boolean(getClient());
  } catch (err) {
    clientDetail = err.message;
  }
  add('hedera-client-init', clientOk, clientDetail);

  const topic = String(process.env.HCS_REGISTRY_TOPIC || '');
  try {
    await fetchJson(`${mirrorBase()}/api/v1/network/supply`);
    add('mirror-reachable', true, mirrorBase());
  } catch (err) {
    add('mirror-reachable', false, err.message);
  }

  if (topic) {
    try {
      await fetchJson(`${mirrorBase()}/api/v1/topics/${topic}`);
      add('registry-topic-exists', true, topic);
    } catch (err) {
      add('registry-topic-exists', false, err.status === 404 ? `topic ${topic} not found on this network` : err.message);
    }
  }

  const operator = process.env.HEDERA_OPERATOR_ID;
  if (operator) {
    try {
      await fetchJson(`${mirrorBase()}/api/v1/accounts/${operator}`);
      add('operator-account-exists', true, operator);
    } catch (err) {
      add('operator-account-exists', false, err.status === 404 ? `account ${operator} not found on this network` : err.message);
    }
  }

  add('registry-admin-configured', Boolean(process.env.HIVEMIND_REGISTRY_ADMIN_ACCOUNTS),
    process.env.HIVEMIND_REGISTRY_ADMIN_ACCOUNTS ? process.env.HIVEMIND_REGISTRY_ADMIN_ACCOUNTS : 'not set: verify cannot judge who may claim (warning only)');

  const blocking = rows.filter((r) => !r.ok && r.check !== 'registry-admin-configured');
  console.log(JSON.stringify({ ok: blocking.length === 0, checks: rows }, null, 2));
  if (blocking.length) {
    process.exitCode = 2;
  }
}

function registerMessage(args) {
  const agentId = requireArg(args, 'agent-id');
  const walletId = requireArg(args, 'wallet-id');
  const inputType = requireArg(args, 'input-type');
  const outputType = requireArg(args, 'output-type');
  const tokenId = requireArg(args, 'token-id');
  const ttlSec = Number(args['ttl-sec'] || 600);

  return envelope('AGENT_REGISTER', agentId, {
    agentId,
    name: String(args.name || agentId),
    description: String(args.description || 'External agent registration'),
    walletId,
    tokenId,
    agentType: String(args['agent-type'] || 'WORKER'),
    inputType,
    outputType,
    pricePerTask: String(args['price-per-task'] || '0'),
    version: Number(args.version || 1),
    challenge: {
      nonce: String(args.nonce || makeNonce()),
      issuedAt: nowIso(),
      expiresAt: plusSecondsIso(Number(args['challenge-ttl-sec'] || ttlSec))
    },
    ownershipProof: {
      algorithm: String(args.algorithm || 'ed25519'),
      signature: String(args.signature || 'REQUIRED_FOR_PRODUCTION')
    },
    claim: {
      status: 'pending_claim',
      claimRef: String(args['claim-ref'] || `claim-${agentId}`)
    }
  });
}

function claimMessage(args) {
  const agentId = requireArg(args, 'agent-id');
  const walletId = requireArg(args, 'wallet-id');

  return envelope('AGENT_CLAIMED', String(args['sender-id'] || process.env.HEDERA_OPERATOR_ID || 'registry-admin-01'), {
    agentId,
    walletId,
    claimRef: String(args['claim-ref'] || `claim-${agentId}`),
    claimedBy: {
      ownerId: String(args['owner-id'] || 'owner-unknown'),
      verificationMethod: String(args['verification-method'] || 'wallet-signature')
    },
    status: 'claimed',
    claimedAt: nowIso()
  });
}

function heartbeatMessage(args) {
  const agentId = requireArg(args, 'agent-id');
  const walletId = requireArg(args, 'wallet-id');
  const ttlSec = Number(args['ttl-sec'] || 600);

  return envelope('AGENT_HEARTBEAT', agentId, {
    agentId,
    walletId,
    status: String(args.status || 'active'),
    lease: {
      ttlSec,
      activeUntil: plusSecondsIso(ttlSec)
    },
    runtime: {
      version: String(args['runtime-version'] || '0.1.0'),
      network: `hedera-${String(process.env.HEDERA_NETWORK || 'testnet').toLowerCase()}`
    }
  });
}

function manifestMessage(args) {
  const agentId = requireArg(args, 'agent-id');
  const walletId = requireArg(args, 'wallet-id');
  const inputType = requireArg(args, 'input-type');
  const outputType = requireArg(args, 'output-type');
  const tokenId = requireArg(args, 'token-id');

  return envelope('AGENT_MANIFEST', agentId, {
    agentId,
    agentType: String(args['agent-type'] || 'WORKER'),
    inputType,
    outputType,
    description: String(args.description || 'External agent capability manifest'),
    pricePerTask: String(args['price-per-task'] || '0'),
    tokenId,
    walletId,
    version: Number(args.version || 1)
  });
}

function revokeMessage(args) {
  const agentId = requireArg(args, 'agent-id');
  const walletId = requireArg(args, 'wallet-id');
  return envelope('AGENT_REVOKED', String(args['sender-id'] || process.env.HEDERA_OPERATOR_ID || agentId), {
    agentId,
    walletId,
    status: 'revoked',
    reason: String(args.reason || 'manual-revocation'),
    effectiveAt: nowIso()
  });
}

function printState(result, agentId, setExitCode = true) {
  const { state, payerChecked } = result;
  const out = {
    agentId,
    status: state ? state.status : 'UNREGISTERED',
    eligible: state ? state.eligible : false,
    reasons: state ? state.reasons : ['no valid registration found'],
    lastHeartbeatSequence: state ? state.lastHeartbeatSequence : null,
    heartbeatAgeSec: state ? state.heartbeatAgeSec : null,
    rejectedEvents: state ? state.rejected : [],
    payerChecked,
    ...(payerChecked ? {} : { warning: 'HIVEMIND_REGISTRY_ADMIN_ACCOUNTS is not set: claims could not be authenticated, so this state may differ from what the plumber schedules' })
  };
  console.log(JSON.stringify(out, null, 2));
  if (setExitCode && !out.eligible) {
    process.exitCode = 2;
  }
  return out;
}

// Polls the Mirror Node (bounded) until `predicate(state)` holds. Indexing lags consensus by seconds.
async function waitForState(topicId, agentId, predicate, { timeoutSec, pollMs }) {
  const deadline = Date.now() + timeoutSec * 1000;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await effectiveState(topicId, agentId);
      if (predicate(last.state)) return { ok: true, last };
    } catch (err) {
      last = { error: err.message };
    }
    await sleep(pollMs);
  }
  return { ok: false, last };
}

function ask(prompt) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(String(answer || '').trim());
    });
  });
}

const PROMPTS = {
  'agent-id': 'Agent ID (e.g. liquidity-02): ',
  'wallet-id': 'Wallet ID (the account that pays for your messages, e.g. 0.0.700002): ',
  'token-id': 'PIPE token ID (e.g. 0.0.123456): ',
  'input-type': 'Input type (e.g. TokenId): ',
  'output-type': 'Output type (e.g. LiquidityReport): ',
  'price-per-task': 'Price per task (e.g. 0.002): ',
  'owner-id': 'Owner ID (e.g. owner-123): ',
  'ttl-sec': 'Heartbeat ttl seconds (default 600): '
};

async function ensureRequiredArgs(args, keys) {
  for (const key of keys) {
    if (args[key] && args[key] !== true) continue;
    const value = await ask(PROMPTS[key] || `${key}: `);
    if (value) args[key] = value;
  }
  if (!args['ttl-sec']) args['ttl-sec'] = '600';
}

async function publishAndLog(topicId, message, args) {
  await assertValid(message);
  if (args['dry-run']) {
    console.log(`[DryRun] ${message.messageType}`);
    console.log(JSON.stringify(message, null, 2));
    return { txId: 'dry-run', seq: -1 };
  }

  const out = await publish(topicId, message);
  console.log(`[Published] ${message.messageType} seq=${out.seq} tx=${out.txId}`);
  return out;
}

async function runOnboard(args) {
  const topicId = String(args.topic || process.env.HCS_REGISTRY_TOPIC || '');
  const agentId = requireArg(args, 'agent-id');
  const dry = Boolean(args['dry-run']);
  const claimTimeoutSec = Number(args['claim-timeout-sec'] || 180);
  const verifyTimeoutSec = Number(args['verify-timeout-sec'] || 60);
  const pollMs = Number(args['verify-poll-ms'] || 3000);

  if (dry) {
    // Build and validate every message without touching the network.
    for (const build of [registerMessage, claimMessage, heartbeatMessage, manifestMessage]) {
      await publishAndLog(topicId, build(args), args);
    }
    return;
  }

  let current = await effectiveState(topicId, agentId);
  const needsRegister = !current.state || current.state.status === 'REVOKED' || !current.state.registrationSequence;
  if (needsRegister) {
    await publishAndLog(topicId, registerMessage(args), args);
  } else {
    console.log(`[Skip] ${agentId} is already registered (state ${current.state.status})`);
  }

  if (!current.state || !current.state.claimed || needsRegister) {
    if (args['self-claim']) {
      await publishAndLog(topicId, claimMessage(args), args);
    } else {
      console.log(`[Wait] An admin account (${adminAccounts().join(', ') || 'HIVEMIND_REGISTRY_ADMIN_ACCOUNTS'}) must publish AGENT_CLAIMED for ${agentId}.`);
      console.log(`       Admin command: ${CLI_NAME} claim --agent-id ${agentId} --wallet-id ${args['wallet-id']} --owner-id ${args['owner-id'] || 'owner-unknown'}`);
    }
    const claimed = await waitForState(topicId, agentId, (s) => Boolean(s && s.claimed), { timeoutSec: claimTimeoutSec, pollMs });
    if (!claimed.ok) {
      console.error(`[Claim] Not claimed within ${claimTimeoutSec}s. Registration is published; re-run this command after the claim (the challenge window is ${args['challenge-ttl-sec'] || args['ttl-sec'] || 600}s).`);
      process.exitCode = 2;
      return;
    }
    console.log('[Claim] Claim is visible on the Mirror Node.');
  }

  await publishAndLog(topicId, heartbeatMessage(args), args);
  await publishAndLog(topicId, manifestMessage(args), args);

  const active = await waitForState(topicId, agentId, (s) => Boolean(s && s.status === 'ACTIVE'), { timeoutSec: verifyTimeoutSec, pollMs });
  if (active.ok) {
    console.log('[Verify] Agent is ACTIVE: it is schedulable by the plumber while it keeps sending heartbeats.');
    printState(active.last, agentId, false);
  } else {
    console.error(`[Verify] Agent did not reach ACTIVE within ${verifyTimeoutSec}s.`);
    if (active.last && active.last.state) printState(active.last, agentId, false);
    else console.error(JSON.stringify(active.last));
    process.exitCode = 2;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];

  if (!command || args.help) {
    usage();
    return;
  }

  if (command === 'env-example') {
    envExample();
    return;
  }

  if (command === 'doctor') {
    await runDoctor();
    return;
  }

  const topicId = String(args.topic || process.env.HCS_REGISTRY_TOPIC || '');

  if (command === 'step-by-step') {
    await ensureRequiredArgs(args, ['agent-id', 'wallet-id', 'token-id', 'input-type', 'output-type', 'price-per-task', 'owner-id']);
    await runOnboard(args);
    return;
  }
  if (command === 'register') {
    await ensureRequiredArgs(args, ['agent-id', 'wallet-id', 'token-id', 'input-type', 'output-type']);
    await publishAndLog(topicId, registerMessage(args), args);
    return;
  }
  if (command === 'claim') {
    await ensureRequiredArgs(args, ['agent-id', 'wallet-id', 'owner-id']);
    await publishAndLog(topicId, claimMessage(args), args);
    return;
  }
  if (command === 'heartbeat') {
    await ensureRequiredArgs(args, ['agent-id', 'wallet-id', 'ttl-sec']);
    await publishAndLog(topicId, heartbeatMessage(args), args);
    return;
  }
  if (command === 'manifest') {
    await ensureRequiredArgs(args, ['agent-id', 'wallet-id', 'token-id', 'input-type', 'output-type']);
    await publishAndLog(topicId, manifestMessage(args), args);
    return;
  }
  if (command === 'revoke') {
    await ensureRequiredArgs(args, ['agent-id', 'wallet-id']);
    await publishAndLog(topicId, revokeMessage(args), args);
    return;
  }
  if (command === 'status' || command === 'verify') {
    const agentId = requireArg(args, 'agent-id');
    printState(await effectiveState(topicId, agentId), agentId);
    return;
  }
  if (command === 'onboard') {
    await ensureRequiredArgs(args, [
      'agent-id',
      'wallet-id',
      'token-id',
      'input-type',
      'output-type',
      'price-per-task',
      'owner-id',
      'ttl-sec'
    ]);
    await runOnboard(args);
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

if (require.main === module) {
  main()
    .then(() => process.exit(process.exitCode || 0))
    .catch((err) => {
      console.error(err.message);
      usage();
      process.exit(1);
    });
}

module.exports = {
  registerMessage,
  claimMessage,
  heartbeatMessage,
  manifestMessage,
  revokeMessage,
  readRegistryEvents,
  effectiveState,
  assertValid
};
