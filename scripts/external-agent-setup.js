require('dotenv').config();
// Creates a SEPARATE testnet account to act as a third-party agent wallet, funds it from the operator, associates it with PIPE,
// and writes its credentials to .env.external (gitignored). The external agent then onboards through the published CLI with
// that account as its own HEDERA_OPERATOR_ID, so its HCS messages are paid for by a different account than the registry admin.
//
// Usage: node scripts/external-agent-setup.js [--hbar 20]
const fs = require('fs');
const path = require('path');
const { AccountCreateTransaction, TokenAssociateTransaction, PrivateKey, Hbar, Client, AccountId } = require('@hashgraph/sdk');
const { getClient } = require('../agents/shared/hedera-client');

const OUT = path.resolve(process.cwd(), '.env.external');

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  if (fs.existsSync(OUT)) {
    console.log(`${path.basename(OUT)} already exists; reusing that account. Delete the file to create a new one.`);
    const existing = fs.readFileSync(OUT, 'utf8').split(/\r?\n/).find((l) => l.startsWith('HEDERA_OPERATOR_ID='));
    console.log(existing);
    return;
  }
  const hbar = Number(arg('--hbar', 20));
  const client = getClient();
  const key = PrivateKey.generateECDSA();

  // Explicit key + EVM alias (derived from the ECDSA public key) works across SDK versions, unlike setKeyWithAlias.
  const create = await new AccountCreateTransaction()
    .setKey(key.publicKey)
    .setAlias(key.publicKey.toEvmAddress())
    .setInitialBalance(new Hbar(hbar))
    .setMaxAutomaticTokenAssociations(0)
    .execute(client);
  const accountId = (await create.getReceipt(client)).accountId.toString();
  console.log(`Created external agent account ${accountId} with ${hbar} HBAR (tx ${create.transactionId.toString()})`);

  const agentClient = Client.forTestnet();
  agentClient.setOperator(AccountId.fromString(accountId), key);
  agentClient.setMaxAttempts(Number(process.env.HEDERA_MAX_ATTEMPTS || 12));
  agentClient.setRequestTimeout(Number(process.env.HEDERA_REQUEST_TIMEOUT_MS || 45000));
  const assoc = await (await new TokenAssociateTransaction().setAccountId(accountId).setTokenIds([process.env.PIPE_TOKEN_ID]).execute(agentClient)).getReceipt(agentClient);
  console.log(`Associated ${accountId} with PIPE ${process.env.PIPE_TOKEN_ID}: ${assoc.status.toString()}`);

  const lines = [
    `HEDERA_NETWORK=${process.env.HEDERA_NETWORK || 'testnet'}`,
    `HEDERA_OPERATOR_ID=${accountId}`,
    `HEDERA_OPERATOR_KEY=0x${key.toStringRaw()}`,
    `HCS_REGISTRY_TOPIC=${process.env.HCS_REGISTRY_TOPIC}`,
    `HIVEMIND_REGISTRY_ADMIN_ACCOUNTS=${process.env.HIVEMIND_REGISTRY_ADMIN_ACCOUNTS}`,
    `MIRROR_NODE_URL=${process.env.MIRROR_NODE_URL}`,
    `HCS_TASK_TOPIC=${process.env.HCS_TASK_TOPIC}`,
    `HCS_ATTESTATION_TOPIC=${process.env.HCS_ATTESTATION_TOPIC}`,
    `HCS_REPORT_TOPIC=${process.env.HCS_REPORT_TOPIC}`,
    `PIPE_TOKEN_ID=${process.env.PIPE_TOKEN_ID}`,
    'LLM_TIMEOUT_MS=3000',
    ''
  ];
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
  console.log(`Credentials written to ${path.basename(OUT)} (gitignored). The key is not printed.`);
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
