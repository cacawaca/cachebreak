import { compareRequests, readRequest } from '../src/index.js';

export const EPHEMERAL = { type: 'ephemeral' };
export const LONG = 'Refunds are possible within 30 days after delivery. '.repeat(60);
export const text = (t, mark) => ({ type: 'text', text: t, ...(mark ? { cache_control: EPHEMERAL } : {}) });
export const tool = (name, extra = {}) => ({ name, description: `Does ${name}.`, input_schema: { type: 'object', properties: { id: { type: 'string' } } }, ...extra });
export const claude = (over = {}) => ({ model: 'claude-opus-5-6', max_tokens: 100, tools: [tool('a'), tool('b')], system: [text(LONG, true)], messages: [{ role: 'user', content: 'Hello' }], ...over });

/** Compares the last body with the ones before it. */
export const compare = (...bodies) => { const all = bodies.map((b) => readRequest(b)); return compareRequests(all.slice(0, -1), all.at(-1)); };
