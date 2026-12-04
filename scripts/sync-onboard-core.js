// Copies the lifecycle reducer into the onboarding package, which is published to npm on its own and cannot import from the repo.
// tests/onboard.test.mjs fails if the copy drifts. Usage: node scripts/sync-onboard-core.js
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'agents', 'shared', 'core', 'lifecycle.mjs');
const dst = path.join(__dirname, '..', 'packages', 'hivemind-agent-onboard', 'lib', 'lifecycle.mjs');
fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.copyFileSync(src, dst);
console.log(`copied ${path.relative(process.cwd(), src)} -> ${path.relative(process.cwd(), dst)}`);
