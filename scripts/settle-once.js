require('dotenv').config();
// One-shot settlement for a single pipeline, using the same engine as the settlement agent. Prints every action.
// Use it to settle or refund a pipeline manually, or to recover after an outage.
// Usage: node scripts/settle-once.js --pipeline-id pipeline-... [--rounds 6] [--interval-sec 10]
const { readTopicMessages, readTopicMessagesRange } = require('../agents/shared/scripts/hcs-read');
const { buildDeps } = require('../agents/shared/scripts/settlement-loop');
const { createEscrowClient } = require('../agents/shared/escrow-client');
const { loadModule } = require('../agents/shared/core-loader');
const { fundPipeline, settlePipeline, newState } = require('../agents/shared/scripts/settlement-engine');

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const pipelineId = arg('--pipeline-id');
  if (!pipelineId) throw new Error('Usage: node scripts/settle-once.js --pipeline-id PIPELINE_ID [--rounds N] [--interval-sec S]');
  const rounds = Number(arg('--rounds', 6));
  const intervalMs = Number(arg('--interval-sec', 10)) * 1000;

  const taskTopic = process.env.HCS_TASK_TOPIC;
  const latest = await readTopicMessages(taskTopic, { limit: 1 });
  const lastSeq = latest.length ? Number(latest[0].sequenceNumber) : 0;
  const recent = await readTopicMessagesRange(taskTopic, { afterSequence: Math.max(0, lastSeq - 600), maxMessages: 700 });
  const blueprintMsg = recent.find((m) => m.message && m.message.messageType === 'PIPELINE_BLUEPRINT' && m.message.payload.pipelineId === pipelineId);
  if (!blueprintMsg) throw new Error(`No PIPELINE_BLUEPRINT for ${pipelineId} in the last 600 task messages`);

  const escrow = createEscrowClient();
  const evidenceCore = await loadModule('evidence');
  const deps = buildDeps({ escrow, evidenceCore });
  const state = newState();

  const funded = await fundPipeline({ deps, state, blueprint: blueprintMsg.message.payload });
  console.log(JSON.stringify({ step: 'fund', ...funded }));

  for (let i = 1; i <= rounds; i += 1) {
    const out = await settlePipeline({ deps, state, pipelineId });
    console.log(JSON.stringify({ step: 'settle', round: i, ...out, refund: out.refund !== undefined ? String(out.refund) : undefined }));
    if (state.finalized[pipelineId]) {
      console.log(JSON.stringify({ finalized: state.finalized[pipelineId] }));
      return;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  console.log(JSON.stringify({ finalized: null, note: 'not finalized within the configured rounds' }));
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
