import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The lifecycle and telemetry logic is shared with the Node agents (agents/shared/core/*.mjs, pure ES modules with no Node imports).
// Hosting note: the build reads files outside ui/, so a host with a restricted root directory (for example Vercel with
// root = ui) must allow source files outside the root directory.
const coreDir = fileURLToPath(new URL('../agents/shared/core', import.meta.url));
// canonical.mjs imports node:crypto for SHA-256; the browser build swaps in a small synchronous implementation
// (tested against node:crypto) so evidence is verified in the browser by the same code the agents run.
const cryptoShim = fileURLToPath(new URL('./src/shims/node-crypto.js', import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@hivemind-core', replacement: coreDir },
      { find: /^node:crypto$/, replacement: cryptoShim }
    ]
  },
  server: {
    fs: { allow: ['..'] },
    port: 3000,
    host: true,
    proxy: {
      '/mirror': {
        target: process.env.VITE_MIRROR_NODE_URL || 'https://testnet.mirrornode.hedera.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/mirror/, ''),
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader(
              'User-Agent',
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
            );
          });
        }
      }
    }
  }
});
