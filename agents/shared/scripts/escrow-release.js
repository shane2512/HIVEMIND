require('dotenv').config();
const { createEscrowClient } = require('../escrow-client');
const { loadModule } = require('../core-loader');

// Manual release for operators. The contract only accepts the configured verifier key, and the attestation hash is mandatory.
async function releaseEscrowPayment(pipelineId, agentId, attestationHash) {
  if (!pipelineId || !agentId || !attestationHash) {
    throw new Error('pipelineId, agentId and attestationHash are required');
  }
  const canonical = await loadModule('canonical');
  const client = createEscrowClient();
  const out = await client.release(pipelineId, agentId, canonical.hashToBytes32(attestationHash));
  console.log(`Escrow payment released: ${out.txHash}`);
  return out;
}

if (require.main === module) {
  (async () => {
    try {
      const args = process.argv.slice(2);
      const get = (flag) => (args.indexOf(flag) >= 0 ? args[args.indexOf(flag) + 1] : undefined);
      if (!get('--pipeline-id') || !get('--agent-id') || !get('--attestation-hash')) {
        console.error('Usage: node escrow-release.js --pipeline-id ID --agent-id AGENT_ID --attestation-hash sha256:<hex>');
        process.exit(1);
      }
      await releaseEscrowPayment(get('--pipeline-id'), get('--agent-id'), get('--attestation-hash'));
      process.exit(0);
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  })();
}

module.exports = { releaseEscrowPayment };
