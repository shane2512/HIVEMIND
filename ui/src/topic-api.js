const DEFAULT_MIRROR = 'https://testnet.mirrornode.hedera.com';

export function getMirrorBase() {
  if (import.meta.env.DEV) {
    return '/mirror';
  }
  return (import.meta.env.VITE_MIRROR_NODE_URL || DEFAULT_MIRROR).replace(/\/$/, '');
}

function decodeMessagePayload(value) {
  const raw = String(value || '');
  const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);

  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function decodeMessagePayloadBytes(value) {
  const raw = String(value || '');
  const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

function concatUint8Arrays(arrays) {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;

  for (const arr of arrays) {
    merged.set(arr, offset);
    offset += arr.length;
  }

  return merged;
}

function decodeMirrorMessage(base64) {
  const raw = decodeMessagePayload(base64);
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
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
        sequenceNumber: Number(msg.sequence_number || 0),
        consensusTimestamp: msg.consensus_timestamp,
        payerAccountId: msg.payer_account_id || null,
        message: decodeMirrorMessage(msg.message)
      });
      continue;
    }

    const key = chunkKey(msg);
    if (!key) {
      decoded.push({
        sequenceNumber: Number(msg.sequence_number || 0),
        consensusTimestamp: msg.consensus_timestamp,
        payerAccountId: msg.payer_account_id || null,
        message: decodeMirrorMessage(msg.message)
      });
      continue;
    }

    if (!chunks.has(key)) {
      chunks.set(key, {
        total,
        parts: new Map(),
        lastSequenceNumber: Number(msg.sequence_number || 0),
        lastConsensusTimestamp: msg.consensus_timestamp,
        payerAccountId: msg.payer_account_id || null
      });
    }

    const entry = chunks.get(key);
    entry.parts.set(Number(chunkInfo.number || 1), msg.message);

    const seq = Number(msg.sequence_number || 0);
    if (seq >= entry.lastSequenceNumber) {
      entry.lastSequenceNumber = seq;
      entry.lastConsensusTimestamp = msg.consensus_timestamp;
    }

    if (entry.parts.size !== entry.total) {
      continue;
    }

    const partBytes = [];
    let complete = true;
    for (let i = 1; i <= entry.total; i += 1) {
      const part = entry.parts.get(i);
      if (!part) {
        complete = false;
        break;
      }
      partBytes.push(decodeMessagePayloadBytes(part));
    }

    if (!complete) {
      continue;
    }

    const fullText = new TextDecoder().decode(concatUint8Arrays(partBytes));
    let parsed;
    try {
      parsed = JSON.parse(fullText);
    } catch {
      parsed = fullText;
    }

    decoded.push({
      sequenceNumber: entry.lastSequenceNumber,
      consensusTimestamp: entry.lastConsensusTimestamp,
      payerAccountId: entry.payerAccountId || null,
      message: parsed
    });

    chunks.delete(key);
  }

  decoded.sort((a, b) => Number(b.sequenceNumber || 0) - Number(a.sequenceNumber || 0));
  return decoded;
}

export async function readTopicMessages(topicId, limit = 60) {
  if (!topicId) {
    return [];
  }

  const url = `${getMirrorBase()}/api/v1/topics/${topicId}/messages?limit=${limit}&order=desc`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Mirror request failed ${res.status}`);
  }
  const data = await res.json();

  return decodeRawMirrorMessages(data.messages || []);
}

// Reads messages with sequenceNumber > afterSequence in ascending order, following Mirror Node pagination.
// Used for the registry, where heartbeats would push registrations out of a fixed "latest N" window.
// Bounded by maxMessages. Returns ascending decoded messages.
async function fetchMirrorJson(url, retries = 2) {
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(url);
    if (res.ok) return res.json();
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= retries) throw new Error(`Mirror request failed ${res.status}`);
    await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
  }
}

// The registry holds every heartbeat since launch, so reading it one page after another took tens of seconds on a cold
// load. The sequence range is split into windows of 100 messages that are fetched in parallel, then decoded together
// (so a chunked message that spans two windows is still reassembled). Returns ascending decoded messages.
export async function readTopicSince(topicId, afterSequence = 0, maxMessages = 5000) {
  if (!topicId) {
    return [];
  }
  const base = getMirrorBase();
  const head = await fetchMirrorJson(`${base}/api/v1/topics/${topicId}/messages?limit=1&order=desc`);
  const latest = Number(head.messages && head.messages[0] ? head.messages[0].sequence_number : 0);
  if (latest <= afterSequence) {
    return [];
  }

  const WINDOW = 100;
  const CONCURRENCY = 6;
  const start = Math.max(afterSequence, latest - maxMessages);
  const windows = [];
  for (let from = start; from < latest; from += WINDOW) {
    windows.push([from, Math.min(from + WINDOW, latest)]);
  }

  const raw = [];
  let next = 0;
  const worker = async () => {
    while (next < windows.length) {
      const [from, to] = windows[next];
      next += 1;
      const params = new URLSearchParams();
      params.set('limit', String(WINDOW));
      params.set('order', 'asc');
      // The Mirror Node rejects `sequencenumber=gt:0` with HTTP 400, so omit the lower bound for the first window.
      if (from > 0) params.append('sequencenumber', `gt:${from}`);
      params.append('sequencenumber', `lte:${to}`);
      const data = await fetchMirrorJson(`${base}/api/v1/topics/${topicId}/messages?${params.toString()}`);
      raw.push(...(data.messages || []));
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, windows.length) }, worker));

  const decoded = decodeRawMirrorMessages(raw);
  decoded.sort((a, b) => Number(a.sequenceNumber || 0) - Number(b.sequenceNumber || 0));
  return decoded;
}

// Messages with sequenceNumber in (afterSequence, upToSequence], ascending, chunks reassembled.
export async function readTopicRange(topicId, afterSequence, upToSequence) {
  const base = getMirrorBase();
  const params = new URLSearchParams();
  params.set('limit', '100');
  params.set('order', 'asc');
  if (afterSequence > 0) params.append('sequencenumber', `gt:${afterSequence}`);
  params.append('sequencenumber', `lte:${upToSequence}`);
  let url = `${base}/api/v1/topics/${topicId}/messages?${params.toString()}`;
  const raw = [];
  let pages = 0;
  while (url && pages < 20) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Mirror request failed ${res.status}`);
    const data = await res.json();
    raw.push(...(data.messages || []));
    pages += 1;
    const next = data.links && data.links.next;
    url = next ? `${base}${next}` : null;
  }
  const decoded = decodeRawMirrorMessages(raw);
  decoded.sort((a, b) => Number(a.sequenceNumber || 0) - Number(b.sequenceNumber || 0));
  return decoded;
}

// One message, which may have been chunked: looks back 30 sequences for earlier chunks (same as agents/shared/scripts/hcs-read.js).
export async function readTopicMessageAt(topicId, sequenceNumber, lookback = 30) {
  const seq = Number(sequenceNumber);
  const window = await readTopicRange(topicId, Math.max(0, seq - lookback - 1), seq);
  return window.find((m) => Number(m.sequenceNumber) === seq) || null;
}

// The public HIVE MIND testnet topics. Topic IDs are public, so the deployed site works even when the host has no env vars.
const DEFAULT_TOPICS = {
  registry: '0.0.11730408',
  task: '0.0.11730409',
  attestation: '0.0.11730410',
  report: '0.0.11730412'
};

export function getTopics() {
  return {
    taskTopic: import.meta.env.VITE_HCS_TASK_TOPIC || DEFAULT_TOPICS.task,
    attTopic: import.meta.env.VITE_HCS_ATTESTATION_TOPIC || DEFAULT_TOPICS.attestation,
    reportTopic: import.meta.env.VITE_HCS_REPORT_TOPIC || DEFAULT_TOPICS.report,
    registryTopic: import.meta.env.VITE_HCS_REGISTRY_TOPIC || DEFAULT_TOPICS.registry
  };
}

export function getLifecycleConfig() {
  const admins = String(import.meta.env.VITE_REGISTRY_ADMIN_ACCOUNTS || '0.0.8065270')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    adminAccounts: admins,
    heartbeatMaxAgeSec: Number(import.meta.env.VITE_HEARTBEAT_MAX_AGE_SEC || 600),
    // Without configured admin accounts the dashboard cannot authenticate claims, so it must not pretend to.
    enforcePayer: admins.length > 0
  };
}

export function hashscanBase() {
  return String(import.meta.env.VITE_HASHSCAN_URL || 'https://hashscan.io/testnet').replace(/\/$/, '');
}
