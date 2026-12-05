require('dotenv').config();

const { parsePrivateKey } = require('../key-utils');

// Hedera Agent Kit v4 (@hashgraph/hedera-agent-kit, with the LangChain toolkit package). The kit needs a client from
// @hiero-ledger/sdk, so this builds one from the same environment as agents/shared/hedera-client.js (which uses @hashgraph/sdk).
//
// The agents call kit tools directly, with no LLM in between, so the toolkit is deliberately narrow: only the tools the agents
// need are exposed, and a RejectToolPolicy blocks every tool that can move HBAR, tokens or accounts.
const ALLOWED_TOOLS = ['submit_topic_message_tool'];
const BLOCKED_TOOLS = [
  'transfer_hbar_tool',
  'transfer_hbar_with_allowance_tool',
  'airdrop_fungible_token_tool',
  'transfer_fungible_token_with_allowance_tool',
  'transfer_non_fungible_token_tool',
  'transfer_non_fungible_token_with_allowance_tool',
  'delete_account_tool',
  'delete_topic_tool',
  'update_account_tool',
  'approve_hbar_allowance_tool',
  'approve_token_allowance_tool',
  'approve_nft_allowance_tool',
  'create_account_tool'
];

let cachedContextPromise = null;

function buildHieroClient(hiero) {
  if (!process.env.HEDERA_OPERATOR_ID || !process.env.HEDERA_OPERATOR_KEY) {
    throw new Error('HEDERA_OPERATOR_ID and HEDERA_OPERATOR_KEY must be set in .env');
  }
  const network = (process.env.HEDERA_NETWORK || 'testnet').toLowerCase();
  const client = network === 'mainnet' ? hiero.Client.forMainnet() : network === 'previewnet' ? hiero.Client.forPreviewnet() : hiero.Client.forTestnet();

  // Reuse the key parsing of the SDK client, then hand the kit's SDK a key of its own class by way of the DER string
  // (DER encodes the key type, so ECDSA and ED25519 keys both survive the round trip).
  const key = parsePrivateKey(process.env.HEDERA_OPERATOR_KEY);
  client.setOperator(hiero.AccountId.fromString(process.env.HEDERA_OPERATOR_ID), hiero.PrivateKey.fromStringDer(key.toStringDer()));

  if (process.env.HEDERA_NODES && process.env.HEDERA_NODES.trim()) {
    const nodes = {};
    for (const entry of process.env.HEDERA_NODES.split(',')) {
      const idx = entry.lastIndexOf('=');
      if (idx > 0) nodes[entry.slice(0, idx).trim()] = hiero.AccountId.fromString(entry.slice(idx + 1).trim());
    }
    if (Object.keys(nodes).length > 0) client.setNetwork(nodes);
  }
  client.setMaxAttempts(Number(process.env.HEDERA_MAX_ATTEMPTS || 12));
  client.setRequestTimeout(Number(process.env.HEDERA_REQUEST_TIMEOUT_MS || 45000));
  return client;
}

async function buildContext() {
  const [hiero, kit, plugins, policies, langchain] = await Promise.all([
    import('@hiero-ledger/sdk'),
    import('@hashgraph/hedera-agent-kit'),
    import('@hashgraph/hedera-agent-kit/plugins'),
    import('@hashgraph/hedera-agent-kit/policies'),
    import('@hashgraph/hedera-agent-kit-langchain')
  ]);

  const client = buildHieroClient(hiero);
  const toolkit = new langchain.HederaLangchainToolkit({
    client,
    configuration: {
      tools: ALLOWED_TOOLS,
      plugins: plugins.allCorePlugins,
      context: {
        mode: kit.AgentMode.AUTONOMOUS,
        hooks: [new policies.RejectToolPolicy(BLOCKED_TOOLS)]
      }
    }
  });

  const tools = toolkit.getTools();
  return {
    enabled: true,
    source: '@hashgraph/hedera-agent-kit v4 (langchain toolkit)',
    mode: 'AUTONOMOUS',
    toolkit,
    client,
    toolCount: tools.length,
    toolNames: tools.map((t) => t.name),
    policies: ['RejectToolPolicy'],
    // Kept for callers that expect it. The agents invoke tools directly instead of going through a model.
    invoke: async () => ({ raw: null, text: '' })
  };
}

async function getHederaLangchainContext() {
  if (!cachedContextPromise) {
    cachedContextPromise = buildContext().catch((err) => ({
      enabled: false,
      source: '@hashgraph/hedera-agent-kit',
      error: err && err.message ? err.message : String(err)
    }));
  }
  return cachedContextPromise;
}

module.exports = { getHederaLangchainContext, ALLOWED_TOOLS, BLOCKED_TOOLS };
