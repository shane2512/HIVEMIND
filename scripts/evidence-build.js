require('dotenv').config();
// Rebuilds the evidence bundle for a pipeline from HCS and writes artifacts/runs/<pipelineId>/evidence.json.
// Usage: node scripts/evidence-build.js --pipeline-id pipeline-... [--publish] [--window 600] [--out-dir artifacts/runs]
const {
  buildEvidenceWhenReady,
  writeEvidenceArtifact,
  publishEvidenceRef,
  hashscanTopicUrl
} = require('../agents/shared/scripts/evidence-service');

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}

async function main() {
  const pipelineId = arg('--pipeline-id');
  if (!pipelineId) {
    throw new Error('Usage: node scripts/evidence-build.js --pipeline-id PIPELINE_ID [--publish] [--window N] [--out-dir DIR]');
  }

  const bundle = await buildEvidenceWhenReady(pipelineId, { window: Number(arg('--window', 600)) });
  const artifact = writeEvidenceArtifact(bundle, arg('--out-dir', 'artifacts/runs'));

  const out = {
    pipelineId: bundle.pipelineId,
    status: bundle.status,
    bundleHash: bundle.bundleHash,
    riskScore: bundle.result ? bundle.result.riskScore : null,
    artifact,
    failure: bundle.failure
  };

  if (process.argv.includes('--publish')) {
    if (bundle.status !== 'COMPLETED') {
      throw new Error(`Refusing to publish evidence with status ${bundle.status}`);
    }
    const ref = await publishEvidenceRef(bundle, { artifactPath: artifact });
    out.evidenceMessage = {
      topicId: bundle.topics.attestation,
      sequenceNumber: ref.sequenceNumber,
      alreadyPublished: ref.skipped,
      hashscan: hashscanTopicUrl(bundle.topics.attestation)
    };
  }

  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
