/**
 * Turns a request body into the list of blocks a provider reads, in the order that matters for the cache.
 *
 * Anthropic: tools, system, messages.
 *   https://platform.claude.com/docs/en/build-with-claude/prompt-caching#structuring-your-prompt
 * OpenAI: tools and schemas come before the messages; since GPT-6.2 the Responses API puts `instructions` after the input.
 *   https://developers.openai.com/api/docs/guides/prompt-caching
 */

export class RequestError extends Error {}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MEDIA = new Set(['image', 'document', 'image_url', 'input_image', 'input_file', 'file', 'input_audio']);
const MEDIA_TOKENS = 1500; // an image or a document: its real size cannot be seen from the request
const MARKERS = ['cache_control', 'prompt_cache_breakpoint'];

/** Requests in a file: one body, an array, JSONL, or a log with {"requests": [{"body": ...}]} such as fakellm's. */
export function parseRequests(text) {
  const source = text.replace(/^\uFEFF/, '');
  let value;
  try { value = JSON.parse(source); } catch (whole) {
    const lines = source.split(/\r?\n/).map((l, i) => [l.trim(), i + 1]).filter(([l]) => l);
    if (lines.length < 2 || !lines[0][0].endsWith('}')) throw new RequestError(`not valid JSON: ${whole.message}`);
    value = lines.map(([line, n]) => { try { return JSON.parse(line); } catch (e) { throw new RequestError(`line ${n}: not valid JSON: ${e.message}`); } });
  }
  const list = Array.isArray(value) ? value : Array.isArray(value?.requests) ? value.requests : [value];
  if (!list.length) throw new RequestError('there are no requests');
  return list.map((entry) => (isObject(entry?.body) ? entry.body : entry));
}

/** 'anthropic', 'openai-chat' or 'openai-responses'; null when the request could be either. */
export function detectShape(body) {
  if (!isObject(body)) return null;
  if (!Array.isArray(body.messages)) return body.input !== undefined ? 'openai-responses' : null;
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const blocks = body.messages.flatMap((m) => (Array.isArray(m?.content) ? m.content : []));
  if (body.system !== undefined || body.anthropic_version !== undefined || body.cache_control !== undefined || tools.some((t) => t?.input_schema)
    || blocks.some((b) => ['tool_use', 'tool_result', 'thinking'].includes(b?.type) || b?.cache_control)) return 'anthropic';
  if (tools.some((t) => t?.function) || body.messages.some((m) => ['developer', 'tool'].includes(m?.role) || m?.tool_calls) || blocks.some((b) => b?.type === 'image_url')) return 'openai-chat';
  if (/claude/i.test(body.model ?? '')) return 'anthropic';
  if (/^(ft:)?(gpt|o\d|chatgpt)/i.test(body.model ?? '') || body.messages[0]?.role === 'system') return 'openai-chat';
  return null;
}

/** Copy without cache markers: they say where to cache, they are not part of the prompt. */
function withoutMarkers(value) {
  if (Array.isArray(value)) return value.map(withoutMarkers);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([k]) => !MARKERS.includes(k)).map(([k, v]) => [k, withoutMarkers(v)]));
}

/** Estimated tokens: UTF-8 bytes / 4; images and documents count as a constant. */
export function estimateTokens(value) {
  if (typeof value === 'string') return Buffer.byteLength(value) / 4;
  if (Array.isArray(value)) return value.reduce((n, v) => n + estimateTokens(v), 0);
  if (!isObject(value)) return value === null || value === undefined ? 0 : 1;
  if (MEDIA.has(value.type) && !(value.source?.type === 'text')) return MEDIA_TOKENS;
  return Object.entries(value).reduce((n, [k, v]) => n + (k === 'type' ? 0 : estimateTokens(v) + (isObject(v) || Array.isArray(v) ? k.length / 4 : 0)), 0);
}

/**
 * @returns {{shape: string, model: string, blocks: object[], settings: object[], auto: object|null}}
 * A block is { path, section: 'tools'|'system'|'messages', kind, role, message, value, marker, tokens }.
 */
export function readRequest(body, shape = detectShape(body)) {
  if (!isObject(body)) throw new RequestError('a request must be a JSON object');
  if (!shape) throw new RequestError('cannot tell whether this is an Anthropic or an OpenAI request; pass --provider');
  const blocks = [];
  const add = (section, path, raw, extra = {}) => {
    const value = withoutMarkers(raw);
    blocks.push({ path, section, kind: raw?.type ?? null, role: null, message: null, value, marker: raw?.cache_control ?? raw?.prompt_cache_breakpoint ?? null, tokens: estimateTokens(value), ...extra });
  };
  const addContent = (section, path, content, extra) => {
    // A plain string and a single text block are the same prompt.
    if (typeof content === 'string') add(section, path, { type: 'text', text: content }, { ...extra, plain: true });
    else if (Array.isArray(content)) content.forEach((block, i) => add(section, `${path}[${i}]`, block, extra));
    else if (content !== undefined && content !== null) add(section, path, content, extra);
  };
  const list = (name) => {
    if (body[name] === undefined || body[name] === null) return [];
    if (!Array.isArray(body[name])) throw new RequestError(`"${name}" must be an array`);
    return body[name];
  };

  list('tools').forEach((tool, i) => add('tools', `tools[${i}]`, tool, { kind: 'tool', name: tool?.name ?? tool?.function?.name ?? tool?.type ?? null }));
  if (shape === 'anthropic') {
    addContent('system', 'system', body.system);
    list('messages').forEach((m, i) => addContent('messages', `messages[${i}].content`, m?.content, { role: m?.role ?? null, message: i }));
  } else if (shape === 'openai-chat') {
    addMessages('messages', list('messages'));
  } else {
    const late = instructionsComeLast(body.model);
    if (!late) addContent('system', 'instructions', body.instructions);
    addMessages('input', typeof body.input === 'string' ? [{ role: 'user', content: body.input }] : list('input'));
    if (late) addContent('messages', 'instructions', body.instructions, { message: Infinity, late: true });
  }
  return { shape, model: body.model ?? null, blocks, settings: readSettings(body, shape), auto: shape === 'anthropic' ? body.cache_control ?? null : null };

  function addMessages(name, messages) {
    let leading = true; // the system / developer messages at the start
    messages.forEach((m, i) => {
      leading &&= m?.role === 'system' || m?.role === 'developer';
      const where = { role: m?.role ?? null, message: i };
      const section = leading ? 'system' : 'messages';
      if (m?.content !== undefined) addContent(section, `${name}[${i}].content`, m.content, where);
      const { role, content, ...rest } = m ?? {};
      if (rest.type === 'message') delete rest.type;
      if (Object.keys(rest).length) add(section, `${name}[${i}]`, rest, { ...where, kind: m.type ?? (m.tool_calls ? 'tool_calls' : m.role) });
    });
  }
}

/** Models starting with GPT-6.2 append top-level `instructions` after `input`. */
export function instructionsComeLast(model) {
  const m = /gpt-(\d+)(?:\.(\d+))?/.exec(model ?? '');
  return m !== null && (Number(m[1]) > 6 || (Number(m[1]) === 6 && Number(m[2] ?? 0) >= 2));
}

const MINIMUMS = [
  [/(fable|mythos)-5|opus-5|sonnet-5-[56]|haiku-5-5/, 512],
  [/opus-4-[18]|sonnet-5|sonnet-4-6/, 1024],
  [/opus-4-7|mythos-preview/, 2048],
  [/opus-4-[56]|haiku-4-5/, 4096],
  [/gpt-(5\.[6-9]|[6-9])/, 1024],
];
/**
 * Prompts shorter than this are not cached; null for models that are not in the documentation. Read on 2026-12-22 from
 * https://platform.claude.com/docs/en/build-with-claude/prompt-caching#cache-limitations and
 * https://developers.openai.com/api/docs/guides/prompt-caching#summary-of-model-differences
 */
export const minimumTokens = (model) => MINIMUMS.find(([re]) => re.test(model ?? ''))?.[1] ?? null;

/**
 * Parameters outside the blocks that also decide whether a prefix can be reused. `keeps` names the sections that stay valid.
 * Anthropic: https://platform.claude.com/docs/en/build-with-claude/prompt-caching#what-invalidates-the-cache
 * OpenAI: https://developers.openai.com/api/docs/guides/prompt-caching#which-settings-affect-the-cached-prefix
 */
function readSettings(body, shape) {
  if (shape === 'anthropic') {
    const hasImage = JSON.stringify(body.messages ?? []).includes('"type":"image"');
    return [
      { name: 'model', value: body.model, keeps: [] },
      { name: 'speed', value: body.speed ?? 'standard', keeps: ['tools'] },
      { name: 'thinking', value: body.thinking, keeps: ['tools', 'system'], note: 'on some models it invalidates tools and system too' },
      { name: 'output_config.effort', value: body.output_config?.effort, keeps: ['tools', 'system'], note: 'on some models it invalidates tools and system too' },
      { name: 'tool_choice', value: body.tool_choice, keeps: ['tools', 'system'] },
      { name: 'images in messages', value: hasImage ? 'present' : 'none', keeps: ['tools', 'system'] },
    ];
  }
  const can = 'can change the start of the prompt';
  return [
    { name: 'model', value: body.model, keeps: [] },
    { name: 'parallel_tool_calls', value: body.parallel_tool_calls, keeps: [], note: can },
    { name: 'response format', value: body.text?.format ?? body.response_format, keeps: [], note: can },
    { name: 'reasoning effort', value: body.reasoning?.effort ?? body.reasoning_effort, keeps: [], note: can },
    { name: 'verbosity', value: body.text?.verbosity ?? body.verbosity, keeps: [], note: can },
    { name: 'prompt_cache_key', value: body.prompt_cache_key, keeps: [], note: 'each key is accounted for separately' },
    { name: 'service_tier', value: body.service_tier, keeps: [], note: 'reuse needs a compatible service tier' },
  ];
}
