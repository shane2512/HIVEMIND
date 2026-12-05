// Writes a copy of an evidence bundle with the report's risk score edited, to show that the verifier rejects it.
// The original file is never modified.
// Usage: node scripts/evidence-tamper.js --file artifacts/runs/<pipelineId>/evidence.json [--out tampered-evidence.json]
const fs = require('fs');
const os = require('os');
const path = require('path');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

const file = arg('--file');
if (!file) {
  console.error('Usage: node scripts/evidence-tamper.js --file <evidence.json> [--out <path>]');
  process.exit(1);
}
const out = arg('--out') || path.join(os.tmpdir(), 'tampered-evidence.json');

const raw = fs.readFileSync(file, 'utf8');
const pattern = /"riskScore": (\d+)/;
const match = pattern.exec(raw);
if (!match) {
  console.error('No "riskScore" number found in the bundle, nothing to edit.');
  process.exit(1);
}

const before = Number(match[1]);
const after = before === 1 ? 2 : 1;
fs.writeFileSync(out, raw.replace(pattern, `"riskScore": ${after}`));
console.log(`riskScore ${before} -> ${after}`);
console.log(`wrote ${out}`);
console.log(`now run: npm run evidence:verify -- --file "${out}"`);
