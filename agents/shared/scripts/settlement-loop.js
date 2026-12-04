require('dotenv').config();
const path = require('path');
const { readTopicMessages, readTopicMessagesRange, readTopicMessageAt } = require('./hcs-read');
const { publishToHCS } = require('./hcs-publish');
const { readState, writeState, sleep, toSequence } = require('./phase4-utils');
const { buildEvidence } = require('./evidence-service');
const { createEscrowClient, toAddress } = require('../escrow-client');
const { startHeartbeat } = require('./heartbeat');
const { loadModule } = require('../core-loader');
const { fundPipeline, settlePipeline, newState } = require('./settlement-engine');

const AGENT_ID = 'settlement-01';

function buildDeps({ escrow, evidenceCore }) {
  const attTopic = process.env.HCS_ATTESTATION_TOPIC;
  const timeoutSec = Number(process.env.ESCROW_TIMEOUT_SECONDS || 600);
  const hasNft = Boolean(process.env.PIPELINE_NFT_TOKEN_ID);
  return {
    escrow,
    nowMs: () => Date.now(),
    plumberId: 'plumber-01',
    plumberWallet: process.env.PLUMBER_WALLET_ID || process.env.HEDERA_OPERATOR_ID,
    softDeadlineSec: Number(process.env.SETTLEMENT_SOFT_DEADLINE_SEC || Math.max(60, Math.floor(timeoutSec * 0.6))),
    reputationThreshold: Number(process.env.PLUMBER_NFT_MINT_THRESHOLD || 10),
    mintNft: hasNft ? (pipelineId, metadata) => require('./mint-pipeline-nft').mintPipelineNft(pipelineId, metadata) : null,
    buildEvidence: (pipelineId) => buildEvidence(pipelineId),
    verifyBundle: (bundle) => evidenceCore.verifyEvidenceBundle(bundle, { fetchMessage: (topicId, seq) => readTopicMessageAt(topicId, seq) }),
    publishRecord: (record) => publishToHCS(attTopic, {
      ucpVersion: '1.0',
      messageType: 'SETTLEMENT_RECORD',
      senderId: AGENT_ID,
      timestamp: new Date().toISOString(),
      payload: record
    })
  };
}

async function startSettlementLoop(custom = {}) {
  const taskTopic = process.env.HCS_TASK_TOPIC;
  if (!taskTopic || !process.env.HCS_ATTESTATION_TOPIC) throw new Error('HCS_TASK_TOPIC and HCS_ATTESTATION_TOPIC are required');
  if (!process.env.PIPE_ESCROW_ADDRESS) throw new Error('PIPE_ESCROW_ADDRESS is required (npm run deploy:escrow)');

  const stateFile = custom.stateFile || path.join(process.cwd(), '.state', 'settlement-state.json');
  const pollMs = Number(process.env.SETTLEMENT_POLL_INTERVAL_MS || 6000);
  const reconnectMs = Number(process.env.SETTLEMENT_RECONNECT_DELAY_MS || 15000);
  const processBacklog = String(process.env.SETTLEMENT_PROCESS_BACKLOG || 'false').toLowerCase() === 'true';

  const escrow = createEscrowClient();
  const verifier = await escrow.getVerifier();
  const signer = require('../evm-client').getWallet().address;
  if (verifier.toLowerCase() !== signer.toLowerCase()) {
    throw new Error(`HEDERA_EVM_PRIVATE_KEY (${signer}) is not the escrow verifier (${verifier}); releases would revert`);
  }

  const evidenceCore = await loadModule('evidence');
  const deps = buildDeps({ escrow, evidenceCore });
  const state = readState(stateFile, { ...newState(), initializedAt: null, lastTaskSequence: 0 });

  if (!state.initializedAt) {
    if (!processBacklog) {
      const latest = await readTopicMessages(taskTopic, { limit: 20 });
      state.lastTaskSequence = latest.reduce((max, m) => Math.max(max, toSequence(m)), 0);
    }
    state.initializedAt = new Date().toISOString();
    writeState(stateFile, state);
  }

  startHeartbeat({ agentId: AGENT_ID });
  console.log(`[${AGENT_ID}] escrow=${escrow.address} verifier=${verifier} softDeadline=${deps.softDeadlineSec}s`);

  while (true) {
    try {
      const fresh = await readTopicMessagesRange(taskTopic, { afterSequence: state.lastTaskSequence, maxMessages: 1000 });
      for (const msg of fresh) {
        state.lastTaskSequence = Math.max(state.lastTaskSequence, toSequence(msg));
        if (!msg.message || msg.message.messageType !== 'PIPELINE_BLUEPRINT') continue;
        try {
          const out = await fundPipeline({ deps, state, blueprint: msg.message.payload });
          console.log(`[${AGENT_ID}] fund ${msg.message.payload.pipelineId}: ${out.action}${out.txHash ? ` tx=${out.txHash}` : ''}`);
        } catch (err) {
          console.error(`[${AGENT_ID}] fund failed for ${msg.message.payload.pipelineId}: ${err.message}`);
        }
      }

      for (const pipelineId of Object.keys(state.funded)) {
        if (state.finalized[pipelineId]) continue;
        try {
          const out = await settlePipeline({ deps, state, pipelineId });
          if (!['skip', 'waiting', 'retry'].includes(out.action)) {
            console.log(`[${AGENT_ID}] ${pipelineId}: ${out.action}${out.reason ? ` (${out.reason})` : ''}`);
          }
        } catch (err) {
          console.error(`[${AGENT_ID}] settle failed for ${pipelineId}: ${err.message}`);
        }
      }

      writeState(stateFile, state);
      await sleep(pollMs);
    } catch (err) {
      console.error(`[${AGENT_ID}] Error: ${err.message}`);
      await sleep(reconnectMs);
    }
  }
}

if (require.main === module) {
  startSettlementLoop().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { startSettlementLoop, buildDeps, toAddress };
