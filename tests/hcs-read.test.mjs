// Mirror Node read behaviour. The fetch implementation below is a TEST-ONLY fake that serves
// synthetic Mirror Node JSON; it verifies parsing, pagination, payer capture and chunk reassembly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.MIRROR_NODE_URL = 'https://mirror.test';
const { readTopicMessagesRange, readTopicMessageAt, decodeRawMirrorMessages } = require('../agents/shared/scripts/hcs-read.js');

const b64 = (obj) => Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8').toString('base64');

function raw(seq, body, extra = {}) {
  return {
    sequence_number: seq,
    consensus_timestamp: `1700000000.${String(seq).padStart(9, '0')}`,
    running_hash: `hash-${seq}`,
    payer_account_id: '0.0.1001',
    message: b64(body),
    ...extra
  };
}

function pagedFetch(all, pageSize = 2) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const u = new URL(url);
    // Mirrors the real Mirror Node, which answers HTTP 400 to sequencenumber=gt:0 or lte:0 (sequence numbers start at 1).
    if (u.searchParams.getAll('sequencenumber').some((v) => /^(gt|lte|lt):0$/.test(v))) {
      return { ok: false, status: 400, json: async () => ({}) };
    }
    const gt = Number((u.searchParams.getAll('sequencenumber').find((v) => v.startsWith('gt:')) || 'gt:0').slice(3));
    const lteParam = u.searchParams.getAll('sequencenumber').find((v) => v.startsWith('lte:'));
    const lte = lteParam ? Number(lteParam.slice(4)) : Infinity;
    const offset = Number(u.searchParams.get('offset') || 0);
    const matching = all.filter((m) => m.sequence_number > gt && m.sequence_number <= lte);
    const page = matching.slice(offset, offset + pageSize);
    const hasMore = offset + pageSize < matching.length;
    const next = hasMore ? `${u.pathname}?${new URLSearchParams([...u.searchParams.entries(), ['offset', String(offset + pageSize)]].filter(([k], i, a) => k !== 'offset' || i === a.map((x) => x[0]).lastIndexOf('offset'))).toString()}` : null;
    return { ok: true, status: 200, json: async () => ({ messages: page, links: { next } }) };
  };
  return { impl, calls };
}

test('range read follows pagination links and returns ascending order with payer', async () => {
  const all = [1, 2, 3, 4, 5].map((n) => raw(n, { n }));
  const { impl, calls } = pagedFetch(all, 2);
  const out = await readTopicMessagesRange('0.0.5', { afterSequence: 0, fetchImpl: impl });
  assert.deepEqual(out.map((m) => m.sequenceNumber), [1, 2, 3, 4, 5]);
  assert.ok(out.every((m) => m.payerAccountId === '0.0.1001'));
  assert.equal(calls.length, 3);
});

test('first read of a topic never sends sequencenumber=gt:0 (the real Mirror Node answers 400)', async () => {
  const { impl, calls } = pagedFetch([1, 2].map((n) => raw(n, { n })), 10);
  const out = await readTopicMessagesRange('0.0.5', { afterSequence: 0, fetchImpl: impl });
  assert.equal(out.length, 2);
  assert.ok(!calls.some((c) => /gt(%3A|:)0/.test(c)), calls.join(' '));
});

test('range read honours afterSequence', async () => {
  const all = [1, 2, 3, 4, 5].map((n) => raw(n, { n }));
  const { impl } = pagedFetch(all, 10);
  const out = await readTopicMessagesRange('0.0.5', { afterSequence: 3, fetchImpl: impl });
  assert.deepEqual(out.map((m) => m.sequenceNumber), [4, 5]);
});

test('range read is bounded by maxMessages', async () => {
  const all = Array.from({ length: 50 }, (_, i) => raw(i + 1, { i }));
  const { impl } = pagedFetch(all, 5);
  const out = await readTopicMessagesRange('0.0.5', { maxMessages: 10, fetchImpl: impl });
  assert.ok(out.length <= 15 && out.length >= 10);
});

test('range read surfaces Mirror Node HTTP errors', async () => {
  const failing = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(() => readTopicMessagesRange('0.0.5', { fetchImpl: failing }), /503/);
});

test('chunked messages are reassembled and keep the last chunk sequence and payer', () => {
  const full = JSON.stringify({ hello: 'world', pad: 'x'.repeat(40) });
  const half = Math.floor(full.length / 2);
  const chunkInfo = (number) => ({
    number,
    total: 2,
    initial_transaction_id: { account_id: '0.0.1001', transaction_valid_start: '1700000000.000000001', nonce: 0, scheduled: false }
  });
  const decoded = decodeRawMirrorMessages([
    raw(10, full.slice(0, half), { chunk_info: chunkInfo(1) }),
    raw(11, full.slice(half), { chunk_info: chunkInfo(2) })
  ]);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].sequenceNumber, 11);
  assert.equal(decoded[0].payerAccountId, '0.0.1001');
  assert.equal(decoded[0].message.hello, 'world');
});

test('readTopicMessageAt finds a single message by sequence number', async () => {
  const all = [1, 2, 3, 4, 5].map((n) => raw(n, { n }));
  const { impl } = pagedFetch(all, 100);
  const found = await readTopicMessageAt('0.0.5', 4, { fetchImpl: impl });
  assert.equal(found.message.n, 4);
  assert.equal(await readTopicMessageAt('0.0.5', 99, { fetchImpl: impl }), null);
});
