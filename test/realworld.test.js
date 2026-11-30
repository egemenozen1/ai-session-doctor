// Regression tests for format details found while checking real (private, unpublished)
// logs. Every fixture here is synthetic and reproduces only the *shape* of what was seen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAll, findBookkeeping, findRedundantReads, replayCompaction } from '../src/analyze.js';
import { loadSessions } from '../src/load.js';
import { PriceBook } from '../src/pricing.js';
import { at, claude, claudeCall, codex, tmpDir, writeJsonl } from './helpers.js';

const prices = new PriceBook();
async function load(lines, name = 'p/sess-1.jsonl') {
  const dir = tmpDir();
  writeJsonl(dir, name, lines);
  return loadSessions({ paths: [dir] });
}
const ROLLOUT = 'rollout-2026-11-10T10-00-00-11111111-2222-4333-8444-555555555555.jsonl';

test('U+2028/U+2029 inside a JSON string do not split the line', async () => {
  const c = claude();
  const { sessions, sources } = await load([c.prompt(0, 'a b c'), c.assistant(1, { id: 'm1' })]);
  assert.equal(sources.malformed, 0);
  assert.equal(sessions[0].requests.length, 1);
  assert.equal(sessions[0].userTurns.length, 1);
});

test('Claude: system notifications are not prompts; replies to them count as bookkeeping', async () => {
  const c = claude();
  const note = (sec) => ({ ...c.prompt(sec, '<task-notification>agent finished</task-notification>'), origin: { kind: 'task-notification' } });
  const lines = [c.prompt(0, 'build it'), c.assistant(1, { id: 'a0', content: [c.toolUse('t0', 'Bash', { command: 'npm run build' })] }), c.result(2, 't0', 'ok')];
  for (let i = 0; i < 10; i++) lines.push(note(10 + i * 10), c.assistant(11 + i * 10, { id: 'n' + i, content: [{ type: 'text', text: 'noted' }] }));
  for (let i = 0; i < 3; i++) lines.push(c.assistant(200 + i * 5, { id: 'p' + i, content: [c.toolUse('poll' + i, 'TaskOutput', { task_id: 'x' })] }), c.result(201 + i * 5, 'poll' + i, 'running'));
  const { sessions } = await load(lines);
  const s = sessions[0];
  assert.equal(s.userTurns.length, 1);
  assert.equal(s.notifications.length, 10);
  const bk = findBookkeeping(s);
  assert.equal(bk.notification, 10);
  assert.equal(bk.polling, 3);
  const a = analyzeAll([s], prices).analyzed[0];
  assert.ok(a.findings.some((f) => f.rule === 'bookkeeping-turns'));
});

test('Claude: an edited_text_file attachment makes the next read legitimate', async () => {
  const c = claude();
  const W = '/home/u/proj/';
  const { sessions } = await load([c.prompt(0),
    ...claudeCall(c, 1, 'a', 'Read', { file_path: W + 'a.ts' }),
    { type: 'attachment', sessionId: 'sess-1', cwd: '/home/u/proj', timestamp: at(3), attachment: { type: 'edited_text_file', filename: W + 'a.ts', snippet: 'x' } },
    ...claudeCall(c, 5, 'b', 'Read', { file_path: W + 'a.ts' }),
    ...claudeCall(c, 7, 'c', 'Read', { file_path: W + 'a.ts' })]);
  const r = findRedundantReads(sessions[0]);
  assert.equal(r.events.length, 1, 'only the read after the second (unchanged) read is redundant');
  assert.ok(!JSON.stringify(sessions[0]).includes('snippet'), 'attachment content is not kept');
});

test('Claude: fast-mode requests are priced with the fast multiplier', async () => {
  const c = claude();
  const { sessions } = await load([c.prompt(0), c.assistant(1, { id: 'f', model: 'claude-opus-5-5', usage: { input_tokens: 1_000_000, output_tokens: 0, speed: 'fast' } })]);
  const a = analyzeAll(sessions, prices).analyzed[0];
  assert.equal(Math.round(a.metrics.cost * 100) / 100, 8);
});

test('Codex 0.17x: exec custom tool, CommandExecution exit codes, array outputs, cache writes, UserMessage items', async () => {
  const x = codex();
  const ev = (sec, item) => ({ timestamp: at(sec), type: 'event_msg', payload: { type: 'item_completed', item } });
  const exec = (sec, id, cmd, exit, out) => [
    { timestamp: at(sec), type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: id, input: cmd } },
    ev(sec + 1, { type: 'CommandExecution', id: 'other-' + id, command: cmd, exit_code: exit, status: exit ? 'failed' : 'completed', duration: { secs: 2, nanos: 0 } }),
    { timestamp: at(sec + 1), type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: id, output: out } },
  ];
  const lines = [...x.meta(0),
    ev(1, { type: 'UserMessage', content: [{ type: 'text', text: 'fix the build' }] }),
    { timestamp: at(1), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>x</environment_context>' }] } },
    ...exec(2, 'c1', 'npm test', 1, 'Wall time: 1.2 seconds\nOutput:\nls: cannot access x: No such file or directory'),
    ...exec(5, 'c2', 'ls', 0, [{ type: 'input_text', text: 'a'.repeat(4000) }]),
    { timestamp: at(8), type: 'response_item', payload: { type: 'function_call', name: 'wait', arguments: '{"cell_id":"1","yield_time_ms":1000}', call_id: 'w1' } },
    { timestamp: at(9), type: 'response_item', payload: { type: 'function_call_output', call_id: 'w1', output: [{ type: 'input_text', text: 'still running' }] } },
    { timestamp: at(10), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 1000 }, last_token_usage: { input_tokens: 1000, cached_input_tokens: 600, cache_write_input_tokens: 300, output_tokens: 10 }, model_context_window: 400000 } } },
    { timestamp: at(11), type: 'response_item', payload: { type: 'compaction', encrypted_content: 'x' } },
    ev(11, { type: 'ContextCompaction', id: 'cc' }),
  ];
  const { sessions } = await load(lines, ROLLOUT);
  const s = sessions[0];
  assert.equal(s.userTurns.length, 1, 'UserMessage items are prompts; injected context is not');
  const [t1, t2, w] = s.tools;
  assert.deepEqual([t1.kind, t1.isError, t1.exitCode, t1.errorClass, t1.durationMs], ['shell', true, 1, 'not-found', 1200]);
  assert.deepEqual([t2.isError, t2.exitCode, t2.resultChars], [false, 0, 4000]);
  assert.deepEqual([w.kind, w.polling], ['meta', true]);
  assert.deepEqual([s.requests[0].input, s.requests[0].cacheRead, s.requests[0].cacheWrite, s.requests[0].context, s.requests[0].window], [100, 600, 300, 1000, 400000]);
  assert.equal(s.compactions.length, 1, 'item + event of one compaction are merged');
  assert.equal(t1.reqKey, s.requests[0].key, 'tool calls are linked to the response that made them');
  assert.ok(!('pendingClass' in t1));
});

test('Codex: compaction seeded before the first request is not a session compaction; auto-review role', async () => {
  const x = codex('11111111-2222-4333-8444-555555555555', '/w', 'codex-auto-review');
  const { sessions } = await load([...x.meta(0), { timestamp: at(0), type: 'response_item', payload: { type: 'compaction', encrypted_content: 'x' } }, ...x.user(1), x.tokens(2, 5000, 0, 10)], ROLLOUT);
  assert.equal(sessions[0].compactions.length, 0);
  assert.equal(sessions[0].role, 'auto-review');
});

test('long-context load finding and what-if replay', async () => {
  const c = claude();
  const lines = [c.prompt(0)];
  let ctx = 20_000;
  for (let i = 0; i < 60; i++) {
    lines.push(c.assistant(10 + i * 20, { id: 'r' + i, model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: ctx - 1010, cache_creation_input_tokens: 1000, output_tokens: 300 } }));
    ctx += 9_000;
  }
  const { sessions } = await load(lines);
  const a = analyzeAll(sessions, prices).analyzed[0];
  const f = a.findings.find((x) => x.rule === 'long-context-load');
  assert.ok(f, 'fires when most prompt tokens are processed at >=200k');
  assert.equal(f.basis, 'measured');
  const whatIf = f.evidence.find((e) => /What-if/.test(e.label));
  assert.ok(whatIf && /not a promised saving/.test(whatIf.note), 'the replay is labelled as a simulation');
  const bands = a.metrics.bands;
  assert.equal(bands.reduce((n, b) => n + b.requests, 0), 60);
  const r = replayCompaction([{ context: 100 }, { context: 300 }, { context: 400 }], 250, 50);
  assert.deepEqual([r.compactions, r.actual, r.simulated], [1, 800, 100 + 50 + 150]);
});

test('a short session at small context does not trigger the new findings', async () => {
  const c = claude();
  const { sessions } = await load([c.prompt(0), ...claudeCall(c, 1, 'a', 'TodoWrite', { todos: [] }), ...claudeCall(c, 3, 'b', 'Read', { file_path: '/home/u/proj/a.ts' })]);
  const a = analyzeAll(sessions, prices).analyzed[0];
  assert.ok(!a.findings.some((f) => f.rule === 'bookkeeping-turns' || f.rule === 'long-context-load'));
});
