// Diagnostic accuracy: each rule fires on the pattern it describes and stays
// quiet on the legitimate look-alike.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAll, findDuplicateCalls, findRedundantReads, findRetryLoops } from '../src/analyze.js';
import { loadSessions } from '../src/load.js';
import { PriceBook } from '../src/pricing.js';
import { claude, claudeCall, codex, tmpDir, writeJsonl } from './helpers.js';

const prices = new PriceBook();
async function load(lines, name = 'p/sess-1.jsonl') {
  const dir = tmpDir();
  writeJsonl(dir, name, lines);
  const { sessions } = await loadSessions({ paths: [dir] });
  return sessions[0];
}
const rules = (a) => a.findings.map((f) => f.rule);
const W = '/home/u/proj/';

test('redundant reads: same file twice with no edit is redundant', async () => {
  const c = claude();
  const s = await load([c.prompt(0),
    ...claudeCall(c, 1, 'a', 'Read', { file_path: W + 'a.ts' }),
    ...claudeCall(c, 3, 'b', 'Read', { file_path: W + 'a.ts' }),
    ...claudeCall(c, 5, 'c', 'Read', { file_path: W + 'a.ts' })]);
  const r = findRedundantReads(s);
  assert.equal(r.events.length, 2);
  assert.deepEqual(r.perPath.map((p) => [p.path, p.reads, p.redundant]), [[W + 'a.ts', 3, 2]]);
});

test('redundant reads: not after an edit, a compaction, or for a different range', async () => {
  const c = claude();
  const s = await load([c.prompt(0),
    ...claudeCall(c, 1, 'a', 'Read', { file_path: W + 'a.ts' }),
    ...claudeCall(c, 3, 'e', 'Edit', { file_path: W + 'a.ts' }),
    ...claudeCall(c, 5, 'b', 'Read', { file_path: W + 'a.ts' }),
    c.compact(7),
    ...claudeCall(c, 8, 'c', 'Read', { file_path: W + 'a.ts' }),
    ...claudeCall(c, 10, 'd', 'Read', { file_path: W + 'b.ts', offset: 1, limit: 50 }),
    ...claudeCall(c, 12, 'f', 'Read', { file_path: W + 'b.ts', offset: 51, limit: 50 })]);
  assert.equal(findRedundantReads(s).events.length, 0);
});

test('redundant reads: a failed edit does not count as a change; full read covers a later range read', async () => {
  const c = claude();
  const s = await load([c.prompt(0),
    ...claudeCall(c, 1, 'a', 'Read', { file_path: W + 'a.ts' }),
    ...claudeCall(c, 3, 'e', 'Edit', { file_path: W + 'a.ts' }, { result: 'String to replace not found in file.', error: true }),
    ...claudeCall(c, 5, 'b', 'Read', { file_path: W + 'a.ts', offset: 10, limit: 5 })]);
  assert.equal(findRedundantReads(s).events.length, 1);
});

test('redundant reads in Codex shell commands, keyed by range; apply_patch resets', async () => {
  const x = codex();
  const s = await load([...x.meta(0), ...x.user(1),
    ...x.shell(2, 'a', "sed -n '1,100p' m.py"),
    ...x.shell(4, 'b', "sed -n '100,200p' m.py"),
    ...x.shell(6, 'c', "sed -n '1,100p' m.py"),
    ...x.patch(8, 'p', 'm.py'),
    ...x.shell(10, 'd', "sed -n '1,100p' m.py")], 'rollout-2026-11-10T10-00-00-11111111-2222-4333-8444-555555555555.jsonl');
  const r = findRedundantReads(s);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].range, 'sed -n 1,100p');
});

test('duplicate calls: identical successful searches without edits; rejected/failed calls excluded', async () => {
  const c = claude();
  const s = await load([c.prompt(0),
    ...claudeCall(c, 1, 'a', 'Grep', { pattern: 'foo' }),
    ...claudeCall(c, 3, 'b', 'Grep', { pattern: 'foo' }),
    ...claudeCall(c, 5, 'c', 'Grep', { pattern: 'foo' }),
    ...claudeCall(c, 7, 'e', 'Edit', { file_path: W + 'a.ts' }),
    ...claudeCall(c, 9, 'd', 'Grep', { pattern: 'foo' }),
    ...claudeCall(c, 11, 'r1', 'Bash', { command: 'git push' }, { result: "The user doesn't want to proceed with this tool use.", error: true }),
    ...claudeCall(c, 13, 'r2', 'Bash', { command: 'git push' }, { result: "The user doesn't want to proceed with this tool use.", error: true })]);
  const d = findDuplicateCalls(s);
  assert.equal(d.repeats, 2, 'only the two repeats before the edit');
});

test('retry loops: blind identical retries vs. retries after a fix', async () => {
  const c = claude();
  const fail = { result: 'FAIL\nError: Exit code 1', error: true };
  const blind = await load([c.prompt(0),
    ...claudeCall(c, 1, 'a', 'Bash', { command: 'npm test' }, fail),
    ...claudeCall(c, 3, 'b', 'Bash', { command: 'npm test' }, fail),
    ...claudeCall(c, 5, 'c', 'Bash', { command: 'npm test' }, fail)]);
  assert.equal(findRetryLoops(blind).blindCount, 2);

  const c2 = claude();
  const fixed = await load([c2.prompt(0),
    ...claudeCall(c2, 1, 'a', 'Bash', { command: 'npm test' }, fail),
    ...claudeCall(c2, 3, 'e', 'Edit', { file_path: W + 'a.ts' }),
    ...claudeCall(c2, 5, 'b', 'Bash', { command: 'npm test' }, fail),
    ...claudeCall(c2, 7, 'e2', 'Edit', { file_path: W + 'a.ts' }),
    ...claudeCall(c2, 9, 'c', 'Bash', { command: 'npm test' })]);
  const r = findRetryLoops(fixed);
  assert.equal(r.blindCount, 0, 'retrying after an edit is normal iteration');
  assert.equal(r.stuck.length, 0);
  assert.ok(!rules(analyzeAll([fixed], prices).analyzed[0]).includes('retry-loops'));
});

test('context pressure, compaction and cache rebuild after an idle gap', async () => {
  const c = claude();
  const big = (ctx, read, write) => ({ input_tokens: ctx - read - write, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 500 });
  const s = await load([c.prompt(0),
    c.assistant(10, { id: 'r1', usage: big(100000, 0, 99000) }),
    c.assistant(20, { id: 'r2', usage: big(120000, 99000, 20000) }),
    c.assistant(20 + 30 * 60, { id: 'r3', usage: big(185000, 0, 184000) }), // 30 min idle -> rebuild, 92.5% of 200k
    c.compact(20 + 30 * 60 + 5, 'auto', 185000),
    c.assistant(20 + 30 * 60 + 10, { id: 'r4', usage: big(30000, 0, 29000) })]);
  const a = analyzeAll([s], prices).analyzed[0];
  const byRule = Object.fromEntries(a.findings.map((f) => [f.rule, f]));
  assert.equal(a.metrics.context.peak, 185000);
  assert.equal(a.metrics.context.window, 200000);
  assert.equal(byRule['context-pressure'].severity, 'medium');
  assert.equal(byRule['context-pressure'].basis, 'mixed', 'window from model table is an assumption');
  assert.equal(byRule['auto-compaction'].summary.startsWith('1 automatic'), true);
  assert.equal(byRule['cache-rebuilds'].evidence.length, 1);
  assert.equal(byRule['cache-rebuilds'].evidence[0].value, 184000);
  assert.equal(a.metrics.compactions.inferred, 0, 'recorded compaction is not double counted as inferred');
});

test('window larger than the model table is inferred from observed context', async () => {
  const c = claude();
  const s = await load([c.prompt(0), c.assistant(1, { id: 'x', usage: { input_tokens: 5, cache_read_input_tokens: 400000, cache_creation_input_tokens: 0 } })]);
  const a = analyzeAll([s], prices).analyzed[0];
  assert.equal(a.metrics.context.window, 1000000);
  assert.equal(a.metrics.context.windowSource, 'inferred');
});

test('context jumps are attributed to the tool results in between', async () => {
  const c = claude();
  const s = await load([c.prompt(0),
    c.assistant(1, { id: 'q1', usage: { input_tokens: 10, cache_read_input_tokens: 20000 }, content: [c.toolUse('big', 'Read', { file_path: W + 'dump.json' })] }),
    c.result(2, 'big', 'x'.repeat(160000)),
    c.assistant(3, { id: 'q2', usage: { input_tokens: 10, cache_read_input_tokens: 20000, cache_creation_input_tokens: 40100 } })]);
  const a = analyzeAll([s], prices).analyzed[0];
  const f = a.findings.find((x) => x.rule === 'context-jumps');
  assert.ok(f);
  assert.equal(f.evidence[0].contributors[0].target.path, W + 'dump.json');
  assert.equal(f.evidence[0].contributors[0].tokens, 40000);
  assert.ok(a.findings.some((x) => x.rule === 'large-tool-outputs'));
});

test('a short healthy session produces no findings', async () => {
  const c = claude();
  const s = await load([c.prompt(0),
    ...claudeCall(c, 1, 'g', 'Grep', { pattern: 'formatPrice' }, { usage: { cache_read_input_tokens: 18000 } }),
    ...claudeCall(c, 3, 'r', 'Read', { file_path: W + 'money.ts' }, { usage: { cache_read_input_tokens: 18100 } }),
    ...claudeCall(c, 5, 'e', 'Edit', { file_path: W + 'money.ts' }, { usage: { cache_read_input_tokens: 18300 } }),
    ...claudeCall(c, 7, 't', 'Bash', { command: 'npm test -- money' }, { usage: { cache_read_input_tokens: 18500 } })]);
  const a = analyzeAll([s], prices).analyzed[0];
  assert.deepEqual(rules(a), []);
});

test('bundled examples: every planted issue is detected', async () => {
  const { DEMO_DIR } = await import('../src/index.js');
  const { sessions } = await loadSessions({ paths: [DEMO_DIR] });
  const res = analyzeAll(sessions, prices);
  const found = new Set(res.analyzed.flatMap((a) => rules(a)));
  for (const r of ['context-pressure', 'auto-compaction', 'context-jumps', 'large-tool-outputs', 'redundant-reads', 'duplicate-calls', 'retry-loops', 'edit-mismatches', 'high-failure-rate', 'cache-rebuilds', 'model-switches', 'user-rejections', 'api-errors', 'long-context-load', 'bookkeeping-turns']) {
    assert.ok(found.has(r), 'missing ' + r);
  }
  const healthy = res.analyzed.find((a) => a.session.id.startsWith('b2e1'));
  assert.deepEqual(rules(healthy), [], 'the healthy demo session stays clean');
  const codexF = res.analyzed.find((a) => a.session.id.startsWith('f6a5'));
  assert.ok(rules(codexF).includes('redundant-reads'));
});
