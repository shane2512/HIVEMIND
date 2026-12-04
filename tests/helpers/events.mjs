// TEST-ONLY helpers. These build synthetic HCS event objects for unit tests.
// They are never used by agents, scripts or the demo flow.
let seqCounter = 0;

export function resetSeq() {
  seqCounter = 0;
}

export function consensusTs(ms) {
  const sec = Math.floor(ms / 1000);
  const nanos = String((ms % 1000) * 1_000_000).padStart(9, '0');
  return `${sec}.${nanos}`;
}

export function evt(messageType, senderId, payload, { atMs, payer = '0.0.1001', seq } = {}) {
  seqCounter += 1;
  const sequenceNumber = seq === undefined ? seqCounter : seq;
  const at = atMs === undefined ? Date.UTC(2026, 0, 1, 0, 0, sequenceNumber) : atMs;
  return {
    sequenceNumber,
    consensusTimestamp: consensusTs(at),
    payerAccountId: payer,
    message: {
      ucpVersion: '1.0',
      messageType,
      senderId,
      timestamp: new Date(at).toISOString(),
      payload
    }
  };
}

export const ADMIN = '0.0.1001';

export function registerPayload(agentId, walletId, atMs, extra = {}) {
  return {
    agentId,
    name: agentId,
    description: 'test agent',
    walletId,
    tokenId: '0.0.5000',
    agentType: 'WORKER',
    inputType: 'TokenId',
    outputType: 'LiquidityReport',
    pricePerTask: '0.002',
    version: 1,
    challenge: {
      nonce: `nonce-${agentId}`,
      issuedAt: new Date(atMs).toISOString(),
      expiresAt: new Date(atMs + 600_000).toISOString()
    },
    ownershipProof: { algorithm: 'ed25519', signature: 'REQUIRED_FOR_PRODUCTION' },
    claim: { status: 'pending_claim', claimRef: `claim-${agentId}` },
    ...extra
  };
}

export function claimedPayload(agentId, walletId, extra = {}) {
  return {
    agentId,
    walletId,
    claimRef: `claim-${agentId}`,
    claimedBy: { ownerId: 'owner-1', verificationMethod: 'wallet-signature' },
    status: 'claimed',
    claimedAt: '2026-01-01T00:00:00.000Z',
    ...extra
  };
}

export function heartbeatPayload(agentId, walletId, ttlSec = 300, extra = {}) {
  return {
    agentId,
    walletId,
    status: 'active',
    lease: { ttlSec, activeUntil: 'ignored-by-reducer' },
    runtime: { version: '1.0.0', network: 'hedera-testnet' },
    ...extra
  };
}

export function manifestPayload(agentId, walletId, extra = {}) {
  return {
    agentId,
    agentType: 'WORKER',
    inputType: 'TokenId',
    outputType: 'LiquidityReport',
    description: 'test manifest',
    pricePerTask: '0.002',
    tokenId: '0.0.5000',
    walletId,
    version: 1,
    ...extra
  };
}

export function revokedPayload(agentId, walletId, reason = 'manual-revocation', extra = {}) {
  return { agentId, walletId, status: 'revoked', reason, effectiveAt: '2026-01-01T00:00:00.000Z', ...extra };
}

// Registers, claims, heartbeats and publishes a manifest for one agent. Returns events in order.
export function healthyAgent(agentId, walletId, t0) {
  return [
    evt('AGENT_REGISTER', agentId, registerPayload(agentId, walletId, t0), { atMs: t0, payer: walletId }),
    evt('AGENT_CLAIMED', ADMIN, claimedPayload(agentId, walletId), { atMs: t0 + 1000, payer: ADMIN }),
    evt('AGENT_HEARTBEAT', agentId, heartbeatPayload(agentId, walletId), { atMs: t0 + 2000, payer: walletId }),
    evt('AGENT_MANIFEST', agentId, manifestPayload(agentId, walletId), { atMs: t0 + 3000, payer: walletId })
  ];
}
