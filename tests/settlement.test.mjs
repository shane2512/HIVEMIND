// Settlement logic tests. The escrow below is a TEST-ONLY in-memory model of PipeEscrow v2 (the real contract is
// covered by hardhat tests in contracts/hardhat-tests). HCS fixtures are synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  evaluateSettlement, buildFundingPlan, templateKey, toTinyUnits, buildSettlementRecord, SETTLEMENT_STATE
} from '../agents/shared/core/settlement.mjs';
import { buildEvidenceBundle, verifyEvidenceBundle } from '../agents/shared/core/evidence.mjs';
import { TOPICS, PIPELINE_ID, STAGES, fullPipeline, fetcherFor, attestation } from './helpers/pipeline-fixture.mjs';

const require = createRequire(import.meta.url);
const { fundPipeline, settlePipeline, newState } = require('../agents/shared/scripts/settlement-engine.js');

const bundleFor = (msgs, pipelineId = PIPELINE_ID) => buildEvidenceBundle({ pipelineId, topics: TOPICS, ...msgs });
const BLUEPRINT = { pipelineId: PIPELINE_ID, taskId: 'task-test-1', stages: STAGES, plumberRoutingFee: '0.001' };

// ---------- pure decisions ----------

test('toTinyUnits converts PIPE decimals exactly', () => {
  assert.equal(toTinyUnits('0.002'), 2000n);
  assert.equal(toTinyUnits('1'), 1_000_000n);
  assert.equal(toTinyUnits('0.0000019'), 1n);
  assert.throws(() => toTinyUnits('-1'), /Invalid/);
  assert.throws(() => toTinyUnits('abc'), /Invalid/);
});

test('funding plan lists every stage plus the plumber and totals correctly', () => {
  const plan = buildFundingPlan(BLUEPRINT, { plumberWallet: '0.0.3000' });
  assert.equal(plan.payees.length, 6);
  assert.equal(plan.total, 13000n);
  assert.deepEqual(plan.payees.at(-1), { agentId: 'plumber-01', walletId: '0.0.3000', fee: 1000n });
});

test('funding plan fails closed on a missing wallet, a duplicate agent or a zero fee', () => {
  const noWallet = { ...BLUEPRINT, stages: [{ ...STAGES[0], walletId: undefined }] };
  assert.throws(() => buildFundingPlan(noWallet, { plumberWallet: '0.0.3000' }), /no walletId/);
  assert.throws(() => buildFundingPlan({ ...BLUEPRINT, stages: [STAGES[0], STAGES[0]] }, { plumberWallet: '0.0.3000' }), /duplicate/);
  assert.throws(() => buildFundingPlan({ ...BLUEPRINT, stages: [{ ...STAGES[0], fee: '0' }] }, { plumberWallet: '0.0.3000' }), /zero fee/);
  assert.throws(() => buildFundingPlan(BLUEPRINT, {}), /plumberWallet/);
});

test('templateKey ignores stage order and pipeline id', () => {
  assert.equal(templateKey(STAGES), templateKey([...STAGES].reverse()));
  assert.notEqual(templateKey(STAGES), templateKey(STAGES.slice(1)));
});

test('completed evidence is READY: every agent plus the plumber, bound to attestation hashes', () => {
  const bundle = bundleFor(fullPipeline());
  const d = evaluateSettlement({ bundle, nowMs: 0, softDeadlineMs: 1 });
  assert.equal(d.state, SETTLEMENT_STATE.READY);
  assert.equal(d.payments.length, 6);
  const risk = d.payments.find((p) => p.agentId === 'risk-scorer-01');
  assert.equal(risk.attestationHash, bundle.agents.find((a) => a.agentId === 'risk-scorer-01').attestation.outputHash);
  assert.match(risk.attestationHashBytes32, /^0x[0-9a-f]{64}$/);
  assert.equal(d.payments.find((p) => p.agentId === 'plumber-01').attestationHash, bundle.bundleHash);
});

test('incomplete evidence WAITS before the soft deadline and pays nothing', () => {
  const msgs = fullPipeline();
  msgs.attestationMessages = msgs.attestationMessages.filter((m) => m.message.payload.agentId !== 'sentiment-01');
  const d = evaluateSettlement({ bundle: bundleFor(msgs), nowMs: 100, softDeadlineMs: 200 });
  assert.equal(d.state, SETTLEMENT_STATE.WAITING);
  assert.equal(d.payments.length, 0);
});

test('after the soft deadline a partial run pays only agents with a valid attestation and attested upstream, never the plumber', () => {
  const msgs = fullPipeline();
  msgs.attestationMessages = msgs.attestationMessages.filter((m) => m.message.payload.agentId !== 'sentiment-01');
  const d = evaluateSettlement({ bundle: bundleFor(msgs), nowMs: 300, softDeadlineMs: 200 });
  assert.equal(d.state, SETTLEMENT_STATE.PARTIAL);
  assert.deepEqual(d.payments.map((p) => p.agentId).sort(), ['liquidity-01', 'wallet-analyst-01']);
  assert.ok(d.blocked.some((b) => b.agentId === 'risk-scorer-01' && b.reason === 'UPSTREAM_MISSING'));
  assert.ok(!d.payments.some((p) => p.agentId === 'plumber-01'));
});

test('a failed run (report disagrees with the attested score) is REJECTED with no payments', () => {
  const d = evaluateSettlement({ bundle: bundleFor(fullPipeline({ reportRiskScore: 3 })), nowMs: 1e12, softDeadlineMs: 1 });
  assert.equal(d.state, SETTLEMENT_STATE.REJECTED);
  assert.equal(d.payments.length, 0);
});

test('a forged attestation (hash does not match summary) earns no payment', () => {
  const msgs = fullPipeline();
  msgs.attestationMessages[0] = attestation(20, 20000, 'wallet-analyst-01', { outputHash: 'sha256:' + '0'.repeat(64) });
  const d = evaluateSettlement({ bundle: bundleFor(msgs), nowMs: 1e12, softDeadlineMs: 1 });
  assert.ok(!d.payments.some((p) => p.agentId === 'wallet-analyst-01'));
});

test('settlement record is bounded for HCS', () => {
  const record = buildSettlementRecord({ status: 'SETTLED', pipelineId: 'p', releases: [{ agentId: 'a', txHash: '0x1', attestationHash: 'sha256:aa' }] });
  assert.equal(record.schema, 'hivemind.settlement/1');
});

// ---------- engine with a fake escrow ----------

function fakeEscrow(clock, timeoutSec = 600) {
  const pipes = new Map();
  const calls = { fund: 0, release: 0, claimTimeout: 0 };
  return {
    calls,
    pipes,
    async getSummary(id) {
      const p = pipes.get(id);
      if (!p) return { status: 0, payer: '0xpayer', totalLocked: 0n, totalReleased: 0n, timeoutAtMs: 0, pendingPayments: 0 };
      return { status: p.status, payer: '0xpayer', totalLocked: p.total, totalReleased: p.released, timeoutAtMs: p.timeoutAtMs, pendingPayments: p.pending };
    },
    async getPayee(id, agentId) {
      const p = pipes.get(id);
      const payee = p && p.payees.get(agentId);
      return payee ? { ...payee } : { wallet: '0x' + '0'.repeat(40), amount: 0n, paid: false, attestationHash: '0x' };
    },
    async fund(id, payees) {
      calls.fund += 1;
      if (pipes.has(id)) throw new Error('Already funded');
      const map = new Map(payees.map((p) => [p.agentId, { wallet: `0xwallet-${p.walletId}`, amount: p.fee, paid: false, attestationHash: '0x' }]));
      const total = payees.reduce((s, p) => s + p.fee, 0n);
      pipes.set(id, { status: 1, total, released: 0n, timeoutAtMs: clock.now + timeoutSec * 1000, pending: payees.length, payees: map });
      return { txHash: `0xfund-${id}`, total };
    },
    async release(id, agentId, hash) {
      calls.release += 1;
      const p = pipes.get(id);
      const payee = p.payees.get(agentId);
      if (!payee) throw new Error('Unknown agent');
      if (payee.paid) throw new Error('Already paid');
      if (/^0x0+$/.test(hash)) throw new Error('Missing attestation hash');
      payee.paid = true;
      payee.attestationHash = hash;
      p.released += payee.amount;
      p.pending -= 1;
      p.status = p.pending === 0 ? 3 : 2;
      return { txHash: `0xrel-${id}-${agentId}` };
    },
    async claimTimeout(id) {
      calls.claimTimeout += 1;
      const p = pipes.get(id);
      p.status = 4;
      return { txHash: `0xtimeout-${id}` };
    }
  };
}

function harness({ msgsByPipeline, verify = 'real', timeoutSec = 600, softDeadlineSec = 300, reputationThreshold = 0, minted = [] } = {}) {
  const clock = { now: Date.UTC(2026, 0, 3) };
  const escrow = fakeEscrow(clock, timeoutSec);
  const records = [];
  const deps = {
    escrow,
    nowMs: () => clock.now,
    plumberId: 'plumber-01',
    plumberWallet: '0.0.3000',
    softDeadlineSec,
    reputationThreshold,
    mintNft: reputationThreshold ? async (pipelineId, metadata) => { minted.push({ pipelineId, metadata }); return '1'; } : null,
    buildEvidence: async (id) => bundleFor(msgsByPipeline[id], id),
    verifyBundle: async (bundle) => {
      if (verify === 'fail') return { ok: false, checks: [{ name: 'report:messageHash', ok: false, detail: 'mismatch' }] };
      return verifyEvidenceBundle(bundle, { fetchMessage: fetcherFor(msgsByPipeline[bundle.pipelineId]) });
    },
    publishRecord: async (record) => { records.push(record); }
  };
  return { clock, escrow, records, deps, state: newState() };
}

const blueprintFor = (pipelineId) => ({ ...BLUEPRINT, pipelineId });

test('engine: funds once, settles a verified run, pays every payee exactly once, records evidence-bound releases', async () => {
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: fullPipeline() } });
  assert.equal((await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) })).action, 'funded');
  assert.equal((await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) })).action, 'skip');
  const out = await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(out.action, 'settled');
  assert.equal(h.escrow.calls.fund, 1);
  assert.equal(h.escrow.calls.release, 6);
  assert.equal(h.escrow.pipes.get(PIPELINE_ID).status, 3);
  const settled = h.records.find((r) => r.status === 'SETTLED');
  assert.equal(settled.releases.length, 6);
  assert.ok(settled.releases.every((r) => /^sha256:/.test(r.attestationHash) && r.txHash));
});

test('engine: duplicate completion processing is idempotent (no second payment, no second record)', async () => {
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: fullPipeline() } });
  await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) });
  await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  const again = await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(again.action, 'skip');
  assert.equal(h.escrow.calls.release, 6);
  assert.equal(h.records.filter((r) => r.status === 'SETTLED').length, 1);
});

test('engine: duplicate attestations on HCS do not cause duplicate payment', async () => {
  const msgs = fullPipeline();
  msgs.attestationMessages.push(attestation(60, 45000, 'liquidity-01'), attestation(61, 46000, 'liquidity-01'));
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: msgs } });
  await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) });
  await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(h.escrow.calls.release, 6);
});

test('engine: restart with empty local state adopts on-chain payments instead of paying again', async () => {
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: fullPipeline() } });
  await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) });
  await h.escrow.release(PIPELINE_ID, 'liquidity-01', '0x' + '11'.repeat(32));
  h.escrow.calls.release = 0;
  const restarted = { ...h, state: newState() };
  assert.equal((await fundPipeline({ ...restarted, blueprint: blueprintFor(PIPELINE_ID) })).action, 'adopted');
  const out = await settlePipeline({ ...restarted, pipelineId: PIPELINE_ID });
  assert.equal(out.action, 'settled');
  assert.equal(h.escrow.calls.release, 5);
});

test('engine: unverified evidence blocks payment', async () => {
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: fullPipeline() }, verify: 'fail' });
  await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) });
  const out = await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(out.action, 'blocked');
  assert.deepEqual(out.failedChecks, ['report:messageHash']);
  assert.equal(h.escrow.calls.release, 0);
});

test('engine: evidence that is not ready yet waits, then pays only attested agents after the soft deadline', async () => {
  const msgs = fullPipeline();
  msgs.attestationMessages = msgs.attestationMessages.filter((m) => m.message.payload.agentId !== 'sentiment-01');
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: msgs } });
  await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) });

  assert.equal((await settlePipeline({ ...h, pipelineId: PIPELINE_ID })).action, 'waiting');
  assert.equal(h.escrow.calls.release, 0);

  h.clock.now += 301 * 1000;
  const partial = await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(partial.action, 'partial');
  assert.deepEqual(partial.released.map((r) => r.agentId).sort(), ['liquidity-01', 'wallet-analyst-01']);
  assert.equal(h.records.at(-1).status, 'PARTIAL_PAYMENT');
});

test('engine: timeout path refunds the unreleased remainder, records it, and finalizes', async () => {
  const msgs = fullPipeline();
  msgs.attestationMessages = msgs.attestationMessages.filter((m) => m.message.payload.agentId !== 'sentiment-01');
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: msgs } });
  await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) });
  h.clock.now += 301 * 1000;
  await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  h.clock.now += 400 * 1000;
  const out = await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(out.action, 'timeout-refund');
  assert.equal(out.refund, 13000n - 4000n);
  assert.equal(h.escrow.calls.claimTimeout, 1);
  assert.equal(h.records.at(-1).status, 'PARTIAL_TIMEOUT');
  assert.equal((await settlePipeline({ ...h, pipelineId: PIPELINE_ID })).action, 'skip');
  assert.equal(h.escrow.calls.claimTimeout, 1);
});

test('engine: failed pipeline pays nothing and is fully refunded at timeout', async () => {
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: fullPipeline({ reportRiskScore: 3 }) } });
  await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) });
  // The mismatching report makes the evidence fail verification, so nothing is paid while the timeout has not passed.
  const early = await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(early.action, 'blocked');
  assert.equal(h.escrow.calls.release, 0);
  h.clock.now += 700 * 1000;
  const out = await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(out.action, 'timeout-refund');
  assert.equal(out.refund, 13000n);
  assert.equal(h.escrow.calls.release, 0);
  assert.equal(h.state.finalized[PIPELINE_ID], 'REJECTED_REFUNDED');
});

test('engine: a persistent evidence outage never pays, and the payer is refunded after the on-chain timeout', async () => {
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: fullPipeline() } });
  h.deps.buildEvidence = async () => { throw new Error('Mirror Node request failed (503)'); };
  await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) });
  h.clock.now += 700 * 1000;
  const out = await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(out.action, 'timeout-refund');
  assert.equal(h.escrow.calls.release, 0);
  assert.equal(h.records.at(-1).reason, 'EVIDENCE_UNAVAILABLE');
});

test('engine: evidence outage is retried and never pays', async () => {
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: fullPipeline() } });
  h.deps.buildEvidence = async () => { throw new Error('Mirror Node request failed (503)'); };
  await fundPipeline({ ...h, blueprint: blueprintFor(PIPELINE_ID) });
  const out = await settlePipeline({ ...h, pipelineId: PIPELINE_ID });
  assert.equal(out.action, 'retry');
  assert.equal(h.escrow.calls.release, 0);
});

test('engine: reputation NFT is minted once per threshold of settled pipelines sharing a template', async () => {
  const minted = [];
  const msgsByPipeline = { 'pipe-a': fullPipeline({ pipelineId: 'pipe-a' }), 'pipe-b': fullPipeline({ pipelineId: 'pipe-b' }), 'pipe-c': fullPipeline({ pipelineId: 'pipe-c' }) };
  const h = harness({ msgsByPipeline, reputationThreshold: 2, minted });
  const results = [];
  for (const id of ['pipe-a', 'pipe-b', 'pipe-c']) {
    await fundPipeline({ ...h, blueprint: blueprintFor(id) });
    results.push(await settlePipeline({ ...h, pipelineId: id }));
  }
  assert.deepEqual(results.map((r) => r.reputation.minted), [false, true, false]);
  assert.equal(minted.length, 1);
  assert.equal(minted[0].pipelineId, 'pipe-b');
  assert.match(minted[0].metadata.evidenceBundleHash, /^sha256:/);
  assert.equal(minted[0].metadata.completionCount, 2);
});

test('engine: a blueprint without wallet ids is never funded', async () => {
  const h = harness({ msgsByPipeline: { [PIPELINE_ID]: fullPipeline() } });
  const noWallets = { ...blueprintFor(PIPELINE_ID), stages: STAGES.map((s) => ({ ...s, walletId: undefined })) };
  await assert.rejects(() => fundPipeline({ ...h, blueprint: noWallets }), /no walletId/);
  assert.equal(h.escrow.calls.fund, 0);
});
