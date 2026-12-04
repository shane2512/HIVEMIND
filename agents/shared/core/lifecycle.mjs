// Agent lifecycle state machine derived from the immutable HCS registry history.
// Pure and browser-safe: no Node-only imports, no network access, no clock access except via options.now.
//
//   AGENT_REGISTER -> AGENT_CLAIMED -> AGENT_HEARTBEAT (repeated) -> AGENT_REVOKED | lease expiry
//
// HCS history cannot be deleted. Deactivation is the latest effective state: a revoke event or an expired lease.

export const LIFECYCLE_MESSAGE_TYPES = [
  'AGENT_REGISTER',
  'AGENT_CLAIMED',
  'AGENT_HEARTBEAT',
  'AGENT_REVOKED',
  'AGENT_MANIFEST'
];

export const AGENT_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  PENDING_CLAIM: 'PENDING_CLAIM',
  AWAITING_HEARTBEAT: 'AWAITING_HEARTBEAT',
  NO_MANIFEST: 'NO_MANIFEST',
  STALE: 'STALE',
  DRAINING: 'DRAINING',
  REVOKED: 'REVOKED'
});

export const DEFAULT_LIFECYCLE_OPTIONS = Object.freeze({
  heartbeatMaxAgeSec: 600,
  maxLeaseTtlSec: 86400,
  // When true, claim/revoke require an authorized payer account and heartbeat/manifest require the agent wallet or an admin.
  enforcePayer: true,
  adminAccounts: []
});

const ACCOUNT_ID = /^\d+\.\d+\.\d+$/;
const AGENT_TYPES = ['WORKER', 'WATCHER', 'COORDINATOR'];

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function toMs(value) {
  if (value === undefined || value === null) return null;
  const n = Date.parse(String(value));
  return Number.isFinite(n) ? n : null;
}

// Mirror Node consensus timestamps look like "1700000000.123456789".
export function consensusToMs(ts) {
  if (!ts) return null;
  const [sec, nanos = '0'] = String(ts).split('.');
  const s = Number(sec);
  if (!Number.isFinite(s)) return null;
  return s * 1000 + Math.floor(Number(nanos.padEnd(9, '0').slice(0, 9)) / 1_000_000);
}

function eventTimeMs(event) {
  const consensus = consensusToMs(event.consensusTimestamp);
  if (consensus !== null) return consensus;
  return toMs(event.message && event.message.timestamp);
}

// Validates the payload of one lifecycle message. Returns { ok, errors }.
export function validateLifecyclePayload(messageType, payload) {
  const errors = [];
  const p = payload && typeof payload === 'object' ? payload : null;
  if (!p) {
    return { ok: false, errors: ['payload must be an object'] };
  }
  if (!isNonEmptyString(p.agentId)) errors.push('agentId is required');
  if (!ACCOUNT_ID.test(String(p.walletId || ''))) errors.push('walletId must be a Hedera account id (0.0.N)');

  if (messageType === 'AGENT_REGISTER') {
    if (!isNonEmptyString(p.inputType)) errors.push('inputType is required');
    if (!isNonEmptyString(p.outputType)) errors.push('outputType is required');
    if (!AGENT_TYPES.includes(String(p.agentType || ''))) errors.push(`agentType must be one of ${AGENT_TYPES.join(', ')}`);
    const price = Number(p.pricePerTask);
    if (!Number.isFinite(price) || price < 0) errors.push('pricePerTask must be a non-negative number');
    const challenge = p.challenge;
    if (!challenge || !isNonEmptyString(challenge.nonce) || toMs(challenge.expiresAt) === null) {
      errors.push('challenge.nonce and challenge.expiresAt are required');
    }
    if (!p.claim || !isNonEmptyString(p.claim.claimRef)) errors.push('claim.claimRef is required');
  } else if (messageType === 'AGENT_CLAIMED') {
    if (!isNonEmptyString(p.claimRef)) errors.push('claimRef is required');
    if (p.status !== 'claimed') errors.push('status must be "claimed"');
  } else if (messageType === 'AGENT_HEARTBEAT') {
    const ttl = Number(p.lease && p.lease.ttlSec);
    if (!Number.isFinite(ttl) || ttl <= 0) errors.push('lease.ttlSec must be a positive number');
    if (!['active', 'draining'].includes(String(p.status || ''))) errors.push('status must be "active" or "draining"');
  } else if (messageType === 'AGENT_REVOKED') {
    if (p.status !== 'revoked') errors.push('status must be "revoked"');
    if (!isNonEmptyString(p.reason)) errors.push('reason is required');
  } else if (messageType === 'AGENT_MANIFEST') {
    if (!AGENT_TYPES.includes(String(p.agentType || ''))) errors.push(`agentType must be one of ${AGENT_TYPES.join(', ')}`);
    if (!isNonEmptyString(p.inputType)) errors.push('inputType is required');
    if (!isNonEmptyString(p.outputType)) errors.push('outputType is required');
    const price = Number(p.pricePerTask);
    if (!Number.isFinite(price) || price < 0) errors.push('pricePerTask must be a non-negative number');
  } else {
    errors.push(`unsupported lifecycle messageType ${messageType}`);
  }

  return { ok: errors.length === 0, errors };
}

function newRecord(agentId) {
  return {
    agentId,
    walletId: null,
    registration: null,
    claimed: false,
    claimSequence: null,
    manifest: null,
    manifestSequence: null,
    lastHeartbeatSequence: null,
    lastHeartbeatAtMs: null,
    leaseUntilMs: null,
    heartbeatStatus: null,
    revoked: false,
    revokedSequence: null,
    revokedReason: null,
    rejected: []
  };
}

function payerAllowed(options, event, allowedAccounts) {
  if (!options.enforcePayer) return true;
  const payer = event.payerAccountId;
  if (!payer) return false;
  return allowedAccounts.includes(payer);
}

// Reduces ordered registry events into effective per-agent state.
// events: [{ sequenceNumber, consensusTimestamp, payerAccountId?, message: UCP envelope }]
// Returns Map<agentId, state>. Rejected events are kept on the record for diagnostics, never applied.
export function reduceLifecycle(events, userOptions = {}) {
  const options = { ...DEFAULT_LIFECYCLE_OPTIONS, ...userOptions };
  const nowMs = options.now !== undefined ? Number(options.now) : Date.now();
  const admins = (options.adminAccounts || []).map(String);
  const records = new Map();

  const ordered = [...events].sort((a, b) => Number(a.sequenceNumber || 0) - Number(b.sequenceNumber || 0));

  const reject = (record, event, reason) => {
    record.rejected.push({
      sequenceNumber: Number(event.sequenceNumber || 0),
      messageType: event.message.messageType,
      reason
    });
  };

  for (const event of ordered) {
    const message = event && event.message;
    if (!message || typeof message !== 'object' || !LIFECYCLE_MESSAGE_TYPES.includes(message.messageType)) continue;
    const payload = message.payload;
    const agentId = payload && payload.agentId;
    if (!isNonEmptyString(agentId)) continue;

    let record = records.get(agentId);
    if (!record) {
      record = newRecord(agentId);
      records.set(agentId, record);
    }

    const check = validateLifecyclePayload(message.messageType, payload);
    if (!check.ok) {
      reject(record, event, `invalid payload: ${check.errors.join('; ')}`);
      continue;
    }

    const seq = Number(event.sequenceNumber || 0);
    const at = eventTimeMs(event);
    const type = message.messageType;

    if (type === 'AGENT_REGISTER') {
      if (record.registration && !record.revoked && record.walletId !== payload.walletId) {
        reject(record, event, 'agentId already registered to a different wallet');
        continue;
      }
      if (!payerAllowed(options, event, [payload.walletId, ...admins])) {
        reject(record, event, 'register payer is not the agent wallet or an admin');
        continue;
      }
      // A fresh registration (including after revocation) restarts the lifecycle and requires a new claim.
      record.walletId = payload.walletId;
      record.registration = {
        sequenceNumber: seq,
        atMs: at,
        claimRef: payload.claim.claimRef,
        challengeExpiresAtMs: toMs(payload.challenge.expiresAt),
        nonce: payload.challenge.nonce,
        ownershipProofPresent: Boolean(payload.ownershipProof && payload.ownershipProof.signature
          && payload.ownershipProof.signature !== 'REQUIRED_FOR_PRODUCTION')
      };
      record.claimed = false;
      record.claimSequence = null;
      record.revoked = false;
      record.revokedSequence = null;
      record.revokedReason = null;
      record.lastHeartbeatSequence = null;
      record.lastHeartbeatAtMs = null;
      record.leaseUntilMs = null;
      record.heartbeatStatus = null;
      record.manifest = null;
      record.manifestSequence = null;
      continue;
    }

    if (!record.registration) {
      reject(record, event, `${type} before AGENT_REGISTER`);
      continue;
    }
    if (payload.walletId !== record.walletId) {
      reject(record, event, 'walletId does not match registration');
      continue;
    }

    if (type === 'AGENT_CLAIMED') {
      if (record.revoked) {
        reject(record, event, 'agent is revoked; re-register first');
        continue;
      }
      if (payload.claimRef !== record.registration.claimRef) {
        reject(record, event, 'claimRef does not match registration');
        continue;
      }
      if (at !== null && at > record.registration.challengeExpiresAtMs) {
        reject(record, event, 'claim arrived after challenge expiry');
        continue;
      }
      if (!payerAllowed(options, event, admins)) {
        reject(record, event, 'claim payer is not a registry admin');
        continue;
      }
      record.claimed = true;
      record.claimSequence = seq;
      continue;
    }

    if (type === 'AGENT_REVOKED') {
      if (!payerAllowed(options, event, [record.walletId, ...admins])) {
        reject(record, event, 'revoke payer is not the agent wallet or an admin');
        continue;
      }
      record.revoked = true;
      record.revokedSequence = seq;
      record.revokedReason = String(payload.reason);
      continue;
    }

    if (record.revoked) {
      reject(record, event, `${type} after revocation`);
      continue;
    }

    if (type === 'AGENT_HEARTBEAT') {
      if (!record.claimed) {
        reject(record, event, 'heartbeat before claim');
        continue;
      }
      if (!payerAllowed(options, event, [record.walletId, ...admins])) {
        reject(record, event, 'heartbeat payer is not the agent wallet or an admin');
        continue;
      }
      if (at === null) {
        reject(record, event, 'heartbeat has no usable timestamp');
        continue;
      }
      const ttlSec = Math.min(Number(payload.lease.ttlSec), options.maxLeaseTtlSec);
      const leaseSec = Math.min(ttlSec, options.heartbeatMaxAgeSec);
      record.lastHeartbeatSequence = seq;
      record.lastHeartbeatAtMs = at;
      record.leaseUntilMs = at + leaseSec * 1000;
      record.heartbeatStatus = payload.status;
      continue;
    }

    if (type === 'AGENT_MANIFEST') {
      if (!record.claimed) {
        reject(record, event, 'manifest before claim');
        continue;
      }
      if (!payerAllowed(options, event, [record.walletId, ...admins])) {
        reject(record, event, 'manifest payer is not the agent wallet or an admin');
        continue;
      }
      record.manifest = {
        agentId,
        agentType: payload.agentType,
        inputType: payload.inputType,
        outputType: payload.outputType,
        pricePerTask: String(payload.pricePerTask),
        description: payload.description || '',
        walletId: payload.walletId,
        version: payload.version || 1,
        lastSeenSequence: seq,
        lastSeenTimestamp: event.consensusTimestamp || null
      };
      record.manifestSequence = seq;
    }
  }

  const states = new Map();
  for (const record of records.values()) {
    if (!record.registration && record.rejected.length === 0) continue;
    states.set(record.agentId, finalizeState(record, nowMs));
  }
  return states;
}

function finalizeState(record, nowMs) {
  let status;
  const reasons = [];
  if (!record.registration) {
    status = AGENT_STATUS.PENDING_CLAIM;
    reasons.push('no valid registration');
  } else if (record.revoked) {
    status = AGENT_STATUS.REVOKED;
    reasons.push(`revoked: ${record.revokedReason}`);
  } else if (!record.claimed) {
    status = AGENT_STATUS.PENDING_CLAIM;
    reasons.push('awaiting claim by registry admin');
  } else if (record.lastHeartbeatAtMs === null) {
    status = AGENT_STATUS.AWAITING_HEARTBEAT;
    reasons.push('no heartbeat received');
  } else if (nowMs > record.leaseUntilMs) {
    status = AGENT_STATUS.STALE;
    reasons.push('heartbeat lease expired');
  } else if (record.heartbeatStatus === 'draining') {
    status = AGENT_STATUS.DRAINING;
    reasons.push('agent reported draining');
  } else if (!record.manifest) {
    status = AGENT_STATUS.NO_MANIFEST;
    reasons.push('no valid manifest');
  } else {
    status = AGENT_STATUS.ACTIVE;
  }

  return {
    agentId: record.agentId,
    walletId: record.walletId,
    status,
    eligible: status === AGENT_STATUS.ACTIVE,
    reasons,
    manifest: record.manifest,
    claimed: record.claimed,
    claimSequence: record.claimSequence,
    registrationSequence: record.registration ? record.registration.sequenceNumber : null,
    ownershipProofPresent: record.registration ? record.registration.ownershipProofPresent : false,
    lastHeartbeatSequence: record.lastHeartbeatSequence,
    lastHeartbeatAtMs: record.lastHeartbeatAtMs,
    leaseUntilMs: record.leaseUntilMs,
    heartbeatAgeSec: record.lastHeartbeatAtMs === null ? null : Math.max(0, Math.round((nowMs - record.lastHeartbeatAtMs) / 1000)),
    revokedSequence: record.revokedSequence,
    revokedReason: record.revokedReason,
    rejected: record.rejected
  };
}

// Manifests the planner may use: only ACTIVE agents. Returns Map<agentId, manifest>.
export function selectEligibleManifests(states) {
  const eligible = new Map();
  for (const state of states.values()) {
    if (state.eligible && state.manifest) {
      eligible.set(state.agentId, state.manifest);
    }
  }
  return eligible;
}

export function summarizeStates(states) {
  const counts = { total: 0 };
  for (const key of Object.values(AGENT_STATUS)) counts[key] = 0;
  for (const state of states.values()) {
    counts.total += 1;
    counts[state.status] += 1;
  }
  return counts;
}
