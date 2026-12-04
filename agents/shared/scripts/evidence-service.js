require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { readTopicMessages, readTopicMessagesRange, readTopicMessageAt } = require('./hcs-read');
const { publishToHCS } = require('./hcs-publish');
const { loadModule } = require('../core-loader');

function topicsFromEnv() {
  const topics = {
    task: process.env.HCS_TASK_TOPIC,
    attestation: process.env.HCS_ATTESTATION_TOPIC,
    report: process.env.HCS_REPORT_TOPIC
  };
  for (const [name, value] of Object.entries(topics)) {
    if (!value) throw new Error(`HCS ${name} topic is not set in .env`);
  }
  return topics;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Reads the most recent `window` messages of a topic, ascending. Bounded so polling can never run away.
async function readRecent(topicId, window) {
  const latest = await readTopicMessages(topicId, { limit: 1 });
  const lastSeq = latest.length ? Number(latest[0].sequenceNumber) : 0;
  return readTopicMessagesRange(topicId, { afterSequence: Math.max(0, lastSeq - window), maxMessages: window + 10 });
}

async function fetchPipelineMessages({ window = Number(process.env.EVIDENCE_READ_WINDOW || 600) } = {}) {
  const topics = topicsFromEnv();
  const [taskMessages, attestationMessages, reportMessages] = await Promise.all([
    readRecent(topics.task, window),
    readRecent(topics.attestation, window),
    readRecent(topics.report, window)
  ]);
  return { topics, taskMessages, attestationMessages, reportMessages };
}

async function buildEvidence(pipelineId, options = {}) {
  const evidence = await loadModule('evidence');
  const data = await fetchPipelineMessages(options);
  return evidence.buildEvidenceBundle({
    pipelineId,
    network: String(process.env.HEDERA_NETWORK || 'testnet').toLowerCase(),
    ...data
  });
}

// Mirror Node indexing lags consensus by a few seconds, so retry (bounded) until the bundle is COMPLETED.
async function buildEvidenceWhenReady(pipelineId, { attempts = 8, delayMs = 3000, ...options } = {}) {
  let last = null;
  let lastError = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      last = await buildEvidence(pipelineId, options);
      if (last.status === 'COMPLETED' || last.status === 'FAILED') return last;
    } catch (err) {
      lastError = err;
    }
    if (i < attempts - 1) await sleep(delayMs);
  }
  if (last) return last;
  throw lastError || new Error(`Could not build evidence for ${pipelineId}`);
}

function artifactPathFor(pipelineId, baseDir = 'artifacts/runs') {
  const safe = String(pipelineId).replace(/[^a-zA-Z0-9._-]/g, '_');
  return path.join(baseDir, safe, 'evidence.json');
}

function writeEvidenceArtifact(bundle, baseDir = 'artifacts/runs') {
  const rel = artifactPathFor(bundle.pipelineId, baseDir);
  const abs = path.resolve(process.cwd(), rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
  return rel.split(path.sep).join('/');
}

// Publishes the compact reference once. Re-running (retries, restarts) finds the existing message and does nothing.
async function publishEvidenceRef(bundle, { senderId = 'report-publisher-01', artifactPath } = {}) {
  const evidence = await loadModule('evidence');
  const topics = topicsFromEnv();
  const recent = await readRecent(topics.attestation, Number(process.env.EVIDENCE_READ_WINDOW || 600));
  const existing = recent.find((m) => m.message && m.message.messageType === 'EVIDENCE_BUNDLE'
    && m.message.payload && m.message.payload.pipelineId === bundle.pipelineId
    && m.message.payload.bundleHash === bundle.bundleHash);
  if (existing) {
    return { skipped: true, sequenceNumber: Number(existing.sequenceNumber) };
  }

  const message = {
    ucpVersion: '1.0',
    messageType: 'EVIDENCE_BUNDLE',
    senderId,
    timestamp: new Date().toISOString(),
    payload: evidence.toCompactEvidence(bundle, { artifactPath })
  };
  const receipt = await publishToHCS(topics.attestation, message);
  return { skipped: false, sequenceNumber: Number(receipt.topicSequenceNumber) };
}

async function verifyEvidenceFile(file, { compactRef = null } = {}) {
  const evidence = await loadModule('evidence');
  const bundle = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), file), 'utf8'));
  const result = await evidence.verifyEvidenceBundle(bundle, {
    fetchMessage: (topicId, seq) => readTopicMessageAt(topicId, seq),
    compactRef
  });
  return { bundle, result };
}

function hashscanTopicUrl(topicId, network = process.env.HEDERA_NETWORK || 'testnet') {
  return `https://hashscan.io/${String(network).toLowerCase()}/topic/${topicId}`;
}

module.exports = {
  topicsFromEnv,
  fetchPipelineMessages,
  buildEvidence,
  buildEvidenceWhenReady,
  artifactPathFor,
  writeEvidenceArtifact,
  publishEvidenceRef,
  verifyEvidenceFile,
  hashscanTopicUrl
};
