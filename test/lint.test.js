import test from 'node:test';
import assert from 'node:assert/strict';
import { detectShape, estimateTokens, findVolatile, lintRequest, parseRequests, readRequest, RequestError } from '../src/index.js';
import { claude, EPHEMERAL, LONG, text, tool } from './helpers.js';

const kinds = (t) => findVolatile(t).map((v) => v.kind);
const rules = (body) => lintRequest(readRequest(body)).map((f) => f.rule);

test('fresh values are recognised', () => {
  assert.deepEqual(kinds('Current time: 2026-12-22T10:15:03Z.'), ['timestamp']);
  assert.deepEqual(kinds('Сейчас 2026-12-22 10:15, вторник'), ['timestamp']);
  assert.deepEqual(kinds('It is now 10:15 AM.'), ['timestamp']);
  assert.deepEqual(kinds('timestamp=1797934503'), ['timestamp']);
  assert.deepEqual(kinds("Today's date is 2026-12-22."), ['date']);
  assert.deepEqual(kinds('Today is Tuesday, December 22, 2026.'), ['date']);
  assert.deepEqual(kinds('Сегодня 22.12.2026.'), ['date']);
  assert.deepEqual(kinds('Session ID: 0c9e6a2f-7d41-4f4e-9a15-3f4f7c2b8d10'), ['uuid']);
  assert.deepEqual(kinds('request id = req_8f3a91bc77de02'), ['id']);
});

test('fixed values that only look similar are left alone', () => {
  for (const t of [
    'Dates use ISO 8601, e.g. 2024-01-01T00:00:00Z.', 'Format: 2024-01-01', 'Release 2.4.1 came out on 2024-05-01.', 'Our policy changed on 2024-05-01.',
    'Open from 9:00 to 18:00, Monday to Friday.', 'The ratio is 16:9.', 'Call +1 202 555 0143 for help.', 'Order numbers have 10 digits, such as 1797934503.',
    'Example id: 550e8400-e29b-41d4-a716-446655440000', 'Use template 0c9e6a2f-7d41-4f4e-9a15-3f4f7c2b8d10 for letters.', '{"created": "2025-06-15T15:06:40Z", "request_id": "req_8f3a91bc77de02"}',
    'Use the claude-opus-5-6 model.', 'The user id: must be a number.', 'В 2024 году возврат занимал 14 дней.',
  ]) assert.deepEqual(kinds(t), [], t);
});

test('volatile values count in tools and system, not in the history', () => {
  const now = 'Current time: 2026-12-22T10:15:03Z';
  assert.deepEqual(rules(claude({ system: [text(LONG + now, true)] })), ['volatile-timestamp']);
  assert.deepEqual(rules(claude({ tools: [tool('a', { description: now })] })), ['volatile-timestamp']);
  assert.deepEqual(rules(claude({ messages: [{ role: 'user', content: now }] })), []);
});

test('mistakes with cache_control', () => {
  const marks = (n) => claude({ system: Array.from({ length: n }, (_, i) => text(`${LONG}${i}`, true)) });
  assert.deepEqual(rules(marks(4)), []);
  assert.deepEqual(rules(marks(5)), ['too-many-breakpoints']);
  assert.deepEqual(rules({ ...marks(4), cache_control: EPHEMERAL }), ['too-many-breakpoints'], 'the automatic one needs a slot too');
  assert.deepEqual(rules({ ...marks(3), cache_control: EPHEMERAL }), []);
  assert.deepEqual(rules(claude({ system: LONG })), ['no-breakpoint']);
  assert.deepEqual(rules(claude({ system: LONG, cache_control: EPHEMERAL })), []);
  const ttl = (a, b) => claude({ system: [{ ...text(LONG), cache_control: { type: 'ephemeral', ttl: a } }, { ...text(LONG), cache_control: { type: 'ephemeral', ttl: b } }] });
  assert.deepEqual(rules(ttl('1h', '5m')), []);
  assert.deepEqual(rules(ttl('5m', '1h')), ['ttl-order']);
  assert.deepEqual(rules(claude({ cache_control: { type: 'ephemeral', ttl: '1h' }, messages: [{ role: 'user', content: [text('x', true)] }] })).includes('ttl-conflict'), true);
  assert.deepEqual(rules(claude({ system: [text(LONG, true), text('', true)] })), ['bad-breakpoint']);
});

test('a prompt that is clearly too short gets a note, by model', () => {
  const short = (model) => rules(claude({ model, system: [text('x'.repeat(4000), true)] }));
  assert.deepEqual(short('claude-opus-5-6'), []);
  assert.deepEqual(short('claude-haiku-4-5'), ['below-minimum']);
  assert.deepEqual(short('some-unknown-model'), []);
});

test('the shape of a request is recognised', () => {
  assert.equal(detectShape(claude()), 'anthropic');
  assert.equal(detectShape({ model: 'claude-x', messages: [{ role: 'user', content: 'x' }] }), 'anthropic');
  assert.equal(detectShape({ model: 'gpt-6-luna', messages: [{ role: 'user', content: 'x' }] }), 'openai-chat');
  assert.equal(detectShape({ model: 'local', messages: [{ role: 'system', content: 'x' }] }), 'openai-chat');
  assert.equal(detectShape({ model: 'gpt-6-luna', input: 'x' }), 'openai-responses');
  assert.equal(detectShape({ model: 'local', messages: [{ role: 'user', content: 'x' }] }), null);
  assert.throws(() => readRequest({ messages: [] }), RequestError);
});

test('files: one body, array, JSONL, request log', () => {
  const a = { model: 'a', input: 'x' }, b = { model: 'b', input: 'y' };
  assert.deepEqual(parseRequests(`\uFEFF${JSON.stringify(a)}`), [a]);
  for (const t of [JSON.stringify([a, b]), `${JSON.stringify(a)}\r\n${JSON.stringify(b)}\r\n`, JSON.stringify({ ok: true, requests: [{ n: 1, body: a }, { n: 2, body: b }] })]) assert.deepEqual(parseRequests(t), [a, b]);
  assert.throws(() => parseRequests('{"a":1}\n{oops}'), /line 2/);
});

test('an image does not count as its base64 text', () => {
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(1_000_000) } };
  assert.ok(estimateTokens(image) < 5000);
  assert.equal(estimateTokens('abcd'), 1);
});
