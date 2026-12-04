import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, hashCanonical, hashToBytes32 } from '../agents/shared/core/canonical.mjs';
import {
  buildEvidenceBundle,
  buildFailedTaskEvidence,
  toCompactEvidence,
  verifyEvidenceBundle,
  checkAttestationHash,
  EVIDENCE_SCHEMA
} from '../agents/shared/core/evidence.mjs';
import { TOPICS, PIPELINE_ID, TASK_ID, fullPipeline, fetcherFor, attestation, wrap } from './helpers/pipeline-fixture.mjs';

const build = (msgs, extra = {}) => buildEvidenceBundle({ pipelineId: PIPELINE_ID, network: 'testnet', topics: TOPICS, ...msgs, ...extra });
const failedChecks = (result) => result.checks.filter((c) => !c.ok).map((c) => c.name);

test('canonicalize sorts keys recursively and is whitespace free', () => {
  assert.equal(canonicalize({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: 'z' } }), '{"a":{"c":"z","d":[3,{"x":2,"y":1}]},"b":1}');
});

test('equivalent objects hash identically regardless of key order', () => {
  assert.equal(hashCanonical({ a: 1, b: { c: 2, d: 3 } }), hashCanonical({ b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(hashCanonical({ a: 1 }), hashCanonical({ a: 2 }));
});

test('canonicalize rejects values with no stable JSON form', () => {
  assert.throws(() => canonicalize({ a: undefined }), /undefined/);
  assert.throws(() => canonicalize({ a: NaN }), /non-finite/);
  assert.throws(() => canonicalize([1, undefined]), /undefined/);
});

test('hashToBytes32 converts sha256 hashes and rejects malformed input', () => {
  assert.match(hashToBytes32(hashCanonical({ a: 1 })), /^0x[0-9a-f]{64}$/);
  assert.throws(() => hashToBytes32('sha256:zz'), /invalid/);
});

test('valid run builds a COMPLETED bundle with every agent attested', () => {
  const bundle = build(fullPipeline());
  assert.equal(bundle.schema, EVIDENCE_SCHEMA);
  assert.equal(bundle.status, 'COMPLETED');
  assert.equal(bundle.failure, null);
  assert.equal(bundle.agents.length, 5);
  assert.ok(bundle.agents.every((a) => a.status === 'ATTESTED'));
  assert.equal(bundle.result.riskScore, 78);
  assert.equal(bundle.result.scoreConsistent, true);
  assert.equal(bundle.timing.durationMs, 39000);
  assert.equal(bundle.trigger.sequenceNumber, 10);
  assert.equal(bundle.result.report.sequenceNumber, 30);
  const risk = bundle.agents.find((a) => a.role === 'RiskScore');
  assert.deepEqual(risk.inputs.map((i) => i.agentId).sort(), ['liquidity-01', 'sentiment-01', 'wallet-analyst-01']);
});

test('bundle and bundleHash are deterministic regardless of message order', () => {
  const msgs = fullPipeline();
  const a = build(msgs);
  const b = build({
    taskMessages: [...msgs.taskMessages].reverse(),
    attestationMessages: [...msgs.attestationMessages].reverse(),
    reportMessages: [...msgs.reportMessages].reverse()
  });
  assert.equal(a.bundleHash, b.bundleHash);
  assert.equal(canonicalize(a), canonicalize(b));
});

test('verification passes for a valid bundle against HCS', async () => {
  const msgs = fullPipeline();
  const result = await verifyEvidenceBundle(build(msgs), { fetchMessage: fetcherFor(msgs) });
  assert.equal(result.ok, true, failedChecks(result).join(', '));
  assert.ok(result.checks.length > 20);
});

test('legacy (pre-ETHGlobal) attestation hashes are still accepted', async () => {
  const msgs = fullPipeline({ legacy: true });
  const bundle = build(msgs);
  assert.equal(bundle.status, 'COMPLETED');
  assert.ok(bundle.agents.every((a) => a.attestation.hashAlgorithm === 'sha256-json-legacy'));
  const result = await verifyEvidenceBundle(bundle, { fetchMessage: fetcherFor(msgs) });
  assert.equal(result.ok, true, failedChecks(result).join(', '));
});

test('tampered bundle fields fail the bundleHash check', async () => {
  const msgs = fullPipeline();
  const bundle = build(msgs);
  bundle.result.riskScore = 5;
  const result = await verifyEvidenceBundle(bundle, { fetchMessage: fetcherFor(msgs) });
  assert.equal(result.ok, false);
  assert.ok(failedChecks(result).includes('bundleHash'));
});

test('tampering with a bundle and re-hashing it is still caught by the HCS comparison', async () => {
  const msgs = fullPipeline();
  const bundle = build(msgs);
  // Attacker rewrites the recorded attestation hash and recomputes bundleHash to look self-consistent.
  const forged = JSON.parse(JSON.stringify(bundle));
  forged.agents.find((a) => a.agentId === 'wallet-analyst-01').attestation.outputHash = hashCanonical({ forged: true });
  const { bundleHash, ...body } = forged;
  forged.bundleHash = hashCanonical(body);
  const result = await verifyEvidenceBundle(forged, { fetchMessage: fetcherFor(msgs) });
  assert.equal(result.ok, false);
  assert.ok(failedChecks(result).some((n) => n.includes('wallet-analyst-01') && n.endsWith('outputHash')));
});

test('HCS content that differs from the recorded message hash is detected', async () => {
  const msgs = fullPipeline();
  const bundle = build(msgs);
  const altered = fullPipeline();
  altered.reportMessages[0].message.payload.summary = 'rewritten after the fact';
  const result = await verifyEvidenceBundle(bundle, { fetchMessage: fetcherFor(altered) });
  assert.equal(result.ok, false);
  assert.ok(failedChecks(result).includes('report:messageHash'));
});

test('attestation whose summary was altered on-chain is rejected when building', () => {
  const msgs = fullPipeline();
  msgs.attestationMessages[2].message.payload.outputSummary.liquidityScore = 99;
  const bundle = build(msgs);
  assert.equal(bundle.status, 'INCOMPLETE');
  assert.equal(bundle.failure.code, 'MISSING_ATTESTATIONS');
  assert.deepEqual(bundle.failure.missingAgents, ['liquidity-01']);
  assert.match(bundle.anomalies.rejectedAttestations[0].reason, /outputHash/);
});

test('missing attestation produces an INCOMPLETE bundle naming the missing agent', async () => {
  const msgs = fullPipeline();
  msgs.attestationMessages = msgs.attestationMessages.filter((m) => m.message.payload.agentId !== 'sentiment-01');
  const bundle = build(msgs);
  assert.equal(bundle.status, 'INCOMPLETE');
  assert.deepEqual(bundle.failure.missingAgents, ['sentiment-01']);
  const result = await verifyEvidenceBundle(bundle, { fetchMessage: fetcherFor(msgs) });
  assert.equal(result.ok, true);
});

test('a COMPLETED claim with a missing attestation fails verification', async () => {
  const msgs = fullPipeline();
  const bundle = build(msgs);
  const forged = JSON.parse(JSON.stringify(bundle));
  forged.agents[1].status = 'MISSING';
  forged.agents[1].attestation = null;
  const { bundleHash, ...body } = forged;
  forged.bundleHash = hashCanonical(body);
  const result = await verifyEvidenceBundle(forged, { fetchMessage: fetcherFor(msgs) });
  assert.equal(result.ok, false);
  assert.ok(failedChecks(result).includes('status:consistent') || failedChecks(result).includes('agent:sentiment-01:attested'));
});

test('attestations for another pipeline or from the wrong sender are not counted', () => {
  const msgs = fullPipeline();
  msgs.attestationMessages = msgs.attestationMessages.filter((m) => m.message.payload.agentId !== 'liquidity-01');
  msgs.attestationMessages.push(attestation(40, 23000, 'liquidity-01', { pipelineId: 'pipeline-other' }));
  msgs.attestationMessages.push(attestation(41, 23500, 'liquidity-01', { senderId: 'attacker-01' }));
  msgs.attestationMessages.push(attestation(42, 23600, 'liquidity-01', { stageIndex: 2 }));
  const bundle = build(msgs);
  assert.equal(bundle.status, 'INCOMPLETE');
  assert.deepEqual(bundle.anomalies.rejectedAttestations.map((r) => r.sequenceNumber), [41, 42]);
});

test('duplicate attestations are idempotent: the earliest valid one wins and duplicates are counted', () => {
  const msgs = fullPipeline();
  const first = build(msgs);
  msgs.attestationMessages.push(attestation(50, 25000, 'sentiment-01'));
  const second = build(msgs);
  assert.equal(second.anomalies.duplicateAttestations, 1);
  assert.equal(second.agents.find((a) => a.agentId === 'sentiment-01').attestation.sequenceNumber, 21);
  assert.equal(second.status, 'COMPLETED');
  assert.equal(first.agents.find((a) => a.agentId === 'sentiment-01').attestation.outputHash, second.agents.find((a) => a.agentId === 'sentiment-01').attestation.outputHash);
});

test('risk score mismatch between attestation and report yields FAILED', () => {
  const bundle = build(fullPipeline({ reportRiskScore: 12 }));
  assert.equal(bundle.status, 'FAILED');
  assert.equal(bundle.failure.code, 'RISK_SCORE_MISMATCH');
});

test('missing report yields INCOMPLETE', () => {
  const msgs = fullPipeline();
  msgs.reportMessages = [];
  const bundle = build(msgs);
  assert.equal(bundle.status, 'INCOMPLETE');
  assert.equal(bundle.failure.code, 'MISSING_REPORT');
});

test('unknown pipeline id cannot be built', () => {
  assert.throws(() => buildEvidenceBundle({ pipelineId: 'nope', topics: TOPICS, ...fullPipeline() }), /No PIPELINE_BLUEPRINT/);
});

test('Mirror Node outage is reported as MIRROR_UNAVAILABLE, not as a pass', async () => {
  const msgs = fullPipeline();
  const result = await verifyEvidenceBundle(build(msgs), { fetchMessage: fetcherFor(msgs, { fail: true }) });
  assert.equal(result.ok, false);
  assert.ok(result.checks.some((c) => !c.ok && c.detail.includes('MIRROR_UNAVAILABLE')));
});

test('a message missing from HCS fails verification', async () => {
  const msgs = fullPipeline();
  const bundle = build(msgs);
  const trimmed = fullPipeline();
  trimmed.attestationMessages = trimmed.attestationMessages.filter((m) => m.sequenceNumber !== 22);
  const result = await verifyEvidenceBundle(bundle, { fetchMessage: fetcherFor(trimmed) });
  assert.equal(result.ok, false);
  assert.ok(failedChecks(result).includes('agent:liquidity-01:exists'));
});

test('compact evidence fits in one HCS message and binds to the bundle hash', async () => {
  const msgs = fullPipeline();
  const bundle = build(msgs);
  const ref = toCompactEvidence(bundle, { artifactPath: `artifacts/runs/${PIPELINE_ID}/evidence.json` });
  assert.ok(JSON.stringify(ref).length < 5800);
  assert.equal(ref.bundleHash, bundle.bundleHash);
  assert.equal(ref.attestations.length, 5);
  const ok = await verifyEvidenceBundle(bundle, { fetchMessage: fetcherFor(msgs), compactRef: ref });
  assert.equal(ok.ok, true);
  const bad = await verifyEvidenceBundle(bundle, { fetchMessage: fetcherFor(msgs), compactRef: { ...ref, bundleHash: 'sha256:00' } });
  assert.equal(bad.ok, false);
});

test('failed-task evidence records the PIPELINE_FAILED reason and verifies', async () => {
  const taskMessages = [
    wrap(10, 0, 'TASK_BUNDLE', 'watcher-01', { taskId: TASK_ID, triggerType: 'HTS_TOKEN_CREATED', triggerData: { tokenId: '0.0.9000' }, requiredOutputType: 'HCSPublication' }),
    wrap(11, 3000, 'PIPELINE_FAILED', 'plumber-01', { taskId: TASK_ID, reason: 'No valid pipeline found within budget and type constraints' })
  ];
  const bundle = buildFailedTaskEvidence({ taskId: TASK_ID, topics: TOPICS, taskMessages });
  assert.equal(bundle.status, 'FAILED');
  assert.equal(bundle.failure.code, 'PIPELINE_FAILED');
  const result = await verifyEvidenceBundle(bundle, { fetchMessage: fetcherFor({ taskMessages, attestationMessages: [], reportMessages: [] }) });
  assert.equal(result.ok, true, failedChecks(result).join(', '));
});

test('checkAttestationHash rejects missing hashes and wrong algorithm claims', () => {
  assert.equal(checkAttestationHash({ outputSummary: { a: 1 } }).ok, false);
  assert.equal(checkAttestationHash({ outputSummary: { a: 1 }, outputHash: 'sha256:00' }).ok, false);
  assert.equal(checkAttestationHash(null).ok, false);
});
