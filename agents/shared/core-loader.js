// Bridge so CommonJS agents can use the ESM core modules (which are also imported directly by the UI and tests).
// Usage: const { lifecycle, canonical } = await loadCore();
const path = require('path');
const { pathToFileURL } = require('url');

let cached = null;

function coreUrl(name) {
  return pathToFileURL(path.join(__dirname, 'core', `${name}.mjs`)).href;
}

async function loadCore() {
  if (!cached) {
    cached = Promise.all([
      import(coreUrl('canonical')),
      import(coreUrl('lifecycle'))
    ]).then(([canonical, lifecycle]) => ({ canonical, lifecycle }));
  }
  return cached;
}

async function loadModule(name) {
  return import(coreUrl(name));
}

module.exports = { loadCore, loadModule };
