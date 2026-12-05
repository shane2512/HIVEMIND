require('dotenv').config();
const { ethers } = require('ethers');
const { getWallet } = require('./evm-client');
const { hederaIdToEvmAddress } = require('./hedera-id');

const ERC20_ABI = ['function approve(address spender, uint256 amount) external returns (bool)'];
const RELEASE_GAS_LIMIT = BigInt(process.env.ESCROW_RELEASE_GAS_LIMIT || 1200000);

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

const addressCache = new Map();

// Payout destination for an account. For an account with an ECDSA alias the Hedera Token Service accepts only the EVM alias
// address as receiver; the long-zero form is rejected with INVALID_ALIAS_KEY (response code 282). Verified on testnet with
// contracts/scripts/diagnose-hts-payout.js (alias: SUCCESS 22, long-zero: 282). The Mirror Node returns the right form in `evm_address`:
// the alias when one exists, the long-zero otherwise.
async function resolvePayoutAddress(accountIdOrAddress, { fetchImpl = fetch, mirrorUrl = process.env.MIRROR_NODE_URL || 'https://testnet.mirrornode.hedera.com' } = {}) {
  const id = String(accountIdOrAddress || '');
  if (!id) throw new Error('Missing account');
  if (id.startsWith('0x')) return id;
  if (addressCache.has(id)) return addressCache.get(id);

  const res = await fetchImpl(`${String(mirrorUrl).replace(/\/$/, '')}/api/v1/accounts/${id}`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Cannot resolve payout address for ${id}: Mirror Node returned ${res.status}`);
  const body = await res.json();
  const address = body && body.evm_address;
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(address || ''))) {
    throw new Error(`Mirror Node returned no usable evm_address for ${id}`);
  }
  addressCache.set(id, address);
  return address;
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
      // Resolve every payout destination first, so a bad account fails before any tokens are approved or locked.
      const wallets = [];
      for (const p of payees) wallets.push(await resolvePayoutAddress(p.walletId));
      await (await token.approve(escrowAddress, total)).wait();
      const receipt = await (await escrow.fund(
        pipelineId,
        payees.map((p) => p.agentId),
        wallets,
        payees.map((p) => p.fee)
      )).wait();
      return { txHash: receipt.hash, total };
    },
    // Explicit gas limits: the JSON-RPC relay's estimateGas cannot simulate HTS transfers made from the contract's own
    // balance (it reports a bare revert), so estimation is skipped and the real execution decides. A genuine revert still
    // surfaces as a failed receipt, which ethers turns into an exception.
    async release(pipelineId, agentId, attestationHashBytes32) {
      const tx = await escrow.releasePayment(pipelineId, agentId, attestationHashBytes32, { gasLimit: RELEASE_GAS_LIMIT });
      const receipt = await tx.wait();
      return { txHash: receipt.hash };
    },
    async claimTimeout(pipelineId) {
      const tx = await escrow.claimTimeout(pipelineId, { gasLimit: RELEASE_GAS_LIMIT });
      const receipt = await tx.wait();
      return { txHash: receipt.hash };
    }
  };
}

module.exports = { createEscrowClient, toAddress, resolvePayoutAddress, ESCROW_ABI };
