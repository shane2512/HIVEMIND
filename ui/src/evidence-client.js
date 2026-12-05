// Browser-side evidence verification, using only public Hedera data.
// The agents publish a compact EVIDENCE_BUNDLE reference to the attestation topic after each run. From that reference the
// browser rebuilds the full bundle from the Mirror Node with the same code the agents use (agents/shared/core/evidence.mjs),
// checks that the rebuilt bundleHash equals the published one, then re-reads every referenced message and recomputes its hash.
// Nothing is read from the machine that ran the agents, so a run stays verifiable after the agents stop.
import { buildEvidenceBundle, verifyEvidenceBundle } from '@hivemind-core/evidence.mjs';
import { readTopicRange, readTopicMessageAt } from './topic-api';

const LOOKBACK = 31; // covers chunked messages, same window as the agents' reader

const typeOf = (m) => (m && m.message && m.message.messageType) || null;
const payloadOf = (m) => (m && m.message && m.message.payload) || {};

// Newest-first EVIDENCE_BUNDLE references in a list of decoded attestation-topic messages.
export function evidenceRefsFrom(attMsgs) {
  return attMsgs
    .filter((m) => typeOf(m) === 'EVIDENCE_BUNDLE' && payloadOf(m).pipelineId)
    .sort((a, b) => Number(b.sequenceNumber) - Number(a.sequenceNumber));
}

const SETTLEMENT_LABEL = { PARTIAL_TIMEOUT: 'REFUNDED' };

// The settlement records for one pipeline: final status and every on-chain release.
export function settlementFrom(pipelineId, attMsgs) {
  const records = attMsgs
    .filter((m) => typeOf(m) === 'SETTLEMENT_RECORD' && payloadOf(m).pipelineId === pipelineId)
    .sort((a, b) => Number(a.sequenceNumber) - Number(b.sequenceNumber));
  if (!records.length) return null;
  const last = payloadOf(records[records.length - 1]);
  return {
    status: SETTLEMENT_LABEL[last.status] || last.status,
    sequenceNumber: Number(records[records.length - 1].sequenceNumber),
    releases: records.flatMap((r) => payloadOf(r).releases || []).filter((r) => r.txHash)
  };
}

// Rebuilds and verifies one run from its compact HCS reference message.
export async function verifyRun(refMsg, topics) {
  const ref = payloadOf(refMsg);
  const t = { task: topics.taskTopic, attestation: topics.attTopic, report: topics.reportTopic };
  const attSeqs = (ref.attestations || []).map((a) => Number(a.sequenceNumber)).filter(Number.isFinite);
  const taskSeqs = [ref.triggerSequence, ref.blueprintSequence].map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (!taskSeqs.length || !attSeqs.length || !ref.reportSequence) {
    throw new Error(`The evidence reference for ${ref.pipelineId} has no message sequence numbers (status ${ref.status}).`);
  }

  const [taskMessages, attestationMessages, reportMessages] = await Promise.all([
    readTopicRange(t.task, Math.max(0, Math.min(...taskSeqs) - LOOKBACK), Math.max(...taskSeqs)),
    readTopicRange(t.attestation, Math.max(0, Math.min(...attSeqs) - LOOKBACK), Number(refMsg.sequenceNumber)),
    readTopicRange(t.report, Math.max(0, Number(ref.reportSequence) - LOOKBACK), Number(ref.reportSequence))
  ]);

  const bundle = buildEvidenceBundle({ pipelineId: ref.pipelineId, network: 'testnet', topics: t, taskMessages, attestationMessages, reportMessages });
  const result = await verifyEvidenceBundle(bundle, {
    fetchMessage: (topicId, seq) => readTopicMessageAt(topicId, seq),
    compactRef: ref
  });
  const hashMatches = bundle.bundleHash === ref.bundleHash;

  return {
    pipelineId: ref.pipelineId,
    refSequence: Number(refMsg.sequenceNumber),
    refConsensusTimestamp: refMsg.consensusTimestamp,
    publishedHash: ref.bundleHash,
    rebuiltHash: bundle.bundleHash,
    hashMatches,
    ok: result.ok && hashMatches,
    checks: [{ name: 'rebuilt bundleHash equals published', ok: hashMatches, detail: bundle.bundleHash }, ...result.checks],
    bundle
  };
}
