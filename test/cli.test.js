import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpDir } from './helpers.js';

const CLI = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const run = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, ...opts });

test('--demo writes HTML and JSON and prints a summary', () => {
  const dir = tmpDir();
  const html = join(dir, 'r.html');
  const json = join(dir, 'r.json');
  const r = run(['--demo', '--out', html, '--json', json]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Session Doctor/);
  assert.match(r.stdout, /not your bill/);
  assert.ok(existsSync(html));
  const rep = JSON.parse(readFileSync(json, 'utf8'));
  assert.equal(rep.schema, 'ai-session-doctor/report@1');
  assert.equal(rep.sessions.length, 12);
  assert.ok(readFileSync(html, 'utf8').startsWith('<!doctype html>'));
});

test('--share flag produces a share-safe report', () => {
  const dir = tmpDir();
  const json = join(dir, 'r.json');
  const r = run(['--demo', '--share', '--no-html', '--json', json, '--quiet']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(JSON.parse(readFileSync(json, 'utf8')).privacy, 'share');
});

test('no sessions -> exit code 2 with a helpful message', () => {
  const r = run([tmpDir(), '--no-html']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /No sessions found/);
});

test('bad arguments fail cleanly', () => {
  assert.equal(run(['--since', 'soonish', '--demo']).status, 1);
  assert.equal(run(['--bogus']).status, 1);
  assert.equal(run(['--pricing', join(tmpDir(), 'nope.json'), '--demo']).status, 1);
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--share/);
});
