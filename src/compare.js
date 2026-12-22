/** Why does the second request not reuse what the first one put into the cache? */
import { isDeepStrictEqual } from 'node:util';
import { firstDifference } from './diff.js';
import { estimateTokens, minimumTokens } from './request.js';

const LOOKBACK = 20; // positions, https://platform.claude.com/docs/en/build-with-claude/prompt-caching#how-automatic-prefix-checking-works
const SECTIONS = ['tools', 'system', 'messages']; // the order of the prompt
const sum = (blocks) => Math.round(blocks.reduce((n, b) => n + b.tokens, 0));

function blockDifference(a, b) {
  if (a.role !== b.role) return { path: '', kind: 'value', before: `role ${a.role}`, after: `role ${b.role}` };
  if (a.section !== b.section) return { path: '', kind: 'value', before: a.path, after: b.path };
  return firstDifference(a.value, b.value);
}

/** Number of equal blocks at the start, and the difference that ends them (null when one request continues the other). */
function commonPrefix(a, b) {
  const n = Math.min(a.blocks.length, b.blocks.length);
  for (let i = 0; i < n; i++) {
    const difference = blockDifference(a.blocks[i], b.blocks[i]);
    if (difference) return { count: i, difference };
  }
  return { count: n, difference: null };
}

/** Indexes of the blocks a cache entry ends at. */
export function breakpoints({ blocks, auto }) {
  const marked = blocks.flatMap((b, i) => (b.marker ? [i] : []));
  if (auto) {
    const last = blocks.findLastIndex((b) => !['thinking', 'redacted_thinking'].includes(b.kind) && !(b.kind === 'text' && b.value.text === ''));
    if (last >= 0 && !marked.includes(last)) marked.push(last);
  }
  return marked;
}

/** How many lookback positions lie between two blocks. Runs of tool_use, or of tool_result, count as one. */
function distance(blocks, from, to) {
  let steps = 0;
  for (let i = to; i > from; i--) {
    const sameRun = blocks[i].kind === blocks[i - 1].kind && ['tool_use', 'tool_result'].includes(blocks[i].kind) && blocks[i].message === blocks[i - 1].message;
    if (!sameRun) steps++;
  }
  return steps;
}

/** Anthropic only: the longest entry written by `earlier` requests that `now` can find. */
function findEntry(earlier, now) {
  let best = -1;
  let tooFar = false;
  for (const past of earlier) {
    const usable = usablePrefix(past, now);
    for (const entry of breakpoints(past).filter((i) => i < usable)) {
      const reachable = breakpoints(now).some((from) => from >= entry && distance(now.blocks, entry, from) < LOOKBACK);
      if (reachable) best = Math.max(best, entry);
      else tooFar = true;
    }
  }
  return { entry: best, tooFar: best < 0 && tooFar };
}

/** Equal blocks at the start that are still valid with the settings of both requests. */
function usablePrefix(a, b) {
  const { count } = commonPrefix(a, b);
  const changed = changedSettings(a, b);
  const until = b.blocks.findIndex((block) => changed.some((s) => !s.keeps.includes(block.section)));
  return until < 0 ? count : Math.min(count, until);
}

const changedSettings = (a, b) => b.settings
  .map((s, i) => ({ ...s, before: a.settings[i].value, after: s.value }))
  .filter((s) => !isDeepStrictEqual(s.before, s.after));

/** Tools that are the same but stand in another order, or were added or removed. */
function toolChange(a, b) {
  const tools = (r) => r.blocks.filter((x) => x.section === 'tools');
  const [before, after] = [tools(a), tools(b)];
  const text = (list) => list.map((x) => JSON.stringify(x.value));
  const names = (list, others) => list.filter((x) => !others.some((o) => o.name === x.name)).map((x) => x.name);
  const added = names(after, before), removed = names(before, after);
  if (added.length || removed.length) return { added, removed };
  return !isDeepStrictEqual(text(before), text(after)) && isDeepStrictEqual(text(before).sort(), text(after).sort()) ? { reordered: true } : null;
}

/**
 * Compares a request with the ones sent before it (oldest first; the last one is the one shown in the difference).
 * status: 'ok'      the shared part is reused as well as it can be
 *         'broken'  something changed that should have stayed the same
 */
export function compareRequests(earlier, now) {
  const past = earlier.at(-1);
  if (past.shape !== now.shape) return { status: 'broken', reason: 'provider', before: past.shape, after: now.shape };
  const { count, difference } = commonPrefix(past, now);
  const settings = changedSettings(past, now);
  const result = {
    shape: now.shape,
    settings,
    tools: null,
    difference: null,
    continues: !difference && count === past.blocks.length,
    tokens: { same: sum(now.blocks.slice(0, count)), rest: sum(now.blocks.slice(count)), total: sum(now.blocks) },
    cache: null,
  };
  const [was, is] = [past.blocks[count], now.blocks[count]];
  if (difference || was) {
    // When one request runs out of tools first, a tool is compared with a system block. The earlier section is the one that changed.
    const section = SECTIONS.find((name) => was?.section === name || is?.section === name);
    const at = is?.section === section ? is : was;
    result.difference = difference ? { ...difference, section, path: pathOf(at, difference) } : { kind: 'shorter', section, path: at.path };
    if (section === 'tools') result.tools = toolChange(past, now);
    if (difference?.kind === 'text') {
      const before = (leaf(is.value, difference.path) ?? '').slice(0, difference.index);
      result.tokens.same += Math.round(Math.min(is.tokens, estimateTokens(before)));
      result.tokens.rest = Math.max(0, result.tokens.total - result.tokens.same);
    }
  }

  if (now.shape === 'anthropic') {
    const { entry, tooFar } = findEntry(earlier, now);
    result.cache = {
      minimum: minimumTokens(now.model),
      markersBefore: earlier.reduce((n, r) => n + breakpoints(r).length, 0), markersNow: breakpoints(now).length, tooFar,
      readUntil: entry < 0 ? null : now.blocks[entry].path, readTokens: entry < 0 ? 0 : sum(now.blocks.slice(0, entry + 1)),
      suggestion: suggestMarker(now, usablePrefix(past, now), entry),
    };
  }
  result.status = judge(result, past, count);
  return result;
}

/** The last block both requests share, when it is worth a marker and has none that helps yet. */
function suggestMarker({ blocks }, usable, entry) {
  const last = usable - 1;
  if (last < 0 || last <= entry) return null;
  const gain = sum(blocks.slice(entry + 1, last + 1));
  return gain < 256 ? null : { path: blocks[last].path, tokens: gain };
}

function judge(result, past, count) {
  const { difference, settings, cache } = result;
  if (difference?.section === 'messages') {
    const lastMessage = Math.max(...past.blocks.filter((b) => Number.isFinite(b.message)).map((b) => b.message));
    result.inLastMessage = (past.blocks[count]?.message ?? lastMessage) >= lastMessage; // another question after the same start
    // A different first message is most likely a different conversation, unless it is nearly the same text.
    const isFirst = count === past.blocks.findIndex((b) => b.section === 'messages');
    result.otherConversation = !result.inLastMessage && isFirst && !(difference.kind === 'text' && difference.similarity > 0.6);
  }
  if (settings.length || (cache && cache.readUntil === null)) return 'broken';
  return !difference || result.inLastMessage || result.otherConversation ? 'ok' : 'broken';
}

const pathOf = (block, { path }) => (block.plain ? block.path + path.replace(/^\.text/, '') : block.path + path);

function leaf(value, path) {
  let at = value;
  for (const m of path.matchAll(/\.([^.[\]]+)|\[(\d+)\]|\[("(?:[^"\\]|\\.)*")\]/g)) at = at?.[m[1] ?? (m[2] !== undefined ? Number(m[2]) : JSON.parse(m[3]))];
  return typeof at === 'string' ? at : null;
}
