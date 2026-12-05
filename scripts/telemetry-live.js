require('dotenv').config();
// Computes the dashboard's Network Health telemetry from the live HCS topics, with the same core module the UI imports.
// Writes artifacts/runs/telemetry-live-<timestamp>/telemetry.json and prints a summary.
// Usage: node scripts/telemetry-live.js
const fs = require('fs');
const path = require('path');
const { readTopicMessagesRange } = require('../agents/shared/scripts/hcs-read');
const { loadModule } = require('../agents/shared/core-loader');
const { getLifecycleOptions } = require('../agents/shared/lifecycle-config');

async function main() {
  const topics = {
    registry: process.env.HCS_REGISTRY_TOPIC,
    task: process.env.HCS_TASK_TOPIC,
    attestation: process.env.HCS_ATTESTATION_TOPIC,
    report: process.env.HCS_REPORT_TOPIC
  };
  for (const [name, id] of Object.entries(topics)) {
    if (!id) throw new Error(`topic for ${name} is not set in the environment`);
  }
  const telemetryCore = await loadModule('telemetry');
  const read = (id) => readTopicMessagesRange(id, { maxMessages: 20000 });
  const [registryEvents, taskEvents, attestationEvents, reportEvents] = await Promise.all([
    read(topics.registry), read(topics.task), read(topics.attestation), read(topics.report)
  ]);

  const nowMs = Date.now();
  const telemetry = telemetryCore.computeTelemetry({
    registryEvents,
    taskEvents,
    attestationEvents,
    reportEvents,
    nowMs,
    lifecycleOptions: getLifecycleOptions()
  });

  const dir = path.join('artifacts', 'runs', `telemetry-live-${new Date(nowMs).toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  const out = {
    generatedAt: new Date(nowMs).toISOString(),
    topics,
    eventCounts: {
      registry: registryEvents.length,
      task: taskEvents.length,
      attestation: attestationEvents.length,
      report: reportEvents.length
    },
    telemetry
  };
  fs.writeFileSync(path.join(dir, 'telemetry.json'), JSON.stringify(out, null, 2));

  console.log(`events: ${JSON.stringify(out.eventCounts)}`);
  console.log(`agent counts: ${JSON.stringify(telemetry.counts)}`);
  console.log(`totals: ${JSON.stringify(telemetry.totals)}`);
  console.log(`queueDepth: ${JSON.stringify(telemetry.queueDepth)}`);
  console.log(`unavailable: ${JSON.stringify(telemetry.unavailable)}`);
  console.log(`pipelines: ${(telemetry.pipelines || []).length}`);
  console.log(`written: ${path.join(dir, 'telemetry.json')}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
