require('dotenv').config();
const path = require('path');
const { startSettlementLoop } = require('../shared/scripts/settlement-loop');

async function main() {
  const stateFile = path.join(__dirname, '.state', 'settlement-state.json');
  await startSettlementLoop({ stateFile });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { main };
