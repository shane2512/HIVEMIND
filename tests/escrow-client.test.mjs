// Payout address resolution. The Mirror Node is a TEST-ONLY fake here; the real behaviour it models was observed on testnet
// (see contracts/scripts/diagnose-hts-payout.js and CONTINUITY.md): aliased accounts must be paid at their EVM alias address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolvePayoutAddress } = require('../agents/shared/escrow-client.js');

const ALIAS = '0x5AD0F04D2C4Aa649888078eD20697D2CC3A11409';
const LONG_ZERO = '0x0000000000000000000000000000000000b32ab1';

function fakeMirror(accounts) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    const id = String(url).split('/accounts/')[1];
    return accounts[id]
      ? { ok: true, status: 200, json: async () => accounts[id] }
      : { ok: false, status: 404, json: async () => ({}) };
  };
  return { impl, calls };
}

test('an account with an ECDSA alias resolves to its EVM alias, not the long-zero form', async () => {
  const m = fakeMirror({ '0.0.7001': { evm_address: ALIAS } });
  assert.equal(await resolvePayoutAddress('0.0.7001', { fetchImpl: m.impl, mirrorUrl: 'https://m.test' }), ALIAS);
});

test('an account without an alias resolves to the long-zero address the Mirror Node reports', async () => {
  const m = fakeMirror({ '0.0.7002': { evm_address: LONG_ZERO } });
  assert.equal(await resolvePayoutAddress('0.0.7002', { fetchImpl: m.impl, mirrorUrl: 'https://m.test' }), LONG_ZERO);
});

test('results are cached per account, so funding does not re-query the Mirror Node', async () => {
  const m = fakeMirror({ '0.0.7003': { evm_address: ALIAS } });
  await resolvePayoutAddress('0.0.7003', { fetchImpl: m.impl, mirrorUrl: 'https://m.test' });
  await resolvePayoutAddress('0.0.7003', { fetchImpl: m.impl, mirrorUrl: 'https://m.test' });
  assert.equal(m.calls.length, 1);
});

test('an explicit 0x address is used as given', async () => {
  const m = fakeMirror({});
  assert.equal(await resolvePayoutAddress(ALIAS, { fetchImpl: m.impl }), ALIAS);
  assert.equal(m.calls.length, 0);
});

test('an unknown account or a malformed Mirror answer fails loudly instead of funding a bad payee', async () => {
  const m = fakeMirror({ '0.0.7004': { evm_address: 'not-an-address' } });
  await assert.rejects(() => resolvePayoutAddress('0.0.9999', { fetchImpl: m.impl, mirrorUrl: 'https://m.test' }), /404/);
  await assert.rejects(() => resolvePayoutAddress('0.0.7004', { fetchImpl: m.impl, mirrorUrl: 'https://m.test' }), /usable evm_address/);
  await assert.rejects(() => resolvePayoutAddress('', { fetchImpl: m.impl }), /Missing account/);
});
