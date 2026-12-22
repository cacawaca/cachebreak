/** Recognising text that is probably different in every request. */

const WORDS_NOW = String.raw`(?:now|today|current|currently|timestamp|generated|updated|rendered|session|started|local time|time|date|сейчас|сегодня|текущ\p{L}*|дата|время|создано|обновлено)`;
const EXAMPLE = /(?:e\.g\.|\bex\.|example|such as|\blike\b|format|sample|iso ?8601|rfc ?3339|between|since|released?|version|наприм|пример|формат|вида|верси)[^\n]{0,30}$/iu;

const DATE_TIME = String.raw`\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?`;
const UUID = String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`;

const ID_HINT = /(?:request|session|trace|correlation|conversation|run|user|nonce|uuid|запрос\p{L}*|сесси\p{L}*)[ _-]?(?:id)?\s*(?:[:=]|is\b)?\s*["'`]?$/iu;
// "created": "2026-..." inside a prompt is nearly always sample data that never changes.
const JSON_VALUE = /"[\w .-]+"\s*:\s*"?$/;

const PATTERNS = [
  { kind: 'timestamp', re: new RegExp(DATE_TIME, 'giu'), hint: new RegExp(String.raw`${WORDS_NOW}[^\n]{0,30}$`, 'iu') },
  { kind: 'timestamp', re: /(?<!\d|\d[.:])\d{1,2}:\d\d(?::\d\d)?(?: ?[ap]m)?(?![\d:])/giu, hint: /(?:\bnow|current time|local time|time is|сейчас|текущее время)[^\n]{0,20}$/iu },
  { kind: 'timestamp', re: /(?<![\d.])1[5-9]\d{8}(?:\d{3})?(?![\d.])/gu, hint: /(?:\bnow|time|timestamp|epoch|время)[^\n]{0,15}$/iu },
  { kind: 'date', re: /\d{4}-\d\d-\d\d(?![T\d])|\d{1,2}[./]\d{1,2}[./]\d{4}|(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,? )?(?:january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}(?:st|nd|rd|th)?,? \d{4}/giu, hint: /(?:\bnow|today|current date|date is|\bdate:|сегодня|текущая дата|дата:)[^\n]{0,25}$/iu },
  { kind: 'uuid', re: new RegExp(UUID, 'giu'), hint: ID_HINT },
  { kind: 'id', re: /(?<![\w-])(?:[a-z]{2,10}_)?(?=[a-z]*\d)(?=\d*[a-z])[a-z0-9]{12,}(?![\w-])/giu, hint: ID_HINT },
];
const FAKE_UUID = /^(?:0{8}-0{4}-|12345678-1234|123e4567-e89b|550e8400-e29b|(.)\1{7}-)/i;

/** Finds values in a static part of the prompt that look freshly generated: [{ kind, text, index }]. */
export function findVolatile(text) {
  const found = [];
  for (const { kind, re, hint } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      const before = text.slice(Math.max(0, m.index - 60), m.index);
      const overlaps = found.some((f) => m.index < f.index + f.text.length && f.index < m.index + m[0].length);
      if (overlaps || EXAMPLE.test(before) || JSON_VALUE.test(before) || !hint.test(before) || (kind === 'uuid' && FAKE_UUID.test(m[0]))) continue;
      found.push({ kind, text: m[0], index: m.index });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

const WHOLE = [
  ['timestamp', new RegExp(`^${DATE_TIME}$`, 'i')], ['timestamp', /^\d{1,2}:\d\d(:\d\d)?(\.\d+)?$/], ['timestamp', /^1[5-9]\d{8}(\d{3})?$/],
  ['date', /^\d{4}-\d\d-\d\d$|^\d{1,2}[./]\d{1,2}[./]\d{4}$/], ['uuid', new RegExp(`^${UUID}$`, 'i')], ['number', /^-?\d+([.,]\d+)?%?$/],
  ['id', /^(?:[a-z]+[_-])?(?=.*\d)(?=.*[a-z])[a-z0-9_-]{10,}$/i],
];

const NAMED_DATE = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\b(?:january|february|march|april|june|july|august|september|october|november|december)\b/i;

/** What kind of value two differing pieces of text are, or null. Here both are known to differ, so no hints are needed. */
export function kindOfChange(a, b) {
  const clean = (s) => s.replace(/^[\s"'`([{<]+|[\s"'`)\]}>.,;:!?]+$/g, '');
  const hit = WHOLE.find(([, re]) => re.test(clean(a)) && re.test(clean(b)));
  if (hit) return hit[0];
  if (NAMED_DATE.test(a) && NAMED_DATE.test(b)) return 'date';
  return a.replace(/\s+/g, '') === b.replace(/\s+/g, '') ? 'whitespace' : null;
}
