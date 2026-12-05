require('dotenv').config();
const { validateUCPMessage } = require('../ucp-schema');
const { publishToHCS } = require('./hcs-publish');
const { getHederaAgentKitContext } = require('../hedera-agent-kit');

const SUBMIT_TOOL = 'submit_topic_message_tool';
const MAX_MESSAGE_CHARS = 6000;

// HIVEMIND_AGENT_KIT_PUBLISH=false switches the agents back to the plain SDK path.
function kitPublishEnabled(env = process.env) {
  return String(env.HIVEMIND_AGENT_KIT_PUBLISH === undefined ? 'true' : env.HIVEMIND_AGENT_KIT_PUBLISH).toLowerCase() !== 'false';
}

function parseToolResult(raw) {
  if (raw && typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch (_) {
    return { raw: { status: 'UNKNOWN' }, humanMessage: String(raw).slice(0, 300) };
  }
}

// Submits one UCP message through the Hedera Agent Kit's `submit_topic_message_tool`, called directly (no LLM in between).
// The kit signs and pays with the same operator account as the SDK path, and the SDK chunks messages above 1024 bytes.
async function publishViaAgentKit(topicId, message, { getContext = getHederaAgentKitContext } = {}) {
  if (!topicId) throw new Error('Missing topic ID');
  const messageStr = typeof message === 'string' ? message : JSON.stringify(message);
  if (messageStr.length > MAX_MESSAGE_CHARS) {
    throw new Error(`HCS message too large: ${messageStr.length} bytes (max ${MAX_MESSAGE_CHARS})`);
  }
  const parsed = JSON.parse(messageStr);
  validateUCPMessage(parsed);

  const ctx = await getContext();
  if (!ctx || !ctx.enabled || !ctx.toolkit) {
    throw new Error(`Hedera Agent Kit is not available${ctx && ctx.error ? `: ${ctx.error}` : ''}`);
  }
  const tool = ctx.toolkit.getTools().find((t) => t.name === SUBMIT_TOOL);
  if (!tool) throw new Error(`Hedera Agent Kit has no ${SUBMIT_TOOL}`);

  const result = parseToolResult(await tool.invoke({ topicId: String(topicId), message: messageStr }));
  const status = result.raw && result.raw.status;
  if (status !== 'SUCCESS') {
    throw new Error(result.humanMessage || `${SUBMIT_TOOL} returned status ${JSON.stringify(status)}`);
  }

  const transactionId = String(result.raw.transactionId || '');
  console.log(`[HCS] Published via Hedera Agent Kit to ${topicId} | tx: ${transactionId} | type: ${parsed.messageType}`);
  return { via: 'hedera-agent-kit', transactionId };
}

// The path the agents use: the Agent Kit first, the SDK if the kit call fails. A fallback after an ambiguous kit failure can
// publish a message twice; duplicate attestations are ignored downstream (first valid attestation per role wins, escrow pays once).
async function publishPreferKit(topicId, message, { getContext, sdkPublish = publishToHCS, enabled = kitPublishEnabled() } = {}) {
  if (enabled) {
    try {
      return await publishViaAgentKit(topicId, message, getContext ? { getContext } : {});
    } catch (err) {
      console.warn(`[HCS] Agent Kit publish failed (${err.message}); falling back to the SDK`);
    }
  }
  const receipt = await sdkPublish(topicId, message);
  return { via: 'sdk', receipt };
}

module.exports = { publishViaAgentKit, publishPreferKit, kitPublishEnabled };
