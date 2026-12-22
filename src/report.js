/** Text output. */
import { shorten, showPiece } from './diff.js';

const short = (v) => (v === undefined ? '(not set)' : shorten(typeof v === 'string' ? v : JSON.stringify(v), 90));
const share = (n, total) => (total ? ` (${Math.round((n / total) * 100)}%)` : '');

const ADVICE = {
  timestamp: 'Move the time after everything that should be cached, for example into the last message.',
  date: 'Move the date after everything that should be cached, for example into the last message.',
  uuid: 'Take the id out of the prompt, or move it into the last message.',
  id: 'Take the id out of the prompt, or move it into the last message.',
  number: 'If this number changes with every request, move it into the last message.',
  whitespace: 'Only whitespace differs. Build the text in the same way every time.',
};

function advice(r) {
  const { difference: d } = r;
  if (r.tools?.reordered) return 'The tools are the same but in another order. Sort them, for example by name, before sending.';
  if (r.tools) return 'Send the same tool list with every request. To forbid a tool for one turn, say so in the last message instead of removing it.';
  if (d?.kind === 'key-order') return 'Only the order of the keys differs. Serialise JSON with sorted keys.';
  if (ADVICE[d?.change]) return ADVICE[d.change];
  if (d && d.section !== 'messages') return 'This part should stay the same in every request. Move what changes into the last message.';
  // The conversation is fine, but the entry was written at a block that changes every time.
  if (r.cache?.readUntil === null && r.inLastMessage) return 'Entries are written only at a cache_control. Put one at the end of the part that stays the same.';
  if (d) return 'Append to the history instead of rewriting it: send earlier messages back exactly as they were.';
  return null;
}

function describeDifference(r, names) {
  const d = r.difference;
  const out = [];
  if (r.tools?.added || r.tools?.removed) {
    out.push(`first difference: ${d.path}`);
    if (r.tools.added?.length) out.push(`  only in ${names[1]}: ${short(r.tools.added.join(', '))}`);
    if (r.tools.removed?.length) out.push(`  only in ${names[0]}: ${short(r.tools.removed.join(', '))}`);
  } else if (d.kind === 'text') {
    out.push(`first difference: ${d.path}, character ${d.index + 1}${d.change ? ` (${d.change})` : ''}`, `  ${names[0]}: ${showPiece(d.before)}`, `  ${names[1]}: ${showPiece(d.after)}`);
  } else if (d.kind === 'shorter') out.push(`${names[1]} ends where ${names[0]} goes on with ${d.path}`);
  else out.push(`first difference: ${d.path}${d.kind === 'key-order' ? ' (order of keys)' : ''}`, `  ${names[0]}: ${short(d.before)}`, `  ${names[1]}: ${short(d.after)}`);
  return out;
}

export function formatComparison(r, names) {
  const out = [`${names[0]} -> ${names[1]}`];
  if (r.reason === 'provider') return [...out, `  not comparable: ${r.before} and ${r.after} requests`].join('\n');
  for (const s of r.settings) out.push(`changed setting: ${s.name}, ${short(s.before)} -> ${short(s.after)}${s.note ? ` (${s.note})` : ''}`);
  if (r.difference) out.push(...describeDifference(r, names));
  else out.push(r.tokens.rest ? `${names[1]} starts with everything from ${names[0]} and adds to it` : 'the prompts are identical');
  out.push(`the same up to there: ~${r.tokens.same} tokens${share(r.tokens.same, r.tokens.total)}, from there on: ~${r.tokens.rest}`);
  if (r.cache) out.push(cacheLine(r));
  if (r.cache?.suggestion && r.cache.markersNow < 4) out.push(`hint: cache_control on ${r.cache.suggestion.path} would let later requests reuse ~${r.cache.suggestion.tokens} more tokens`);
  if (r.otherConversation) out.push('The first message is different, so this looks like another conversation with the same start.');
  const tip = r.status === 'broken' ? advice(r) : null;
  if (tip) out.push(tip);
  out.push(r.status === 'ok' ? 'OK' : 'BROKEN');
  return out.join('\n');
}

function cacheLine({ cache, settings }) {
  if (cache.readUntil) {
    const short = cache.minimum && cache.readTokens < cache.minimum * 0.6 ? `, but this model caches nothing below ${cache.minimum}` : '';
    return `cache: can be read up to ${cache.readUntil} (~${cache.readTokens} tokens${short})`;
  }
  if (!cache.markersBefore || !cache.markersNow) return `cache: nothing to read, ${cache.markersBefore ? 'this request has' : 'the earlier request had'} no cache_control`;
  if (cache.tooFar) return 'cache: nothing found. The entry is more than 20 blocks before the next cache_control; add a second marker closer to it';
  return settings.length ? 'cache: nothing can be read, because of the changed setting or the difference above' : 'cache: nothing can be read, every cache_control of the earlier request is at or after the difference';
}

const MARK = { error: 'ERROR', warn: 'warn ', info: 'info ' };
export function formatLint(findings, name, request) {
  const total = Math.round(request.blocks.reduce((n, b) => n + b.tokens, 0));
  const lines = findings.map((f) => `${MARK[f.severity]} [${f.rule}] ${f.path ? `${f.path}: ` : ''}${f.message}`);
  return [`${name} (${request.shape}, ~${total} tokens)`, ...(lines.length ? lines : ['no usual cache killers found'])].join('\n');
}
