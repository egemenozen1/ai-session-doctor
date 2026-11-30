import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectFormat, loadSessions, parseSince } from '../src/load.js';
import { claude, claudeCall, codex, tmpDir, writeJsonl } from './helpers.js';

test('Claude: split assistant lines count once; usage and tools are linked', async () => {
  const dir = tmpDir();
  const c = claude();
  const usage = { input_tokens: 5, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: 50 };
  writeJsonl(dir, 'p/sess-1.jsonl', [
    c.prompt(0, 'secret prompt text'),
    c.assistant(1, { id: 'm1', usage, content: [{ type: 'text', text: 'thinking out loud' }] }),
    c.assistant(1, { id: 'm1', usage: { ...usage, output_tokens: 80 }, content: [c.toolUse('t1', 'Read', { file_path: '/home/u/proj/a.ts' })] }),
    c.result(2, 't1', 'x'.repeat(4000), false, { toolUseResult: { file: { numLines: 100, totalLines: 100 } } }),
  ]);
  const { sessions } = await loadSessions({ paths: [dir] });
  assert.equal(sessions.length, 1);
  const s = sessions[0];
  assert.equal(s.requests.length, 1, 'split lines of one response must be one request');
  assert.equal(s.requests[0].output, 80, 'keeps the largest output count');
  assert.equal(s.requests[0].context, 1205);
  assert.equal(s.tools.length, 1);
  assert.equal(s.tools[0].resultChars, 4000);
  assert.equal(s.tools[0].resultTokens, 1000);
  assert.deepEqual(s.tools[0].fileInfo, { numLines: 100, totalLines: 100 });
  assert.equal(s.userTurns.length, 1);
  assert.equal(s.userTurns[0].chars, 'secret prompt text'.length);
  assert.ok(!JSON.stringify(s).includes('secret prompt text'), 'prompt text must not be retained');
  assert.ok(!JSON.stringify(s).includes('thinking out loud'), 'assistant text must not be retained');
});

test('Claude: same response copied into a resumed session is not double counted', async () => {
  const dir = tmpDir();
  const a = claude('s-a');
  const b = claude('s-b');
  const u = { input_tokens: 1, output_tokens: 10 };
  writeJsonl(dir, 'p/s-a.jsonl', [a.prompt(0), a.assistant(1, { id: 'dup', usage: u })]);
  writeJsonl(dir, 'p/s-b.jsonl', [b.prompt(5), b.assistant(1, { id: 'dup', usage: u }), b.assistant(9, { id: 'new', usage: u })]);
  const { sessions } = await loadSessions({ paths: [dir] });
  const total = sessions.reduce((n, s) => n + s.requests.length, 0);
  assert.equal(total, 2);
});

test('Claude: errors, rejections, interruptions, compaction, sidechains, API errors', async () => {
  const dir = tmpDir();
  const c = claude();
  writeJsonl(dir, 'p/sess-1.jsonl', [
    c.prompt(0),
    ...claudeCall(c, 1, 'e1', 'Edit', { file_path: '/home/u/proj/a.ts' }, { result: '<tool_use_error>String to replace not found in file.</tool_use_error>', error: true }),
    ...claudeCall(c, 3, 'r1', 'Bash', { command: 'rm -rf build' }, { result: "The user doesn't want to proceed with this tool use.", error: true }),
    c.prompt(5, '[Request interrupted by user]'),
    c.compact(6, 'manual', 90000),
    c.assistant(7, { id: 'side1', side: true, model: 'claude-haiku-4-5-20251001' }),
    { type: 'assistant', sessionId: 'sess-1', timestamp: new Date().toISOString(), isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 529 overloaded_error' }] } },
    '{"broken json',
  ]);
  const { sessions, sources } = await loadSessions({ paths: [dir] });
  const s = sessions[0];
  const [edit, rej] = s.tools;
  assert.equal(edit.isError, true);
  assert.equal(edit.errorClass, 'edit-mismatch');
  assert.equal(rej.isError, false, 'a user rejection is not an agent failure');
  assert.equal(rej.errorClass, 'rejected');
  assert.equal(s.interruptions.length, 1);
  assert.equal(s.userTurns.length, 1, 'interrupt marker is not a prompt');
  assert.deepEqual(s.compactions.map((x) => [x.trigger, x.preTokens]), [['manual', 90000]]);
  assert.equal(s.requests.filter((r) => r.side).length, 1);
  assert.equal(s.apiErrors[0].kind, 'overloaded');
  assert.equal(sources.malformed, 1);
});

test('Codex: token_count de-duplication, cached split, exit codes, patches', async () => {
  const dir = tmpDir();
  const x = codex();
  const t1 = x.tokens(2, 10000, 8000, 300);
  writeJsonl(dir, 'sessions/2026/11/10/rollout-2026-11-10T10-00-00-11111111-2222-4333-8444-555555555555.jsonl', [
    ...x.meta(0),
    x.user(1, '<environment_context>injected</environment_context>')[0],
    ...x.user(1, 'real prompt'),
    t1, t1,
    ...x.shell(3, 'c1', 'pytest -q', { exit: 1, output: 'FAILED' }),
    ...x.shell(5, 'c2', 'ls', { raw: 'Exit code: 2\nWall time: 0.3 seconds\nOutput:\nnope' }),
    ...x.patch(7, 'c3', 'src/a.py', 'apply_patch verification failed: Failed to find expected lines in src/a.py'),
    x.tokens(9, 12000, 10000, 200),
    { timestamp: '2026-11-10T10:00:10Z', type: 'compacted', payload: { message: 'summary' } },
    { timestamp: '2026-11-10T10:00:10Z', type: 'event_msg', payload: { type: 'turn_aborted', reason: 'interrupted' } },
  ]);
  const { sessions, sources } = await loadSessions({ paths: [dir] });
  assert.equal(sources.parsed.codex, 1);
  const s = sessions[0];
  assert.equal(s.id, '11111111-2222-4333-8444-555555555555');
  assert.equal(s.cwd, '/home/u/py');
  assert.equal(s.gitBranch, 'dev');
  assert.equal(s.requests.length, 2, 'repeated token_count with same total is ignored');
  assert.deepEqual([s.requests[0].input, s.requests[0].cacheRead, s.requests[0].context, s.requests[0].window], [2000, 8000, 10000, 272000]);
  assert.equal(s.userTurns.length, 1, 'only user_message events count as prompts');
  const [py, ls, patch] = s.tools;
  assert.deepEqual([py.isError, py.exitCode, py.durationMs], [true, 1, 500]);
  assert.deepEqual([ls.isError, ls.exitCode, ls.durationMs], [true, 2, 300]);
  assert.equal(patch.kind, 'edit');
  assert.deepEqual(patch.writes, ['/home/u/py/src/a.py']);
  assert.equal(patch.errorClass, 'edit-mismatch');
  assert.equal(s.compactions.length, 1);
  assert.equal(s.interruptions.length, 1);
});

test('Codex legacy rollouts parse with a warning instead of failing', async () => {
  const dir = tmpDir();
  writeJsonl(dir, 'rollout-2025-05-01T00-00-00-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jsonl', [
    { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', timestamp: '2025-05-01T00:00:00Z', instructions: null },
    { record_type: 'state' },
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] },
    { type: 'function_call', name: 'shell', arguments: '{"command":["bash","-lc","ls"]}', call_id: 'a' },
    { type: 'function_call_output', call_id: 'a', output: '{"output":"x","metadata":{"exit_code":0}}' },
  ]);
  const { sessions } = await loadSessions({ paths: [dir] });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].tools.length, 1);
  assert.equal(sessions[0].capabilities.tokens, false);
  assert.match(sessions[0].warnings.join(' '), /no token_count/);
});

test('format detection and graceful handling of junk files', async () => {
  const dir = tmpDir();
  const c = claude();
  const x = codex();
  const cl = writeJsonl(dir, 'a.jsonl', [c.prompt(0)]);
  const cx = writeJsonl(dir, 'b.jsonl', [...x.meta(0), ...x.user(1)]);
  const unk = writeJsonl(dir, 'c.jsonl', [{ foo: 1 }]);
  const empty = join(dir, 'd.jsonl');
  writeFileSync(empty, '');
  const bin = join(dir, 'e.jsonl');
  writeFileSync(bin, Buffer.from([0, 255, 1, 2, 3, 10, 0, 9]));
  assert.equal(await detectFormat(cl), 'claude-code');
  assert.equal(await detectFormat(cx), 'codex');
  assert.equal(await detectFormat(unk), 'unknown');
  assert.equal(await detectFormat(empty), 'empty');
  assert.equal(await detectFormat(bin), 'unknown');
  const { sessions, sources } = await loadSessions({ paths: [dir, join(dir, 'missing')] });
  assert.equal(sources.unsupported.length, 2);
  assert.equal(sources.empty, 1);
  assert.equal(sources.missing.length, 1);
  assert.equal(sessions.length, 2);
});

test('--since parsing', () => {
  const now = Date.parse('2026-11-30T00:00:00Z');
  assert.equal(parseSince('7d', now), now - 7 * 86400e3);
  assert.equal(parseSince('12h', now), now - 12 * 3600e3);
  assert.equal(parseSince('2026-11-01', now), Date.parse('2026-11-01'));
  assert.throws(() => parseSince('yesterday-ish'), /Invalid --since/);
  assert.equal(parseSince(null), null);
});
