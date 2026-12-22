#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { compareRequests, detectShape, formatComparison, formatLint, lintRequest, parseRequests, readRequest, RequestError } from '../src/index.js';

const USAGE = `cachebreak - find out why prompt caching misses

Usage:
  cachebreak first.json second.json [...]   compare requests in the order they were sent
  cachebreak log.jsonl                      the same for a file with several requests
  cachebreak request.json                   look for usual cache killers in one request

A request is the JSON body sent to the Anthropic Messages API or to OpenAI's Chat Completions or Responses API.
Use - to read from stdin. Nothing is sent anywhere.

Options:
  --lint                 check each request on its own, also when there are several
  --provider <name>      anthropic or openai, when it cannot be told from the request
  --ignore <rules>       comma-separated lint rules to leave out
  --json                 machine-readable output
  --version, --help

Exit codes: 0 the cache can work, 1 a break or a cache killer was found, 2 bad usage or a bad file.
Token numbers are estimates (UTF-8 bytes / 4).
`;

class UsageError extends Error {}

function load(file) {
  let text;
  try { text = readFileSync(file === '-' ? 0 : file, 'utf8'); } catch (e) { throw new RequestError(`${file}: ${e.code === 'ENOENT' ? 'file not found' : e.message}`); }
  const name = file === '-' ? 'stdin' : path.basename(file);
  try { return parseRequests(text).map((body, i, all) => ({ body, name: all.length > 1 ? `${name}#${i + 1}` : name })); } catch (e) {
    if (e instanceof RequestError) e.message = `${file}: ${e.message}`;
    throw e;
  }
}

function read({ body, name }, provider) {
  let shape = detectShape(body);
  if (provider === 'anthropic') shape = 'anthropic';
  if (provider === 'openai' && !shape?.startsWith('openai')) shape = body?.input === undefined ? 'openai-chat' : 'openai-responses';
  try { return { ...readRequest(body, shape), name }; } catch (e) {
    if (e instanceof RequestError) e.message = `${name}: ${e.message}`;
    throw e;
  }
}

function main() {
  let values, files;
  try {
    ({ values, positionals: files } = parseArgs({
      allowPositionals: true,
      options: {
        lint: { type: 'boolean' }, provider: { type: 'string' }, ignore: { type: 'string', multiple: true, default: [] }, json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
      },
    }));
  } catch (e) { throw new UsageError(e.message); }
  if (values.help) { process.stdout.write(USAGE); return 0; }
  if (values.version) { console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); return 0; }
  if (!files.length) throw new UsageError('a request file is needed');
  if (values.provider !== undefined && !['anthropic', 'openai'].includes(values.provider)) throw new UsageError('--provider must be anthropic or openai');

  const requests = files.flatMap(load).map((r) => read(r, values.provider));
  const sections = values.lint || requests.length === 1 ? lintAll(requests, values.ignore) : compareAll(requests);
  if (values.json) console.log(JSON.stringify(sections.map((s) => s.data), null, 2));
  else console.log(sections.map((s) => s.text).join('\n\n'));
  return sections.some((s) => s.bad) ? 1 : 0;
}

function lintAll(requests, ignore) {
  const ignored = new Set(ignore.flatMap((s) => s.split(',')).map((s) => s.trim()));
  return requests.map((r) => {
    const findings = lintRequest(r).filter((f) => !ignored.has(f.rule));
    return { data: { request: r.name, shape: r.shape, findings }, text: formatLint(findings, r.name, r), bad: findings.some((f) => f.severity !== 'info') };
  });
}

function compareAll(requests) {
  return requests.slice(1).map((now, i) => {
    const names = [requests[i].name, now.name];
    const result = compareRequests(requests.slice(0, i + 1), now);
    return { data: { from: names[0], to: names[1], ...result }, text: formatComparison(result, names), bad: result.status !== 'ok' };
  });
}

try { process.exitCode = main(); } catch (e) {
  if (!(e instanceof UsageError || e instanceof RequestError)) throw e;
  process.stderr.write(`cachebreak: ${e.message}\n${e instanceof UsageError ? `\n${USAGE}` : ''}`);
  process.exitCode = 2;
}
