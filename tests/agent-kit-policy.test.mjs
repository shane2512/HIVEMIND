import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Uses the real Hedera Agent Kit v4 packages with a throwaway key and no network: the tools under test are blocked or listed
// before any transaction is built, so nothing is sent.
const hiero = await import('@hiero-ledger/sdk');
process.env.HEDERA_OPERATOR_ID = '0.0.1001';
process.env.HEDERA_OPERATOR_KEY = hiero.PrivateKey.generateECDSA().toStringDer();
process.env.HEDERA_NETWORK = 'testnet';

const { getHederaLangchainContext, ALLOWED_TOOLS, BLOCKED_TOOLS } = require('../agents/shared/utils/hedera-agent.js');

// Hedera clients hold open network handles; close every client this file creates so the test process can exit.
const clients = [];
after(async () => {
  const ctx = await getHederaLangchainContext();
  if (ctx && ctx.client) clients.push(ctx.client);
  for (const client of clients) client.close();
});

test('the agents get a toolkit with only the submit-message tool', async () => {
  const ctx = await getHederaLangchainContext();
  assert.equal(ctx.enabled, true, ctx.error);
  assert.deepEqual(ctx.toolNames, ALLOWED_TOOLS);
  assert.deepEqual(ALLOWED_TOOLS, ['submit_topic_message_tool']);
});

test('every tool in BLOCKED_TOOLS exists in the kit, so the policy list cannot silently go stale', async () => {
  const plugins = await import('@hashgraph/hedera-agent-kit/plugins');
  const kit = await import('@hashgraph/hedera-agent-kit');
  const lc = await import('@hashgraph/hedera-agent-kit-langchain');
  const client = hiero.Client.forTestnet();
  clients.push(client);
  client.setOperator('0.0.1001', hiero.PrivateKey.fromStringDer(process.env.HEDERA_OPERATOR_KEY));
  const all = new lc.HederaLangchainToolkit({ client, configuration: { tools: [], plugins: plugins.allCorePlugins, context: { mode: kit.AgentMode.AUTONOMOUS } } });
  const names = new Set(all.getTools().map((t) => t.name));
  const missing = BLOCKED_TOOLS.filter((name) => !names.has(name));
  assert.deepEqual(missing, []);
});

test('RejectToolPolicy blocks a fund-moving tool even when it is exposed', async () => {
  const plugins = await import('@hashgraph/hedera-agent-kit/plugins');
  const policies = await import('@hashgraph/hedera-agent-kit/policies');
  const kit = await import('@hashgraph/hedera-agent-kit');
  const lc = await import('@hashgraph/hedera-agent-kit-langchain');
  const client = hiero.Client.forTestnet();
  clients.push(client);
  client.setOperator('0.0.1001', hiero.PrivateKey.fromStringDer(process.env.HEDERA_OPERATOR_KEY));
  const guarded = new lc.HederaLangchainToolkit({
    client,
    configuration: {
      tools: ['transfer_hbar_tool'],
      plugins: plugins.allCorePlugins,
      context: { mode: kit.AgentMode.AUTONOMOUS, hooks: [new policies.RejectToolPolicy(BLOCKED_TOOLS)] }
    }
  });
  const tool = guarded.getTools().find((t) => t.name === 'transfer_hbar_tool');
  assert.ok(tool, 'the transfer tool should be present for this test');
  const out = JSON.parse(await tool.invoke({ transfers: [{ accountId: '0.0.1001', amount: 0.00000001 }] }));
  assert.equal(out.raw.status, 'ERROR');
  assert.match(out.humanMessage, /blocked by policy/);
});
