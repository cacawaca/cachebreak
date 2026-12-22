/** Finding the first place where two values differ. */
import { kindOfChange } from './volatile.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const CONTEXT = 32;
const MAX_PIECE = 70;

/** Parts of a block where the order of keys is sent to the model as it is. */
const ORDERED = new Set(['input', 'input_schema', 'parameters', 'schema']);

/**
 * First difference between two JSON values as { path, kind, ... } or null.
 * `ordered`: inside tool schemas and tool inputs, the order of keys counts too.
 */
export function firstDifference(a, b, path = '', ordered = false) {
  if (typeof a === 'string' && typeof b === 'string') return a === b ? null : { path, ...textDifference(a, b) };
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (i >= a.length || i >= b.length) return { path: `${path}[${i}]`, kind: i < b.length ? 'added' : 'removed', before: a[i], after: b[i] };
      const d = firstDifference(a[i], b[i], `${path}[${i}]`, ordered);
      if (d) return d;
    }
    return null;
  }
  if (isObject(a) && isObject(b)) return objectDifference(a, b, path, ordered);
  return Object.is(a, b) ? null : { path, kind: 'value', before: a, after: b };
}

function objectDifference(a, b, path, ordered) {
  const at = (key) => (/^[\p{L}_$][\p{L}\p{N}_$-]*$/u.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`);
  const keysA = Object.keys(a), keysB = Object.keys(b);
  for (const key of keysA) {
    if (!Object.hasOwn(b, key)) return { path: at(key), kind: 'removed', before: a[key] };
    const d = firstDifference(a[key], b[key], at(key), ordered || ORDERED.has(key));
    if (d) return d;
  }
  const extra = keysB.find((key) => !Object.hasOwn(a, key));
  if (extra !== undefined) return { path: at(extra), kind: 'added', after: b[extra] };
  if (ordered && keysA.some((key, i) => key !== keysB[i])) return { path, kind: 'key-order', before: keysA, after: keysB };
  return null;
}

/** Where two texts part, with the changed piece widened to whole words and some context. */
export function textDifference(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  const index = start;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  // Widen to word borders, so that "10:15:03" is shown instead of "3".
  while (start > 0 && /\S/.test(a[start - 1])) start--;
  while (end > 0 && /\S/.test(a[a.length - end])) end--;
  const cut = (s) => ({ piece: s.slice(start, s.length - end), context: s.slice(Math.max(0, start - CONTEXT), start), more: start > CONTEXT, tail: s.slice(s.length - end, s.length - end + CONTEXT) });
  const before = cut(a), after = cut(b);
  return { kind: 'text', index, change: kindOfChange(before.piece, after.piece) ?? (after.piece.length && !before.piece.length ? 'text added' : before.piece.length && !after.piece.length ? 'text removed' : null), before, after, similarity: 1 - Math.max(a.length - end - start, b.length - end - start) / Math.max(a.length, b.length) };
}

const oneLine = (s) => s.replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
export const shorten = (s, max = MAX_PIECE) => (s.length > max ? `${s.slice(0, max)}...` : s);

/** `...Current time: >>10:15:03<<. Answer` */
export function showPiece({ piece, context, more, tail }) {
  return `${more ? '...' : ''}${oneLine(context)}>>${oneLine(shorten(piece))}<<${oneLine(tail)}`;
}
