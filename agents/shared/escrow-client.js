require('dotenv').config();
const { ethers } = require('ethers');
const { getWallet } = require('./evm-client');
const { hederaIdToEvmAddress } = require('./hedera-id');

const ERC20_ABI = ['function approve(address spender, uint256 amount) external returns (bool)'];

const ESCROW_ABI = [
  'function fund(string pipelineId, string[] agentIds, address[] wallets, uint256[] fees) external',
  'function releasePayment(string pipelineId, string agentId, bytes32 attestationHash) external',
  'function claimTimeout(string pipelineId) external',
  'function associateWithToken() external returns (int64)',
  'function verifier() view returns (address)',
  'function getPipelineSummary(string pipelineId) view returns (uint8 status, address payer, uint256 totalLocked, uint256 totalReleased, uint256 timeoutAt, uint256 pendingPayments)',
  'function getPayee(string pipelineId, string agentId) view returns (address wallet, uint256 amount, bool paid, bytes32 attestationHash)'
];

function toAddress(idOrAddress) {
  if (!idOrAddress) throw new Error('Missing address');
  return String(idOrAddress).startsWith('0.0.') ? hederaIdToEvmAddress(idOrAddress) : idOrAddress;
}

// Thin ethers wrapper around PipeEscrow v2. Every method returns plain values so the settlement engine can be tested with a fake.
function createEscrowClient({ wallet = getWallet(), escrowAddress = process.env.PIPE_ESCROW_ADDRESS, tokenId = process.env.PIPE_TOKEN_ID } = {}) {
  if (!escrowAddress) throw new Error('PIPE_ESCROW_ADDRESS is not set');
  const escrow = new ethers.Contract(escrowAddress, ESCROW_ABI, wallet);

  return {
    address: escrowAddress,
    async associate() {
      const receipt = await (await escrow.associateWithToken()).wait();
      return { txHash: receipt.hash };
    },
    async getVerifier() {
      return escrow.verifier();
    },
    async getSummary(pipelineId) {
      const s = await escrow.getPipelineSummary(pipelineId);
      return {
        status: Number(s.status),
        payer: s.payer,
        totalLocked: s.totalLocked,
        totalReleased: s.totalReleased,
        timeoutAtMs: Number(s.timeoutAt) * 1000,
        pendingPayments: Number(s.pendingPayments)
      };
    },
    async getPayee(pipelineId, agentId) {
      const p = await escrow.getPayee(pipelineId, agentId);
      return { wallet: p.wallet, amount: p.amount, paid: p.paid, attestationHash: p.attestationHash };
    },
    async fund(pipelineId, payees) {
      if (!tokenId) throw new Error('PIPE_TOKEN_ID is not set');
      const total = payees.reduce((sum, p) => sum + p.fee, 0n);
      const token = new ethers.Contract(toAddress(tokenId), ERC20_ABI, wallet);
      await (await token.approve(escrowAddress, total)).wait();
      const receipt = await (await escrow.fund(
        pipelineId,
        payees.map((p) => p.agentId),
        payees.map((p) => toAddress(p.walletId)),
        payees.map((p) => p.fee)
      )).wait();
      return { txHash: receipt.hash, total };
    },
    async release(pipelineId, agentId, attestationHashBytes32) {
      const receipt = await (await escrow.releasePayment(pipelineId, agentId, attestationHashBytes32)).wait();
      return { txHash: receipt.hash };
    },
    async claimTimeout(pipelineId) {
      const receipt = await (await escrow.claimTimeout(pipelineId)).wait();
      return { txHash: receipt.hash };
    }
  };
}

module.exports = { createEscrowClient, toAddress, ESCROW_ABI };
