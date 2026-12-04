require('dotenv').config();

function getMirrorNodeUrl() {
  return String(process.env.MIRROR_NODE_URL || process.env.VITE_MIRROR_NODE_URL || 'https://testnet.mirrornode.hedera.com').replace(/\/$/, '');
}

function decodeMirrorMessage(base64) {
  try {
    return JSON.parse(Buffer.from(base64, 'base64').toString('utf8'));
  } catch (_) {
    return Buffer.from(base64, 'base64').toString('utf8');
  }
}

function chunkKey(rawMsg) {
  const info = rawMsg && rawMsg.chunk_info && rawMsg.chunk_info.initial_transaction_id;
  if (!info) {
    return null;
  }
  return `${info.account_id}|${info.transaction_valid_start}|${info.nonce || 0}|${info.scheduled ? 1 : 0}`;
}

function decodeRawMirrorMessages(rawMessages) {
  const asc = [...rawMessages].sort((a, b) => Number(a.sequence_number || 0) - Number(b.sequence_number || 0));
  const chunks = new Map();
  const decoded = [];

  for (const msg of asc) {
    const chunkInfo = msg.chunk_info;
    const total = Number(chunkInfo && chunkInfo.total ? chunkInfo.total : 1);
    if (total <= 1) {
      decoded.push({
        consensusTimestamp: msg.consensus_timestamp,
        sequenceNumber: msg.sequence_number,
        runningHash: msg.running_hash,
        payerAccountId: msg.payer_account_id || null,
        message: decodeMirrorMessage(msg.message)
      });
      continue;
    }

    const key = chunkKey(msg);
    if (!key) {
      decoded.push({
        consensusTimestamp: msg.consensus_timestamp,
        sequenceNumber: msg.sequence_number,
        runningHash: msg.running_hash,
        payerAccountId: msg.payer_account_id || null,
        message: decodeMirrorMessage(msg.message)
      });
      continue;
    }

    if (!chunks.has(key)) {
      chunks.set(key, {
        total,
        parts: new Map(),
        lastConsensusTimestamp: msg.consensus_timestamp,
        lastSequenceNumber: Number(msg.sequence_number || 0),
        lastRunningHash: msg.running_hash,
        payerAccountId: msg.payer_account_id || null
      });
    }

    const entry = chunks.get(key);
    entry.parts.set(Number(chunkInfo.number || 1), msg.message);
    if (Number(msg.sequence_number || 0) >= entry.lastSequenceNumber) {
      entry.lastConsensusTimestamp = msg.consensus_timestamp;
      entry.lastSequenceNumber = Number(msg.sequence_number || 0);
      entry.lastRunningHash = msg.running_hash;
    }

    if (entry.parts.size === entry.total) {
      const buffers = [];
      for (let i = 1; i <= entry.total; i += 1) {
        const part = entry.parts.get(i);
        if (!part) {
          break;
        }
        buffers.push(Buffer.from(part, 'base64'));
      }

      const full = Buffer.concat(buffers).toString('utf8');
      let parsed;
      try {
        parsed = JSON.parse(full);
      } catch (_) {
        parsed = full;
      }

      decoded.push({
        consensusTimestamp: entry.lastConsensusTimestamp,
        sequenceNumber: entry.lastSequenceNumber,
        runningHash: entry.lastRunningHash,
        payerAccountId: entry.payerAccountId || null,
        message: parsed
      });
      chunks.delete(key);
    }
  }

  decoded.sort((a, b) => Number(b.sequenceNumber || 0) - Number(a.sequenceNumber || 0));
  return decoded;
}

const MIRROR_TIMEOUT_MS = Number(process.env.MIRROR_REQUEST_TIMEOUT_MS || 15000);
const MIRROR_PAGE_LIMIT = 100;

async function fetchMirrorJson(url, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MIRROR_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Mirror Node request failed (${res.status}): ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Latest `limit` messages, newest first (original behaviour, unchanged signature).
async function readTopicMessages(topicId, { limit = 10, fromTimestamp } = {}) {
  const base = getMirrorNodeUrl();
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  params.set('order', 'desc');
  if (fromTimestamp) {
    params.set('timestamp', `gte:${fromTimestamp}`);
  }

  const url = `${base}/api/v1/topics/${topicId}/messages?${params.toString()}`;
  const data = await fetchMirrorJson(url);
  return decodeRawMirrorMessages(data.messages || []);
}

// Reads every message with sequenceNumber in (afterSequence, upToSequence], following Mirror Node pagination.
// Bounded by maxMessages so a huge topic can never cause unbounded polling. Returns ascending order.
async function readTopicMessagesRange(topicId, options = {}) {
  const afterSequence = Number(options.afterSequence || 0);
  const upToSequence = options.upToSequence === undefined ? null : Number(options.upToSequence);
  const maxMessages = Number(options.maxMessages || 5000);
  const fetchImpl = options.fetchImpl || fetch;
  const base = getMirrorNodeUrl();

  const params = new URLSearchParams();
  params.set('limit', String(MIRROR_PAGE_LIMIT));
  params.set('order', 'asc');
  // The Mirror Node rejects `sequencenumber=gt:0` with HTTP 400 (sequence numbers start at 1), so omit the filter for the first read.
  if (afterSequence > 0) {
    params.append('sequencenumber', `gt:${afterSequence}`);
  }
  if (upToSequence !== null) {
    params.append('sequencenumber', `lte:${upToSequence}`);
  }

  let url = `${base}/api/v1/topics/${topicId}/messages?${params.toString()}`;
  const raw = [];
  let pages = 0;
  const maxPages = Math.ceil(maxMessages / MIRROR_PAGE_LIMIT) + 1;

  while (url && raw.length < maxMessages && pages < maxPages) {
    const data = await fetchMirrorJson(url, fetchImpl);
    raw.push(...(data.messages || []));
    pages += 1;
    const next = data.links && data.links.next;
    url = next ? `${base}${next}` : null;
  }

  const decoded = decodeRawMirrorMessages(raw);
  decoded.sort((a, b) => Number(a.sequenceNumber || 0) - Number(b.sequenceNumber || 0));
  return decoded;
}

// Reads a message that may have been chunked by the SDK. `sequenceNumber` is the last chunk's sequence.
// Looks back `lookback` sequences so earlier chunks are included, then returns the reassembled message.
async function readTopicMessageAt(topicId, sequenceNumber, { lookback = 30, fetchImpl } = {}) {
  const seq = Number(sequenceNumber);
  const window = await readTopicMessagesRange(topicId, {
    afterSequence: Math.max(0, seq - lookback - 1),
    upToSequence: seq,
    maxMessages: lookback + 5,
    fetchImpl
  });
  return window.find((m) => Number(m.sequenceNumber) === seq) || null;
}

if (require.main === module) {
  (async () => {
    try {
      const args = process.argv.slice(2);
      const topicIdx = args.indexOf('--topic');
      const limitIdx = args.indexOf('--limit');
      const fromIdx = args.indexOf('--from-timestamp');

      if (topicIdx === -1 || !args[topicIdx + 1]) {
        console.error('Usage: node hcs-read.js --topic TOPIC_ID [--limit 10] [--from-timestamp 1234567890.123456789]');
        process.exit(1);
      }

      const topicId = args[topicIdx + 1];
      const limit = limitIdx !== -1 ? Number(args[limitIdx + 1]) : 10;
      if (!Number.isFinite(limit) || limit <= 0) {
        throw new Error('Invalid --limit value');
      }

      const fromTimestamp = fromIdx !== -1 ? args[fromIdx + 1] : undefined;
      const messages = await readTopicMessages(topicId, { limit, fromTimestamp });

      console.log(JSON.stringify(messages, null, 2));
      process.exit(0);
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  })();
}

module.exports = {
  readTopicMessages,
  readTopicMessagesRange,
  readTopicMessageAt,
  decodeRawMirrorMessages
};
