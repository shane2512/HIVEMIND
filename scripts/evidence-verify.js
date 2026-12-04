require('dotenv').config();
// Independently verifies an evidence bundle: recomputes hashes and compares every referenced HCS message via the Mirror Node.
// Usage: node scripts/evidence-verify.js --file artifacts/runs/<pipelineId>/evidence.json [--json]
// Exit code 0 = verified, 1 = failed or Mirror Node unreachable.
const { verifyEvidenceFile } = require('../agents/shared/scripts/evidence-service');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const file = arg('--file');
  if (!file) {
    throw new Error('Usage: node scripts/evidence-verify.js --file PATH_TO_evidence.json [--json]');
  }

  const { bundle, result } = await verifyEvidenceFile(file);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ok: result.ok, pipelineId: bundle.pipelineId, bundleHash: bundle.bundleHash, status: bundle.status, checks: result.checks }, null, 2));
  } else {
    console.log(`pipeline ${bundle.pipelineId}  status=${bundle.status}  bundleHash=${bundle.bundleHash}`);
    for (const check of result.checks) {
      console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}${check.detail && !check.ok ? `  (${check.detail})` : ''}`);
    }
    const failed = result.checks.filter((c) => !c.ok).length;
    console.log(result.ok ? `VERIFIED: ${result.checks.length} checks passed` : `NOT VERIFIED: ${failed} of ${result.checks.length} checks failed`);
  }
  if (!result.ok) process.exit(1);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
