// Hardhat tests for PipeEscrow v2. Runs on the in-process hardhat network with a TEST-ONLY mock ERC20.
// Run: npm run test:contracts
const assert = require('node:assert/strict');
const { ethers, network } = require('hardhat');

const H1 = ethers.keccak256(ethers.toUtf8Bytes('attestation-1'));
const H2 = ethers.keccak256(ethers.toUtf8Bytes('attestation-2'));
const ZERO32 = ethers.ZeroHash;

async function expectRevert(promise, message) {
  await assert.rejects(promise, (err) => {
    assert.match(String(err.message), new RegExp(message), `expected revert "${message}", got: ${err.message}`);
    return true;
  });
}

const HTS_ADDRESS = '0x0000000000000000000000000000000000000167';

// Installs the TEST-ONLY MockHts bytecode at the HTS system contract address. responseCode 0 means SUCCESS.
async function installMockHts(responseCode = 0) {
  const Mock = await ethers.getContractFactory('MockHts');
  const mock = await Mock.deploy();
  await mock.waitForDeployment();
  const runtime = await ethers.provider.getCode(await mock.getAddress());
  await network.provider.send('hardhat_setCode', [HTS_ADDRESS, runtime]);
  await network.provider.send('hardhat_setStorageAt', [HTS_ADDRESS, '0x0', ethers.toBeHex(responseCode, 32)]);
}

async function setup() {
  await installMockHts(0);
  const [payer, verifier, stranger, walletA, walletB, walletP] = await ethers.getSigners();
  const Token = await ethers.getContractFactory('MockPipeToken');
  const token = await Token.deploy();
  await token.waitForDeployment();
  const Escrow = await ethers.getContractFactory('PipeEscrow');
  const escrow = await Escrow.deploy(await token.getAddress(), 600n, verifier.address);
  await escrow.waitForDeployment();

  await token.mint(payer.address, 10_000_000n);
  await token.approve(await escrow.getAddress(), 10_000_000n);

  const ids = ['agent-a', 'agent-b', 'plumber-01'];
  const wallets = [walletA.address, walletB.address, walletP.address];
  const fees = [2000n, 4000n, 1000n];
  return { payer, verifier, stranger, walletA, walletB, walletP, token, escrow, ids, wallets, fees };
}

describe('PipeEscrow v2', () => {
  it('funds a pipeline and locks the total', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    const summary = await s.escrow.getPipelineSummary('p1');
    assert.equal(summary.status, 1n);
    assert.equal(summary.totalLocked, 7000n);
    assert.equal(summary.pendingPayments, 3n);
    assert.equal(await s.token.balanceOf(await s.escrow.getAddress()), 7000n);
  });

  it('rejects double funding, duplicate agents, zero fees and length mismatches', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    await expectRevert(s.escrow.fund('p1', s.ids, s.wallets, s.fees), 'Already funded');
    await expectRevert(s.escrow.fund('p2', ['a', 'a'], [s.wallets[0], s.wallets[1]], [1n, 1n]), 'Duplicate agent');
    await expectRevert(s.escrow.fund('p3', ['a'], [s.wallets[0]], [0n]), 'Invalid fee');
    await expectRevert(s.escrow.fund('p4', ['a', 'b'], [s.wallets[0]], [1n, 1n]), 'Length mismatch');
  });

  it('allows several agents to share one wallet', async () => {
    const s = await setup();
    await s.escrow.fund('shared', ['a1', 'a2'], [s.walletA.address, s.walletA.address], [100n, 200n]);
    await s.escrow.connect(s.verifier).releasePayment('shared', 'a1', H1);
    await s.escrow.connect(s.verifier).releasePayment('shared', 'a2', H2);
    assert.equal(await s.token.balanceOf(s.walletA.address), 300n);
  });

  it('only the verifier can release payment', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    await expectRevert(s.escrow.connect(s.stranger).releasePayment('p1', 'agent-a', H1), 'Only verifier');
    await expectRevert(s.escrow.releasePayment('p1', 'agent-a', H1), 'Only verifier');
  });

  it('requires a non-zero attestation hash', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    await expectRevert(s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', ZERO32), 'Missing attestation hash');
  });

  it('pays the registered wallet and records the attestation hash on-chain', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    await s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', H1);
    assert.equal(await s.token.balanceOf(s.walletA.address), 2000n);
    const payee = await s.escrow.getPayee('p1', 'agent-a');
    assert.equal(payee.paid, true);
    assert.equal(payee.attestationHash, H1);
    assert.equal((await s.escrow.getPipelineSummary('p1')).status, 2n);
  });

  it('release is idempotent: a second release for the same agent reverts and pays nothing more', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    await s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', H1);
    await expectRevert(s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', H2), 'Already paid');
    assert.equal(await s.token.balanceOf(s.walletA.address), 2000n);
    assert.equal((await s.escrow.getPayee('p1', 'agent-a')).attestationHash, H1);
  });

  it('rejects unknown agents and unfunded pipelines', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    await expectRevert(s.escrow.connect(s.verifier).releasePayment('p1', 'ghost', H1), 'Unknown agent');
    await expectRevert(s.escrow.connect(s.verifier).releasePayment('nope', 'agent-a', H1), 'Not releasable');
  });

  it('settles the pipeline after every payee is paid', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    await s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', H1);
    await s.escrow.connect(s.verifier).releasePayment('p1', 'agent-b', H1);
    await s.escrow.connect(s.verifier).releasePayment('p1', 'plumber-01', H2);
    const summary = await s.escrow.getPipelineSummary('p1');
    assert.equal(summary.status, 3n);
    assert.equal(summary.totalReleased, 7000n);
    assert.equal(await s.token.balanceOf(await s.escrow.getAddress()), 0n);
  });

  it('timeout: cannot claim early, then refunds the unreleased remainder and keeps earlier payments', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    await s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', H1);
    await expectRevert(s.escrow.claimTimeout('p1'), 'Timeout not reached');

    const before = await s.token.balanceOf(s.payer.address);
    await network.provider.send('evm_increaseTime', [601]);
    await network.provider.send('evm_mine');
    await s.escrow.connect(s.stranger).claimTimeout('p1');

    assert.equal((await s.token.balanceOf(s.payer.address)) - before, 5000n);
    assert.equal(await s.token.balanceOf(s.walletA.address), 2000n);
    assert.equal((await s.escrow.getPipelineSummary('p1')).status, 4n);
  });

  it('timeout: release is refused after expiry and a second claim reverts', async () => {
    const s = await setup();
    await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
    await network.provider.send('evm_increaseTime', [601]);
    await network.provider.send('evm_mine');
    await expectRevert(s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', H1), 'Pipeline timed out');
    await s.escrow.claimTimeout('p1');
    await expectRevert(s.escrow.claimTimeout('p1'), 'Not timeout state');
    await expectRevert(s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', H1), 'Not releasable');
  });

  describe('HTS association', () => {
    const HTS = HTS_ADDRESS;

    it('succeeds when the token service answers SUCCESS or ALREADY_ASSOCIATED', async () => {
      const s = await setup();
      await installMockHts(0);
      await s.escrow.associateWithToken();
      await installMockHts(194);
      await s.escrow.associateWithToken();
    });

    it('reverts on any other response code and when the system contract is absent', async () => {
      const s = await setup();
      await installMockHts(167);
      await expectRevert(s.escrow.associateWithToken(), 'Association failed');
      await network.provider.send('hardhat_setCode', [HTS, '0x']);
      await expectRevert(s.escrow.associateWithToken(), '');
    });
  });

  describe('HTS payout failures are diagnosable and leave state consistent', () => {
    it('a refused payout reverts with the HTS response code and the agent stays unpaid', async () => {
      const s = await setup();
      await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
      await installMockHts(167); // HTS answers with a non-success code
      await expectRevert(s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', H1), 'HtsTransferFailed');
      assert.equal((await s.escrow.getPayee('p1', 'agent-a')).paid, false);
      await installMockHts(0);
      await s.escrow.connect(s.verifier).releasePayment('p1', 'agent-a', H1);
      assert.equal((await s.escrow.getPayee('p1', 'agent-a')).paid, true);
    });

    it('a refused refund reverts, so the pipeline is not marked timed out and can be retried', async () => {
      const s = await setup();
      await s.escrow.fund('p1', s.ids, s.wallets, s.fees);
      await network.provider.send('evm_increaseTime', [601]);
      await network.provider.send('evm_mine');
      await installMockHts(167);
      await expectRevert(s.escrow.claimTimeout('p1'), 'HtsTransferFailed');
      assert.equal((await s.escrow.getPipelineSummary('p1')).status, 1n);
      await installMockHts(0);
      await s.escrow.claimTimeout('p1');
      assert.equal((await s.escrow.getPipelineSummary('p1')).status, 4n);
    });
  });

  it('constructor rejects a zero verifier, token or timeout', async () => {
    const [, verifier] = await ethers.getSigners();
    const Escrow = await ethers.getContractFactory('PipeEscrow');
    await expectRevert(Escrow.deploy(ethers.ZeroAddress, 600n, verifier.address), 'Invalid token');
    await expectRevert(Escrow.deploy(verifier.address, 0n, verifier.address), 'Invalid timeout');
    await expectRevert(Escrow.deploy(verifier.address, 600n, ethers.ZeroAddress), 'Invalid verifier');
  });
});
