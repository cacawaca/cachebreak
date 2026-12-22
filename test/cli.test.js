import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { claude, LONG, text } from './helpers.js';

const CLI = fileURLToPath(new URL('../bin/cachebreak.js', import.meta.url));

test('CLI: compares, lints, exit codes', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'cachebreak-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const save = (name, value) => writeFileSync(path.join(cwd, name), typeof value === 'string' ? value : JSON.stringify(value));
  const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { cwd, input, encoding: 'utf8' });
  save('a.json', claude());
  save('b.json', claude({ system: [text(`Now: 2026-12-22T10:15:03Z ${LONG}`, true)] }));
  save('log.json', { requests: [{ body: claude() }, { body: claude() }] });
  save('bad.json', '{');
  save('unclear.json', { model: 'local', messages: [{ role: 'user', content: 'x' }] });

  assert.equal(run(['a.json', 'a.json']).status, 0);
  const broken = run(['a.json', 'b.json']);
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /first difference: system\[0\]\.text, character 1[^]*BROKEN/);
  assert.equal(run(['a.json']).status, 0);
  assert.match(run(['b.json']).stdout, /volatile-timestamp/);
  assert.equal(run(['b.json']).status, 1);
  assert.equal(run(['b.json', '--ignore', 'volatile-timestamp']).status, 0);
  assert.match(run(['log.json']).stdout, /^log\.json#1 -> log\.json#2/);
  assert.equal(JSON.parse(run(['log.json', '--lint', '--json']).stdout).length, 2);
  assert.equal(run(['-'], JSON.stringify(claude())).status, 0);
  assert.equal(run(['unclear.json', '--provider', 'openai']).status, 0);

  for (const args of [[], ['--nope'], ['missing.json'], ['bad.json'], ['unclear.json'], ['a.json', '--provider', 'x']]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /^cachebreak: /);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  }
  assert.equal(run(['--help']).status, 0);
});
