import test from 'node:test';
import assert from 'node:assert/strict';
import { formatComparison } from '../src/index.js';
import { claude, compare, EPHEMERAL, LONG, text, tool } from './helpers.js';

const user = (content) => ({ role: 'user', content });
const bot = (content) => ({ role: 'assistant', content });

test('a growing conversation is fine', () => {
  const r = compare(claude(), claude({ messages: [user('Hello'), bot('Hi'), user('Bye')] }));
  assert.equal(r.status, 'ok');
  assert.equal(r.continues, true);
  assert.equal(r.cache.readUntil, 'system[0]');
});

test('a new question or a new conversation after the same start is fine', () => {
  assert.equal(compare(claude(), claude({ messages: [user('Something else')] })).status, 'ok');
  const long = claude({ messages: [user('Hello'), bot('Hi'), user('Bye')] });
  const other = compare(long, claude({ messages: [user('Do you ship abroad?')] }));
  assert.deepEqual([other.status, other.otherConversation], ['ok', true]);
});

test('a timestamp in the system prompt is found, with its place and kind', () => {
  const at = (time) => claude({ system: [text(`You help.\nNow: 2026-12-22T${time}Z\n${LONG}`, true)] });
  const r = compare(at('10:15:03'), at('10:16:44'));
  assert.equal(r.status, 'broken');
  assert.equal(r.difference.path, 'system[0].text');
  assert.equal(r.difference.change, 'timestamp');
  assert.equal(at('10:15:03').system[0].text.slice(r.difference.index, r.difference.index + 4), '5:03', 'index points at the first different character');
  assert.equal(r.difference.before.piece, '2026-12-22T10:15:03Z');
  assert.equal(r.cache.readUntil, null);
});

test('tools: another order, added, removed, changed', () => {
  const reordered = compare(claude(), claude({ tools: [tool('b'), tool('a')] }));
  assert.deepEqual([reordered.status, reordered.tools], ['broken', { reordered: true }]);
  const removed = compare(claude(), claude({ tools: [tool('a')] }));
  assert.deepEqual([removed.difference.section, removed.tools], ['tools', { added: [], removed: ['b'] }]);
  const added = compare(claude(), claude({ tools: [tool('a'), tool('b'), tool('c')] }));
  assert.deepEqual([added.difference.section, added.difference.path, added.tools], ['tools', 'tools[2]', { added: ['c'], removed: [] }]);
  const changed = compare(claude(), claude({ tools: [tool('a'), tool('b', { description: 'Does b better.' })] }));
  assert.deepEqual([changed.tools, changed.difference.path], [null, 'tools[1].description']);
  for (const r of [reordered, removed, added, changed]) assert.doesNotThrow(() => formatComparison(r, ['x', 'y']));
});

test('key order counts in schemas and tool inputs, and nowhere else', () => {
  const schema = (keys) => tool('b', { input_schema: { type: 'object', properties: Object.fromEntries(keys.map((k) => [k, { type: 'string' }])) } });
  const r = compare(claude({ tools: [schema(['x', 'y'])] }), claude({ tools: [schema(['y', 'x'])] }));
  assert.deepEqual([r.status, r.difference.kind], ['broken', 'key-order']);
  const block = { text: LONG, cache_control: EPHEMERAL, type: 'text' };
  assert.equal(compare(claude(), claude({ system: [block] })).status, 'ok');
});

test('a string and a single text block are the same prompt; markers are not part of it', () => {
  const r = compare(claude(), claude({ messages: [user([text('Hello', true)])] }));
  assert.equal(r.status, 'ok');
  assert.equal(r.difference, null);
});

test('rewritten history is a break, although the system prompt is still read', () => {
  const chat = (first) => [user(first), bot('Hi'), user('Bye')];
  const r = compare(claude({ messages: chat('Hello, it is 10:15 now, please help me') }), claude({ messages: [...chat('Hello, it is 10:16 now, please help me'), bot('ok'), user('more')] }));
  assert.equal(r.status, 'broken');
  assert.equal(r.difference.path, 'messages[0].content');
  assert.equal(r.cache.readUntil, 'system[0]');
  const trimmed = compare(claude({ messages: [...chat('Hello'), bot('x'), user('y')] }), claude({ messages: chat('Hello') }));
  assert.deepEqual([trimmed.status, trimmed.difference.kind], ['broken', 'shorter']);
});

test('settings: which part of the cache they leave valid', () => {
  // https://platform.claude.com/docs/en/build-with-claude/prompt-caching#what-invalidates-the-cache
  const base = claude({ tools: [tool('a', { cache_control: EPHEMERAL })], messages: [user([text('Hello', true)])] });
  const readUntil = (change) => compare(base, { ...base, ...change }).cache.readUntil;
  assert.equal(readUntil({}), 'messages[0].content[0]');
  assert.equal(readUntil({ tool_choice: { type: 'any' } }), 'system[0]');
  assert.equal(readUntil({ thinking: { type: 'adaptive' } }), 'system[0]');
  assert.equal(readUntil({ speed: 'fast' }), 'tools[0]');
  assert.equal(readUntil({ model: 'claude-haiku-5-5' }), null);
  assert.equal(readUntil({ max_tokens: 5, stream: true, metadata: { user_id: 'x' } }), 'messages[0].content[0]', 'these are not part of the prompt');
});

/** `count` text blocks with cache_control on the given (1-based) ones. */
const numbered = (count, ...marks) => ({ model: 'claude-opus-5-6', max_tokens: 1, messages: [user(Array.from({ length: count }, (_, i) => text(`block ${i + 1}`, marks.includes(i + 1))))] });
const block = (n) => `messages[0].content[${n - 1}]`;

test('the 20-block lookback behaves as in the example of the documentation', () => {
  // https://platform.claude.com/docs/en/build-with-claude/prompt-caching#how-automatic-prefix-checking-works
  const turns = [numbered(10, 10), numbered(15, 15), numbered(35, 35)];
  assert.equal(compare(turns[0], turns[1]).cache.readUntil, block(10));
  const third = compare(...turns).cache;
  assert.deepEqual([third.readUntil, third.tooFar], [null, true]);
  assert.equal(compare(turns[0], turns[1], numbered(35, 15, 35)).cache.readUntil, block(15));
  assert.equal(compare(turns[0], turns[1], numbered(34, 34)).cache.readUntil, block(15), 'position 20 is still checked');
});

test('a run of tool results counts as one position', () => {
  const calls = Array.from({ length: 30 }, (_, i) => ({ type: 'tool_use', id: `t${i}`, name: 'a', input: { i } }));
  const results = calls.map((c) => ({ type: 'tool_result', tool_use_id: c.id, content: 'ok' }));
  results[29].cache_control = EPHEMERAL;
  const start = claude({ system: LONG, messages: [user([text('Hello', true)])] });
  const r = compare(start, { ...start, messages: [user('Hello'), bot(calls), user(results)] });
  assert.equal(r.cache.readUntil, 'messages[0].content');
});

test('a marker only on the block that changes never hits; the hint names the right place', () => {
  const ask = (t) => claude({ system: LONG, messages: [user([text(t, true)])] });
  const r = compare(ask('Question one'), ask('Question two'));
  assert.equal(r.status, 'broken');
  assert.equal(r.cache.suggestion.path, 'system');
  assert.match(formatComparison(r, ['a', 'b']), /Entries are written only at a cache_control/);
});

test('automatic caching follows the conversation; without any marker nothing is cached', () => {
  const auto = (messages) => claude({ system: LONG, cache_control: EPHEMERAL, messages });
  const first = [user('one')], second = [...first, bot('1'), user('two')], third = [...second, bot('2'), user('three')];
  assert.equal(compare(auto(first), auto(second)).cache.readUntil, 'messages[0].content');
  assert.equal(compare(auto(first), auto(second), auto(third)).cache.readUntil, 'messages[2].content');
  const none = compare(claude({ system: LONG }), claude({ system: LONG }));
  assert.equal(none.status, 'broken');
  assert.match(formatComparison(none, ['a', 'b']), /no cache_control/);
});

test('entries of earlier requests are used, not only of the last one', () => {
  const r = compare(claude(), claude({ system: [text('Other', true)] }), claude({ messages: [user('Again')] }));
  assert.equal(r.cache.readUntil, 'system[0]');
});

test('OpenAI: chat and responses', () => {
  const chat = (system, ...rest) => ({ model: 'gpt-6-luna', messages: [{ role: 'system', content: system }, user('Hi'), ...rest] });
  assert.equal(compare(chat(LONG), chat(LONG, bot('Hello'), user('More'))).status, 'ok');
  const day = compare(chat(`${LONG}Today is Tuesday, December 22, 2026.`), chat(`${LONG}Today is Wednesday, December 23, 2026.`));
  assert.deepEqual([day.status, day.difference.path, day.difference.change, day.cache], ['broken', 'messages[0].content', 'date', null]);
  const args = (a) => chat(LONG, { role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'f', arguments: a } }] }, { role: 'tool', tool_call_id: 'c', content: 'ok' });
  assert.equal(compare(args('{"a":1}'), args('{"a": 1}')).difference.path, 'messages[2].tool_calls[0].function.arguments');

  const response = (model, instructions) => ({ model, instructions, input: [{ role: 'user', content: [{ type: 'input_text', text: LONG }] }] });
  assert.equal(compare(response('gpt-6-luna', 'A'), response('gpt-6-luna', 'B')).status, 'broken');
  assert.equal(compare(response('gpt-6.2-sol', 'A'), response('gpt-6.2-sol', 'B')).status, 'ok', 'since GPT-6.2 instructions come after the input');
  assert.equal(compare({ ...chat(LONG), reasoning_effort: 'low' }, { ...chat(LONG), reasoning_effort: 'high' }).status, 'broken');
});

test('requests of different providers are not compared', () => {
  assert.equal(compare(claude(), { model: 'gpt-6-luna', messages: [{ role: 'developer', content: 'x' }] }).reason, 'provider');
});

test('same + rest = total, for any cut', () => {
  for (const other of [claude(), claude({ tools: [] }), claude({ system: 'x' }), claude({ messages: [user('Hellx')] })]) {
    const { tokens } = compare(claude(), other);
    assert.ok(Math.abs(tokens.same + tokens.rest - tokens.total) <= 1, JSON.stringify(tokens));
  }
});
