/** Usual cache killers that can be seen in a single request. */
import { breakpoints } from './compare.js';
import { instructionsComeLast, minimumTokens } from './request.js';
import { findVolatile } from './volatile.js';

const MAX_BREAKPOINTS = 4;
const CLEARLY = 0.6;
const LABEL = { timestamp: 'a timestamp', date: 'the current date', uuid: 'a UUID', id: 'an id' };

export function lintRequest(request) {
  const findings = [];
  const add = (severity, rule, path, message) => findings.push({ severity, rule, path, message });
  for (const block of request.blocks) {
    // Later messages are history: a timestamp there was sent once and stays as it is.
    if (block.section === 'messages') continue;
    for (const [path, text] of texts(block.value, block.path, block.plain)) {
      for (const v of findVolatile(text).slice(0, 3)) {
        const every = v.kind === 'date' ? 'changes every day' : 'is probably different in every request';
        add('warn', `volatile-${v.kind}`, path, `${LABEL[v.kind]} ("${v.text}") ${every}, and nothing after it can be reused. Move it to the last message`);
      }
    }
  }
  if (request.shape === 'anthropic') lintMarkers(request, add);
  lintLength(request, add);
  if (request.shape === 'openai-responses' && instructionsComeLast(request.model) && request.blocks.some((b) => b.late)) {
    add('info', 'late-instructions', 'instructions', 'since GPT-6.2, "instructions" comes after "input" and is never cached. Put reusable instructions into a developer message at the start of "input"');
  }
  return findings;
}

function lintMarkers(request, add) {
  const { blocks, auto } = request;
  const marked = blocks.filter((b) => b.marker);
  if (!marked.length && !auto) {
    add('warn', 'no-breakpoint', null, 'there is no cache_control, so nothing is written to the cache. Mark the last block that stays the same, or set cache_control at the top level');
    return;
  }
  const count = marked.length + (auto && marked.length >= MAX_BREAKPOINTS ? 1 : 0);
  if (count > MAX_BREAKPOINTS) add('error', 'too-many-breakpoints', null, `${marked.length} cache_control markers${auto ? ' plus the automatic one' : ''}; the API allows ${MAX_BREAKPOINTS} and answers with a 400 error`);
  for (const b of marked) {
    if (['thinking', 'redacted_thinking'].includes(b.kind)) add('error', 'bad-breakpoint', b.path, 'thinking blocks cannot carry cache_control');
    if (b.kind === 'text' && b.value.text === '') add('error', 'bad-breakpoint', b.path, 'an empty text block cannot be cached');
  }
  const ttl = (marker) => marker?.ttl ?? '5m';
  const short = marked.findIndex((b) => ttl(b.marker) === '5m');
  const longAfter = short < 0 ? undefined : marked.slice(short).find((b) => ttl(b.marker) === '1h');
  if (longAfter) add('error', 'ttl-order', longAfter.path, `a 1h marker comes after a 5m marker (${marked[short].path}); longer lifetimes must come first`);
  if (auto && blocks.at(-1)?.marker && ttl(blocks.at(-1).marker) !== ttl(auto)) add('error', 'ttl-conflict', blocks.at(-1).path, 'the last block has another ttl than the top-level cache_control; the API answers with a 400 error');

}

function lintLength(request, add) {
  const minimum = minimumTokens(request.model);
  const until = request.shape === 'anthropic' ? Math.max(-1, ...breakpoints(request)) : request.blocks.length - 1;
  if (!minimum || until < 0) return;
  const tokens = Math.round(request.blocks.slice(0, until + 1).reduce((n, b) => n + b.tokens, 0));
  // The estimate is rough, so speak up only when the prompt is clearly too short.
  if (tokens < minimum * CLEARLY) add('info', 'below-minimum', request.blocks[until].path, `only ~${tokens} tokens up to here; ${request.model} caches nothing below ${minimum}, and gives no error`);
}

/** Every string in a value with its path. `plain`: the block was a bare string in the request, so there is no `.text` to show. */
function* texts(value, path, plain) {
  if (typeof value === 'string') yield [path, value];
  else if (Array.isArray(value)) for (const [i, v] of value.entries()) yield* texts(v, `${path}[${i}]`);
  else if (value !== null && typeof value === 'object') for (const [k, v] of Object.entries(value)) if (k !== 'type') yield* texts(v, plain ? path : `${path}.${k}`);
}
