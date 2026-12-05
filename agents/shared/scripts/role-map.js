// Resolves pipeline inputs by ROLE (the stage's outputType) instead of by hardcoded agent id, so any lifecycle-ACTIVE agent that the
// plumber chose for a role (including a third-party agent) is consumed by the risk scorer and the report composer.
// Only attestations that are valid for the pipeline count: the agent must be a blueprint stage, the sender must equal the attesting
// agent, and the first valid attestation per role wins (later duplicates are ignored).

const LEGACY_ROLE_AGENTS = {
  WalletHistory: 'wallet-analyst-01',
  SentimentScore: 'sentiment-01',
  LiquidityReport: 'liquidity-01',
  RiskScore: 'risk-scorer-01'
};

function summariesByRole(stages, attestationMessages) {
  const roleByAgent = new Map((stages || []).map((s) => [s.agentId, s.outputType]));
  const sorted = [...(attestationMessages || [])].sort((a, b) => Number(a.sequenceNumber || 0) - Number(b.sequenceNumber || 0));
  const roles = new Map();
  for (const m of sorted) {
    const envelope = m && m.message;
    const payload = envelope && envelope.payload;
    if (!payload || !payload.agentId || !payload.outputSummary) continue;
    const role = roleByAgent.get(payload.agentId);
    if (!role) continue;
    if (envelope.senderId !== payload.agentId) continue;
    if (!roles.has(role)) roles.set(role, { agentId: payload.agentId, summary: payload.outputSummary });
  }
  return roles;
}

// Pre-ETHGlobal behaviour, used only when no blueprint can be found for the pipeline.
function summariesByLegacyAgentId(attestationMessages) {
  const byAgent = new Map();
  for (const m of attestationMessages || []) {
    const p = m && m.message && m.message.payload;
    if (p && p.agentId && p.outputSummary) byAgent.set(p.agentId, p.outputSummary);
  }
  const roles = new Map();
  for (const [role, agentId] of Object.entries(LEGACY_ROLE_AGENTS)) {
    if (byAgent.has(agentId)) roles.set(role, { agentId, summary: byAgent.get(agentId) });
  }
  return roles;
}

module.exports = { summariesByRole, summariesByLegacyAgentId, LEGACY_ROLE_AGENTS };
