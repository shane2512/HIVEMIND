// Diagnostic: finds which address forms the HTS system contract accepts when a contract pays out an HTS token it holds.
// Usage: npx hardhat run contracts/scripts/diagnose-hts-payout.js --network hedera_testnet
// Output: artifacts-free JSON written to d:\... path given by DIAG_OUT (default ./hts-diagnosis.json). Never prints keys.
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env') });
const { hederaIdToEvmAddress } = require('../utils');

const out = { startedAt: new Date().toISOString(), steps: [], results: [] };
const save = () => fs.writeFileSync(process.env.DIAG_OUT || 'hts-diagnosis.json', JSON.stringify(out, null, 2));
const step = (s) => { out.steps.push(s); save(); };
const GAS = { gasLimit: 1_000_000 };

async function mirrorContractId(address) {
  for (let i = 0; i < 20; i += 1) {
    const res = await fetch(`${process.env.MIRROR_NODE_URL}/api/v1/contracts/${address}`);
    if (res.ok) return (await res.json()).contract_id;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return null;
}

async function main() {
  const tokenId = process.env.PIPE_TOKEN_ID;
  const token = hederaIdToEvmAddress(tokenId);
  const operatorLongZero = hederaIdToEvmAddress(process.env.HEDERA_OPERATOR_ID);
  const [signer] = await ethers.getSigners();
  out.operatorAlias = signer.address;
  out.operatorLongZero = operatorLongZero;

  const Probe = await ethers.getContractFactory('HtsProbe');
  const probe = await Probe.deploy(GAS);
  await probe.waitForDeployment();
  const probeAddr = await probe.getAddress();
  out.probeAddress = probeAddr;
  step(`probe deployed ${probeAddr}`);

  const contractId = await mirrorContractId(probeAddr);
  out.probeContractId = contractId;
  out.probeLongZero = contractId ? hederaIdToEvmAddress(contractId) : null;
  step(`probe contract id ${contractId}`);

  await (await probe.associate(token, GAS)).wait();
  step('probe associated');

  const erc20 = new ethers.Contract(token, ['function transfer(address,uint256) returns (bool)'], signer);
  await (await erc20.transfer(probeAddr, 5000n, GAS)).wait();
  step('funded probe with 5000 PIPE units');

  const attempts = [
    ['A tokenTransfer from=self(CREATE address) to=operator longzero', 'tt', probeAddr, operatorLongZero],
    ['B tokenTransfer from=self(CREATE address) to=operator alias', 'tt', probeAddr, signer.address],
    ['C tokenTransfer from=probe longzero to=operator longzero', 'tt', out.probeLongZero, operatorLongZero],
    ['D tokenTransfer from=probe longzero to=operator alias', 'tt', out.probeLongZero, signer.address],
    ['E erc20.transfer to=operator longzero', 'erc', null, operatorLongZero],
    ['F erc20.transfer to=operator alias', 'erc', null, signer.address]
  ];
  for (const [label, kind, from, to] of attempts) {
    if (kind === 'tt' && !from) { out.results.push({ label, skipped: 'no long-zero for probe' }); continue; }
    try {
      const tx = kind === 'tt'
        ? await probe.tryTransferToken(label, token, from, to, 100, GAS)
        : await probe.tryErc20Transfer(label, token, to, 100, GAS);
      const receipt = await tx.wait();
      const ev = receipt.logs.map((l) => { try { return probe.interface.parseLog(l); } catch (_) { return null; } }).find(Boolean);
      out.results.push({ label, code: ev ? Number(ev.args.code) : 'no event', tx: receipt.hash });
    } catch (e) {
      out.results.push({ label, error: String(e.shortMessage || e.message).slice(0, 160) });
    }
    save();
  }
  out.finishedAt = new Date().toISOString();
  save();
}

main().then(() => process.exit(0)).catch((e) => { out.fatal = String(e.message).slice(0, 300); save(); process.exit(1); });
