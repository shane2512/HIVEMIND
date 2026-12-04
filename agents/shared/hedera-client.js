require('dotenv').config();
const { Client, AccountId } = require('@hashgraph/sdk');
const { parsePrivateKey } = require('./key-utils');

function getClient() {
  if (!process.env.HEDERA_OPERATOR_ID || !process.env.HEDERA_OPERATOR_KEY) {
    throw new Error('HEDERA_OPERATOR_ID and HEDERA_OPERATOR_KEY must be set in .env');
  }
  const network = (process.env.HEDERA_NETWORK || 'testnet').toLowerCase();
  let client;
  if (network === 'mainnet') {
    client = Client.forMainnet();
  } else if (network === 'previewnet') {
    client = Client.forPreviewnet();
  } else {
    client = Client.forTestnet();
  }

  client.setOperator(
    AccountId.fromString(process.env.HEDERA_OPERATOR_ID),
    parsePrivateKey(process.env.HEDERA_OPERATOR_KEY)
  );
  // Optional: pin the client to nodes known to answer from your network, e.g.
  // HEDERA_NODES=34.94.106.61:50211=0.0.3,0.testnet.hedera.com:50211=0.0.4 (find them with the node diagnostic in docs/OPERATIONS.md).
  if (process.env.HEDERA_NODES && process.env.HEDERA_NODES.trim()) {
    const network = {};
    for (const entry of process.env.HEDERA_NODES.split(',')) {
      const idx = entry.lastIndexOf('=');
      if (idx > 0) network[entry.slice(0, idx).trim()] = AccountId.fromString(entry.slice(idx + 1).trim());
    }
    if (Object.keys(network).length > 0) client.setNetwork(network);
  }
  // Bounded and patient: testnet nodes answer BUSY under load. The SDK rotates nodes on BUSY; give it enough attempts,
  // and a hard request timeout so a bad node can never hang an agent silently.
  client.setMaxAttempts(Number(process.env.HEDERA_MAX_ATTEMPTS || 12));
  client.setRequestTimeout(Number(process.env.HEDERA_REQUEST_TIMEOUT_MS || 45000));
  return client;
}

module.exports = { getClient };
