require('dotenv').config();
const path = require('path');
const { readTopicMessages } = require('./hcs-read');
const { publishToHCS } = require('./hcs-publish');
const {
  sleep,
  readState,
  writeState,
  toSequence,
  getLatestTopicSequence,
  publishTaskAttestation
} = require('./phase4-utils');
const { composeReport } = require('./report-composer');
const { getHederaAgentKitContext } = require('../hedera-agent-kit');
const { startHeartbeat } = require('./heartbeat');
const { buildEvidenceWhenReady, writeEvidenceArtifact, publishEvidenceRef } = require('./evidence-service');

async function startReportPublisherLoop(custom = {}) {
  const attTopic = process.env.HCS_ATTESTATION_TOPIC;
  const reportTopic = process.env.HCS_REPORT_TOPIC;
  const taskTopic = process.env.HCS_TASK_TOPIC;
  if (!attTopic || !reportTopic || !taskTopic) {
    throw new Error('HCS_ATTESTATION_TOPIC, HCS_REPORT_TOPIC, and HCS_TASK_TOPIC are required');
  }

  const stateFile = custom.stateFile || path.join(process.cwd(), '.state', 'report-publisher-state.json');
  const pollIntervalMs = Number(process.env.REPORT_POLL_INTERVAL_MS || 5000);
  const reconnectDelayMs = Number(process.env.REPORT_RECONNECT_DELAY_MS || 10000);
  const readLimit = Number(process.env.REPORT_READ_LIMIT || 220);
  const processBacklog = String(process.env.REPORT_PROCESS_BACKLOG || 'false').toLowerCase() === 'true';

  const state = readState(stateFile, {
    initializedAt: null,
    lastAttSequence: 0,
    processedPipelineIds: []
  });

  startHeartbeat({ agentId: 'report-publisher-01' });

  const hederaKit = await getHederaAgentKitContext();
  if (hederaKit.enabled) {
    console.log(`[report-publisher-01] Hedera Agent Kit v4 ready (${hederaKit.mode}, tools: ${(hederaKit.toolNames || []).join(', ')}, policies: ${(hederaKit.policies || []).join(', ')})`);
  } else {
    console.log(`[report-publisher-01] Hedera Agent Kit unavailable: ${hederaKit.error}`);
  }

  if (!state.initializedAt) {
    if (!processBacklog) {
      state.lastAttSequence = await getLatestTopicSequence(attTopic);
    }
    state.initializedAt = new Date().toISOString();
    writeState(stateFile, state);
  }

  while (true) {
    try {
      const messages = await readTopicMessages(attTopic, { limit: readLimit });
      const asc = [...messages].sort((a, b) => toSequence(a) - toSequence(b));
      const processed = new Set(state.processedPipelineIds);

      for (const msg of asc) {
        const seq = toSequence(msg);
        if (seq <= Number(state.lastAttSequence || 0)) {
          continue;
        }

        if (!msg.message || msg.message.messageType !== 'TASK_ATTESTATION') {
          state.lastAttSequence = Math.max(state.lastAttSequence, seq);
          continue;
        }

        const p = msg.message.payload || {};
        if (p.agentId !== 'risk-scorer-01' || !p.pipelineId) {
          state.lastAttSequence = Math.max(state.lastAttSequence, seq);
          continue;
        }

        if (processed.has(p.pipelineId)) {
          state.lastAttSequence = Math.max(state.lastAttSequence, seq);
          continue;
        }

        const started = Date.now();
        const report = await composeReport(p.pipelineId, p.taskId);
        await publishToHCS(reportTopic, report);

        await publishTaskAttestation({
          agentId: 'report-publisher-01',
          pipelineId: p.pipelineId,
          taskId: p.taskId,
          stageIndex: 2,
          outputSummary: {
            reportId: report.payload.reportId,
            riskScore: report.payload.riskScore,
            riskLabel: report.payload.riskLabel
          },
          executionTimeMs: Date.now() - started
        });

        // Evidence: rebuild the bundle from HCS (waits for Mirror Node indexing), write the artifact and publish the compact reference.
        // allAttestationsVerified now reflects a real hash recomputation instead of a constant.
        let evidence = { status: 'UNAVAILABLE', bundleHash: null, evidenceSequence: null };
        try {
          const bundle = await buildEvidenceWhenReady(p.pipelineId);
          const artifact = writeEvidenceArtifact(bundle);
          evidence = { status: bundle.status, bundleHash: bundle.bundleHash, evidenceSequence: null };
          if (bundle.status === 'COMPLETED') {
            const ref = await publishEvidenceRef(bundle, { artifactPath: artifact });
            evidence.evidenceSequence = ref.sequenceNumber;
          }
        } catch (err) {
          console.error(`[report-publisher-01] Evidence step failed for ${p.pipelineId}: ${err.message}`);
        }

        await publishToHCS(taskTopic, {
          ucpVersion: '1.0',
          messageType: 'PIPELINE_COMPLETE',
          senderId: 'report-publisher-01',
          timestamp: new Date().toISOString(),
          payload: {
            pipelineId: p.pipelineId,
            taskId: p.taskId,
            allAttestationsVerified: evidence.status === 'COMPLETED',
            evidenceStatus: evidence.status,
            evidenceBundleHash: evidence.bundleHash,
            evidenceSequence: evidence.evidenceSequence,
            // Nothing is settled at report time. Settlement is a separate, verified step (SETTLEMENT_RECORD).
            totalPipeSettled: '0.000',
            settlementStatus: 'PENDING',
            nftMinted: false,
            nftMintThreshold: Number(process.env.PLUMBER_NFT_MINT_THRESHOLD || 10)
          }
        });

        console.log(`[report-publisher-01] Published report for ${p.pipelineId}`);
        processed.add(p.pipelineId);
        state.processedPipelineIds = Array.from(processed).slice(-2000);
        state.lastAttSequence = Math.max(state.lastAttSequence, seq);
      }

      writeState(stateFile, state);
      await sleep(pollIntervalMs);
    } catch (err) {
      console.error(`[report-publisher-01] Error: ${err.message}`);
      await sleep(reconnectDelayMs);
    }
  }
}

if (require.main === module) {
  startReportPublisherLoop().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = {
  startReportPublisherLoop
};
