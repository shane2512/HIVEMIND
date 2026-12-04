require('dotenv').config();
const { AccountBalanceQuery } = require('@hashgraph/sdk');
const { getClient } = require('./hedera-client');
const { requireEnv } = require('./env-utils');

async function testConnection() {
  requireEnv(['HEDERA_OPERATOR_ID', 'HEDERA_OPERATOR_KEY']);

  const client = getClient();
  const accountId = process.env.HEDERA_OPERATOR_ID;
  const balance = await new AccountBalanceQuery().setAccountId(accountId).execute(client);
  const hbar = balance.hbars.toString();

  console.log(`Connected to Hedera ${(process.env.HEDERA_NETWORK || 'testnet')} as ${accountId}`);
  console.log(`Balance: ${hbar}`);
  return hbar;
}

if (require.main === module) {
  console.log('Querying account balance (bounded: up to HEDERA_MAX_ATTEMPTS tries, HEDERA_REQUEST_TIMEOUT_MS each)...');
  testConnection()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`Connection test failed: ${err.message}`);
      if (/BUSY/.test(err.message)) {
        console.error('The Hedera testnet nodes reported BUSY. This is load on the network, not your credentials. Retry in a minute.');
      }
      process.exit(1);
    });
}

module.exports = {
  testConnection
};