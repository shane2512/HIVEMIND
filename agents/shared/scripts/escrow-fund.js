require('dotenv').config();
const { createEscrowClient } = require('../escrow-client');
const { loadModule } = require('../core-loader');

// Manual funding for operators and tests. In the running network the settlement agent funds each blueprint automatically.
// payees: [{ agentId, walletId, fee }] where fee is a PIPE amount string such as "0.002".
async function fundEscrow(pipelineId, payees) {
  if (!pipelineId) throw new Error('Missing pipeline ID');
  if (!Array.isArray(payees) || payees.length === 0) throw new Error('payees array is required');
  const settlement = await loadModule('settlement');
  const normalized = payees.map((p) => ({ agentId: p.agentId, walletId: p.walletId, fee: settlement.toTinyUnits(p.fee) }));
  const out = await createEscrowClient().fund(pipelineId, normalized);
  console.log(`Escrow funded for ${pipelineId}: ${out.txHash}`);
  return out;
}

if (require.main === module) {
  (async () => {
    try {
      const args = process.argv.slice(2);
      const pipelineIdx = args.indexOf('--pipeline-id');
      const payeesIdx = args.indexOf('--payees');
      if (pipelineIdx === -1 || payeesIdx === -1) {
        console.error('Usage: node escrow-fund.js --pipeline-id ID --payees \'[{"agentId":"a","walletId":"0.0.1","fee":"0.002"}]\'');
        process.exit(1);
      }
      await fundEscrow(args[pipelineIdx + 1], JSON.parse(args[payeesIdx + 1]));
      process.exit(0);
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  })();
}

module.exports = { fundEscrow };
