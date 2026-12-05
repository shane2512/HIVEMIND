import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { publishViaAgentKit, publishPreferKit, kitPublishEnabled } = require('../agents/shared/scripts/hcs-publish-kit.js');

// Test-only fakes. The real Agent Kit toolkit is exercised on testnet (see CONTINUITY.md), these tests cover the routing logic.
const message = {
  ucpVersion: '1.0',
  messageType: 'AGENT_HEARTBEAT',
  senderId: 'agent-test-01',
  timestamp: '2026-12-05T00:00:00.000Z',
  payload: { agentId: 'agent-test-01', walletId: '0.0.1', status: 'active', lease: { ttlSec: 360, activeUntil: '2026-12-05T00:06:00.000Z' } }
};

function fakeKit({ result, throws } = {}) {
  const calls = [];
  const tool = {
    name: 'submit_topic_message_tool',
    invoke: async (args) => {
      calls.push(args);
      if (throws) throw new Error(throws);
      return result;
    }
  };
  return { calls, getContext: async () => ({ enabled: true, toolkit: { getTools: () => [tool] } }) };
}

const success = JSON.stringify({ raw: { status: 'SUCCESS', transactionId: '0.0.1@1.2' }, humanMessage: 'ok' });

test('publishViaAgentKit calls submit_topic_message_tool with the topic and the exact message', async () => {
  const kit = fakeKit({ result: success });
  const out = await publishViaAgentKit('0.0.55', message, { getContext: kit.getContext });
  assert.equal(out.via, 'hedera-agent-kit');
  assert.equal(out.transactionId, '0.0.1@1.2');
  assert.equal(kit.calls.length, 1);
  assert.equal(kit.calls[0].topicId, '0.0.55');
  assert.deepEqual(JSON.parse(kit.calls[0].message), message);
});

test('a failed tool result is an error, not a silent success', async () => {
  const kit = fakeKit({ result: JSON.stringify({ raw: { status: 'INVALID_TOPIC_ID' }, humanMessage: 'Failed to submit' }) });
  await assert.rejects(publishViaAgentKit('0.0.55', message, { getContext: kit.getContext }), /Failed to submit/);
});

test('an invalid UCP message never reaches the kit', async () => {
  const kit = fakeKit({ result: success });
  await assert.rejects(publishViaAgentKit('0.0.55', { ...message, messageType: 'NOT_A_TYPE' }, { getContext: kit.getContext }));
  assert.equal(kit.calls.length, 0);
});

test('publishPreferKit uses the kit and does not touch the SDK when the kit works', async () => {
  const kit = fakeKit({ result: success });
  let sdkCalls = 0;
  const out = await publishPreferKit('0.0.55', message, { getContext: kit.getContext, sdkPublish: async () => { sdkCalls += 1; }, enabled: true });
  assert.equal(out.via, 'hedera-agent-kit');
  assert.equal(sdkCalls, 0);
});

test('publishPreferKit falls back to the SDK when the kit call fails', async () => {
  const kit = fakeKit({ throws: 'boom' });
  let sdkCalls = 0;
  const out = await publishPreferKit('0.0.55', message, {
    getContext: kit.getContext,
    sdkPublish: async () => { sdkCalls += 1; return { receipt: true }; },
    enabled: true
  });
  assert.equal(out.via, 'sdk');
  assert.equal(sdkCalls, 1);
});

test('publishPreferKit skips the kit entirely when disabled', async () => {
  const kit = fakeKit({ result: success });
  let sdkCalls = 0;
  const out = await publishPreferKit('0.0.55', message, { getContext: kit.getContext, sdkPublish: async () => { sdkCalls += 1; }, enabled: false });
  assert.equal(out.via, 'sdk');
  assert.equal(kit.calls.length, 0);
  assert.equal(sdkCalls, 1);
});

test('kitPublishEnabled defaults to on and turns off with HIVEMIND_AGENT_KIT_PUBLISH=false', () => {
  assert.equal(kitPublishEnabled({}), true);
  assert.equal(kitPublishEnabled({ HIVEMIND_AGENT_KIT_PUBLISH: 'true' }), true);
  assert.equal(kitPublishEnabled({ HIVEMIND_AGENT_KIT_PUBLISH: 'false' }), false);
});
