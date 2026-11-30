#!/usr/bin/env node
// Generates the synthetic, sanitised example sessions in ./examples.
// Deterministic: same output on every run. No real user data is involved.
// Marker strings (PRIVATE-PROMPT-MARKER, TOOL-OUTPUT-MARKER, fake keys) let
// the test-suite prove that prompts, outputs and secrets never reach reports.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'examples');

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(42);
const uuid = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(rand() * 16).toString(16));
const between = (a, b) => Math.round(a + rand() * (b - a));

/** Synthetic text of roughly `tokens` tokens (4 chars each). */
function text(tokens, marker = 'TOOL-OUTPUT-MARKER') {
  const line = `${marker} synthetic line with placeholder content for size only.\n`;
  const n = Math.max(1, Math.round((tokens * 4) / line.length));
  return line.repeat(n);
}

// ------------------------------------------------------------ Claude Code

class Claude {
  constructor({ id, cwd, branch = 'main', model, start, version = '2.1.12' }) {
    Object.assign(this, { id, cwd, branch, model, version });
    this.t = Date.parse(start);
    this.lines = [];
    this.ctx = 18_000; // system prompt + tool definitions
    this.cached = 0;
    this.lastReq = null;
    this.parent = null;
    this.ttl = 5 * 60_000;
  }
  base(extra) {
    const uuidv = uuid();
    const o = { parentUuid: this.parent, isSidechain: false, userType: 'external', cwd: this.cwd, sessionId: this.id, version: this.version, gitBranch: this.branch, ...extra, uuid: uuidv, timestamp: new Date(this.t).toISOString() };
    this.parent = uuidv;
    return o;
  }
  wait(sec) { this.t += sec * 1000; }
  idle(min) { this.t += min * 60_000; }
  prompt(tokens) {
    this.wait(between(20, 90));
    this.lines.push(this.base({ type: 'user', message: { role: 'user', content: text(tokens, 'PRIVATE-PROMPT-MARKER please help with this task') } }));
    this.ctx += tokens;
  }
  notify() {
    this.wait(between(30, 120));
    this.lines.push({ ...this.base({ type: 'user', message: { role: 'user', content: '<task-notification>PRIVATE-PROMPT-MARKER background agent finished</task-notification>' } }), origin: { kind: 'task-notification' } });
    this.ctx += 120;
  }
  externalEdit(path) {
    this.wait(5);
    this.lines.push({ type: 'attachment', sessionId: this.id, cwd: this.cwd, timestamp: new Date(this.t).toISOString(), attachment: { type: 'edited_text_file', filename: path, snippet: 'PRIVATE diff snippet' } });
  }
  interrupt() {
    this.wait(5);
    this.lines.push(this.base({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }));
  }
  request({ out = between(150, 900), tools = [], side = false, model = this.model, agentId } = {}) {
    this.wait(between(3, 12));
    const expired = this.lastReq != null && this.t - this.lastReq > this.ttl;
    const input = between(3, 12);
    const prompt = this.ctx;
    const cacheRead = expired ? 0 : Math.min(this.cached, prompt - input);
    const cacheWrite = prompt - input - cacheRead;
    const msgId = 'msg_' + uuid().replace(/-/g, '').slice(0, 24);
    const usage = { input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead, output_tokens: out, service_tier: 'standard', cache_creation: { ephemeral_5m_input_tokens: cacheWrite, ephemeral_1h_input_tokens: 0 } };
    const requestId = 'req_' + uuid().replace(/-/g, '').slice(0, 24);
    const extra = side ? { isSidechain: true, agentId } : {};
    // Split over several lines sharing message.id, like the real CLI.
    this.lines.push({ ...this.base({ type: 'assistant', requestId, message: { id: msgId, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: 'Assistant reasoning text that must never be exported.' }], stop_reason: null, usage } }), ...extra });
    const uses = tools.map((tl) => ({ ...tl, id: 'toolu_' + uuid().replace(/-/g, '').slice(0, 24) }));
    for (const u of uses) {
      this.lines.push({ ...this.base({ type: 'assistant', requestId, message: { id: msgId, type: 'message', role: 'assistant', model, content: [{ type: 'tool_use', id: u.id, name: u.name, input: u.input }], stop_reason: 'tool_use', usage } }), ...extra });
    }
    this.lastReq = this.t;
    this.cached = prompt - input;
    this.ctx += out;
    for (const u of uses) {
      this.wait(u.sec ?? between(1, 6));
      const r = u.result || {};
      const content = r.text ?? text(r.tokens ?? between(200, 2500));
      const line = this.base({ type: 'user', message: { role: 'user', content: [{ tool_use_id: u.id, type: 'tool_result', content, is_error: !!r.error }] } });
      if (r.file) line.toolUseResult = { type: 'text', file: { filePath: u.input.file_path, numLines: r.file.numLines, startLine: 1, totalLines: r.file.totalLines } };
      this.lines.push({ ...line, ...extra });
      this.ctx += Math.round(content.length / 4);
    }
  }
  compact(trigger, keep = 22_000) {
    this.wait(30);
    this.lines.push(this.base({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', level: 'info', compactMetadata: { trigger, preTokens: this.ctx } }));
    this.lines.push(this.base({ type: 'user', isCompactSummary: true, message: { role: 'user', content: text(3000, 'PRIVATE-PROMPT-MARKER summary of earlier conversation') } }));
    this.ctx = keep;
    this.cached = 0;
  }
  apiError() {
    this.wait(20);
    this.lines.push(this.base({ type: 'assistant', isApiErrorMessage: true, message: { id: 'msg_err' + uuid().slice(0, 8), type: 'message', role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' }], usage: { input_tokens: 0, output_tokens: 0 } } }));
  }
  write(dir) {
    const enc = this.cwd.replace(/[\\/:.]/g, '-');
    const p = join(OUT, 'claude-code', dir || enc, this.id + '.jsonl');
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, this.lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
    return p;
  }
}

const R = (path, tokens, extra = {}) => ({ name: 'Read', input: { file_path: path, ...(extra.input || {}) }, result: { tokens, file: extra.file } });
const E = (path, error = false) => ({ name: 'Edit', input: { file_path: path, old_string: 'old snippet', new_string: 'new snippet' }, result: error ? { error: true, text: '<tool_use_error>String to replace not found in file.\nString: old snippet</tool_use_error>' } : { tokens: 120 } });
const B = (command, tokens = 400, error = false, errText) => ({ name: 'Bash', input: { command, description: 'synthetic' }, result: { tokens, error, ...(errText ? { text: errText } : {}) } });
const G = (pattern, tokens = 600) => ({ name: 'Grep', input: { pattern, output_mode: 'content' }, result: { tokens } });

// A: long session on an older 200k-window model: context pressure, auto
// compaction, redundant reads, a huge whole-file read, edit mismatches, idle rebuild.
function sessionA() {
  const s = new Claude({ id: 'a1f0c2d4-0000-4000-8000-00000000000a', cwd: '/home/dev/projects/acme-web', branch: 'feature/checkout', model: 'claude-sonnet-4-5-20250929', start: '2026-11-18T08:12:00Z' });
  const W = '/home/dev/projects/acme-web/';
  s.prompt(900);
  s.request({ tools: [{ name: 'Glob', input: { pattern: 'src/**/*.tsx' }, result: { tokens: 800 } }] });
  s.request({ tools: [R(W + 'src/components/Checkout.tsx', 6200, { file: { numLines: 640, totalLines: 640 } }), R(W + 'src/lib/cart.ts', 2400)] });
  s.request({ tools: [R(W + 'package-lock.json', 41000, { file: { numLines: 9800, totalLines: 9800 } })] });
  s.request({ tools: [B('npm test -- --runInBand', 14500, true, text(14500) + '\nError: Exit code 1')] });
  s.request({ tools: [R(W + 'src/components/Checkout.tsx', 6200, { file: { numLines: 640, totalLines: 640 } })] });
  s.request({ tools: [E(W + 'src/components/Checkout.tsx', true)] });
  s.request({ tools: [R(W + 'src/components/Checkout.tsx', 6200, { file: { numLines: 640, totalLines: 640 } })] });
  s.request({ tools: [E(W + 'src/components/Checkout.tsx', true)] });
  s.request({ tools: [E(W + 'src/components/Checkout.tsx')] });
  s.prompt(400);
  for (let i = 0; i < 6; i++) s.request({ tools: [R(W + `src/lib/util${i}.ts`, between(1500, 3000)), G('useCart', between(400, 900))] });
  s.request({ tools: [R(W + 'src/lib/cart.ts', 2400)] });
  s.request({ tools: [R(W + 'src/lib/cart.ts', 2400)] });
  s.idle(26);
  s.prompt(300);
  s.request({ tools: [B('npm run build', 9000)] });
  for (let i = 0; i < 10; i++) s.request({ tools: [R(W + `src/pages/page${i}.tsx`, between(2500, 5200)), E(W + `src/pages/page${i}.tsx`)] });
  s.interrupt();
  s.prompt(250);
  s.request({ tools: [B('npm test -- --runInBand', 12000)] });
  s.compact('auto');
  s.request({ tools: [R(W + 'src/components/Checkout.tsx', 6200, { file: { numLines: 640, totalLines: 640 } })] });
  s.request({ tools: [E(W + 'src/components/Checkout.tsx'), B('npm test -- --runInBand', 1800)] });
  s.request({ out: 600 });
  s.lines.splice(12, 0, '{"type":"assistant", this line is deliberately malformed');
  return s;
}

// B: a short, healthy session on a 1M model.
function sessionB() {
  const s = new Claude({ id: 'b2e1d3c5-0000-4000-8000-00000000000b', cwd: '/home/dev/projects/acme-web', branch: 'main', model: 'claude-opus-5-5', start: '2026-11-20T13:40:00Z' });
  const W = '/home/dev/projects/acme-web/';
  s.prompt(700);
  s.request({ tools: [G('formatPrice', 500)] });
  s.request({ tools: [R(W + 'src/lib/money.ts', 1400, { input: { offset: 1, limit: 120 } })] });
  s.request({ tools: [E(W + 'src/lib/money.ts')] });
  s.request({ tools: [B('npm test -- money', 900)] });
  s.request({ out: 400 });
  return s;
}

// C: Windows project with blind retries, a stuck command, rejections and a subagent.
function sessionC() {
  const s = new Claude({ id: 'c3d2e4f6-0000-4000-8000-00000000000c', cwd: 'C:\\Users\\dev\\projects\\billing-api', branch: 'fix/invoices', model: 'claude-sonnet-5-5', start: '2026-11-22T09:05:00Z' });
  const W = 'C:\\Users\\dev\\projects\\billing-api\\';
  s.prompt(1200);
  s.request({ tools: [R(W + 'src\\invoice.ts', 3000), R(W + 'src\\tax.ts', 2100)] });
  const testErr = 'FAIL src/invoice.test.ts\n' + text(1800) + '\nError: Exit code 1';
  for (let i = 0; i < 3; i++) s.request({ tools: [B('npm test', 1800, true, testErr)] });
  s.request({ tools: [B('curl -H "Authorization: Bearer sk-test-FAKE00000000000000000000" https://api.example.test/health', 120)] });
  for (let i = 0; i < 5; i++) s.request({ tools: [B(`pnpm run migrate${i % 2 ? ' --force' : ''}`, 80, true, "'pnpm' is not recognized as an internal or external command,\nError: Exit code 1")] });
  for (let i = 0; i < 3; i++) s.request({ tools: [B('git push --force origin fix/invoices', 40, true, "The user doesn't want to proceed with this tool use. The tool use was rejected.")] });
  s.request({ tools: [{ name: 'Task', input: { description: 'Find invoice callers', prompt: 'PRIVATE-PROMPT-MARKER subagent prompt', subagent_type: 'Explore' }, result: { tokens: 900 } }] });
  // Subagent traffic in the same file.
  const save = { ctx: s.ctx, cached: s.cached, lastReq: s.lastReq };
  s.ctx = 12_000; s.cached = 0; s.lastReq = null;
  for (let i = 0; i < 4; i++) s.request({ side: true, agentId: 'agent-7f3a', model: 'claude-haiku-5-5', tools: [G('createInvoice', 700)] });
  Object.assign(s, save);
  s.request({ tools: [E(W + 'src\\invoice.ts'), B('npm test', 900)] });
  s.request({ out: 500 });
  return s;
}

// D: model switch mid-session and duplicate searches / fetches.
function sessionD() {
  const s = new Claude({ id: 'd4c3b2a1-0000-4000-8000-00000000000d', cwd: '/home/dev/projects/docs-site', branch: 'main', model: 'claude-sonnet-5-5', start: '2026-11-25T15:20:00Z' });
  s.prompt(600);
  for (let i = 0; i < 4; i++) s.request({ tools: [G('deprecated', 2600)] });
  s.request({ tools: [{ name: 'WebFetch', input: { url: 'https://docs.example.test/api/v2/changelog', prompt: 'summarise' }, result: { tokens: 3000 } }] });
  s.request({ tools: [{ name: 'WebFetch', input: { url: 'https://docs.example.test/api/v2/changelog', prompt: 'summarise' }, result: { tokens: 3000 } }] });
  s.model = 'claude-opus-5-5';
  s.cached = 0;
  s.prompt(300);
  s.request({ tools: [{ name: 'Write', input: { file_path: '/home/dev/projects/docs-site/content/migration.md', content: 'PRIVATE file body' }, result: { tokens: 80 } }] });
  s.apiError();
  s.request({ out: 800 });
  return s;
}

// E: two more ordinary sessions so comparisons have shape.
function sessionE(id, day, model, project) {
  const s = new Claude({ id, cwd: `/home/dev/projects/${project}`, branch: 'main', model, start: day });
  s.prompt(500);
  for (let i = 0; i < between(5, 12); i++) s.request({ tools: [R(`/home/dev/projects/${project}/src/m${i}.ts`, between(800, 3200)), ...(i % 3 === 2 ? [E(`/home/dev/projects/${project}/src/m${i}.ts`)] : [])] });
  s.request({ tools: [B('npm run lint', 700)] });
  s.request({ out: 500 });
  return s;
}

// L: a long autonomous session on a 1M-window model: most tokens are spent re-sending a
// very large context, with polling and notification turns in between.
function sessionL() {
  const s = new Claude({ id: 'f1e2d3c4-0000-4000-8000-00000000001f', cwd: '/home/dev/projects/acme-web', branch: 'feature/search', model: 'claude-opus-5-5', start: '2026-11-23T07:30:00Z' });
  const W = '/home/dev/projects/acme-web/';
  s.ctx = 42_000;
  s.prompt(2500);
  for (let i = 0; i < 16; i++) s.request({ tools: [R(W + `src/search/part${i}.ts`, between(4000, 9000)), ...(i % 2 ? [E(W + `src/search/part${i}.ts`)] : [])] });
  s.request({ tools: [{ name: 'Agent', input: { description: 'Index review', prompt: 'PRIVATE-PROMPT-MARKER', subagent_type: 'general-purpose', run_in_background: true }, result: { tokens: 300 } }] });
  for (let i = 0; i < 6; i++) s.request({ tools: [{ name: 'TaskOutput', input: { task_id: 'bg1' }, result: { tokens: 150 } }] });
  for (let i = 0; i < 8; i++) { s.notify(); s.request({ out: 120 }); }
  s.externalEdit(W + 'src/search/part3.ts');
  s.request({ tools: [R(W + 'src/search/part3.ts', 6000)] });
  for (let i = 0; i < 26; i++) s.request({ tools: [B(i % 3 ? `npm test -- search/${i}` : 'npm run typecheck', between(3000, 9000)), E(W + `src/search/part${i % 16}.ts`)] });
  for (let i = 0; i < 5; i++) s.request({ tools: [{ name: 'TodoWrite', input: { todos: [] }, result: { tokens: 80 } }] });
  for (let i = 0; i < 18; i++) s.request({ tools: [R(W + `src/ui/view${i}.tsx`, between(5000, 11000)), E(W + `src/ui/view${i}.tsx`)] });
  s.request({ out: 1500 });
  return s;
}

// ------------------------------------------------------------ Codex

class Codex {
  constructor({ id, cwd, model, start, window = 272_000, version = '0.63.0' }) {
    Object.assign(this, { id, cwd, model, window });
    this.t = Date.parse(start);
    this.lines = [];
    this.ctx = 9_000;
    this.cached = 0;
    this.lastReq = null;
    this.total = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 0 };
    this.push('session_meta', { id, timestamp: new Date(this.t).toISOString(), cwd, originator: 'codex_cli_rs', cli_version: version, instructions: null, git: { branch: 'main' } });
    this.push('turn_context', { cwd, approval_policy: 'on-request', sandbox_policy: { mode: 'workspace-write' }, model, effort: 'medium', summary: 'auto' });
  }
  push(type, payload) { this.lines.push({ timestamp: new Date(this.t).toISOString(), type, payload }); }
  wait(sec) { this.t += sec * 1000; }
  idle(min) { this.t += min * 60_000; }
  prompt(tokens) {
    this.wait(between(20, 80));
    const body = text(tokens, 'PRIVATE-PROMPT-MARKER codex task');
    this.push('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: body }] });
    this.push('event_msg', { type: 'user_message', message: body, images: [] });
    this.ctx += tokens;
  }
  request({ out = between(200, 1200), calls = [], dupTokenEvent = false } = {}) {
    this.wait(between(3, 10));
    const expired = this.lastReq != null && this.t - this.lastReq > 5 * 60_000;
    const input = this.ctx;
    const cached = expired ? 0 : Math.min(this.cached, input);
    const reasoning = Math.round(out * 0.4);
    const last = { input_tokens: input, cached_input_tokens: cached, output_tokens: out, reasoning_output_tokens: reasoning, total_tokens: input + out };
    for (const k of Object.keys(this.total)) this.total[k] += last[k];
    this.push('response_item', { type: 'reasoning', summary: [], encrypted_content: 'gAAAA-synthetic' });
    const tc = { type: 'token_count', info: { total_token_usage: { ...this.total }, last_token_usage: last, model_context_window: this.window }, rate_limits: null };
    this.push('event_msg', tc);
    if (dupTokenEvent) this.push('event_msg', tc);
    this.lastReq = this.t;
    this.cached = input;
    this.ctx += out;
    for (const c of calls) {
      const id = 'call_' + uuid().replace(/-/g, '').slice(0, 20);
      if (c.patch) {
        this.push('response_item', { type: 'custom_tool_call', status: 'completed', call_id: id, name: 'apply_patch', input: `*** Begin Patch\n*** Update File: ${c.patch}\n@@\n-PRIVATE old\n+PRIVATE new\n*** End Patch\n` });
        this.wait(2);
        const outText = c.fail ? 'apply_patch verification failed: Failed to find expected lines in ' + c.patch : JSON.stringify({ output: `Success. Updated the following files:\nM ${c.patch}\n`, metadata: { exit_code: 0, duration_seconds: 0.1 } });
        this.push('response_item', { type: 'custom_tool_call_output', call_id: id, output: outText });
        this.ctx += 60;
        continue;
      }
      this.push('response_item', { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', c.cmd], workdir: this.cwd, timeout_ms: 120000 }), call_id: id });
      this.wait(c.sec ?? between(1, 8));
      const body = text(c.tokens ?? 500);
      this.push('response_item', { type: 'function_call_output', call_id: id, output: JSON.stringify({ output: body, metadata: { exit_code: c.exit ?? 0, duration_seconds: 1.2 } }) });
      this.ctx += Math.round(body.length / 4);
    }
  }
  compact() {
    this.wait(20);
    this.push('compacted', { message: 'PRIVATE-PROMPT-MARKER compacted summary', replacement_history: [] });
    this.push('event_msg', { type: 'context_compacted' });
    this.ctx = 14_000;
    this.cached = 0;
  }
  abort() { this.wait(4); this.push('event_msg', { type: 'turn_aborted', reason: 'interrupted' }); }
  write() {
    const d = new Date(this.lines[0].timestamp);
    const p = join(OUT, 'codex', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'), `rollout-${this.lines[0].timestamp.slice(0, 19).replace(/:/g, '-')}-${this.id}.jsonl`);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, this.lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    return p;
  }
}

function codexF() {
  const s = new Codex({ id: 'f6a5b4c3-0000-4000-8000-00000000000f', cwd: '/home/dev/projects/data-pipeline', model: 'gpt-5-codex', start: '2026-11-19T10:00:00Z' });
  s.prompt(800);
  s.request({ calls: [{ cmd: 'rg -n "def load" src', tokens: 700 }] });
  s.request({ calls: [{ cmd: "sed -n '1,200p' src/etl.py", tokens: 2600 }] });
  s.request({ calls: [{ cmd: "sed -n '200,400p' src/etl.py", tokens: 2400 }] });
  s.request({ calls: [{ cmd: 'cat logs/run.log', tokens: 38000 }], dupTokenEvent: true });
  s.request({ calls: [{ cmd: "sed -n '1,200p' src/etl.py", tokens: 2600 }] });
  s.request({ calls: [{ cmd: "sed -n '1,200p' src/etl.py", tokens: 2600 }] });
  s.request({ calls: [{ patch: 'src/etl.py', fail: true }] });
  s.request({ calls: [{ patch: 'src/etl.py' }] });
  s.request({ calls: [{ cmd: 'pytest -q tests/test_etl.py', tokens: 5200, exit: 1 }] });
  s.request({ calls: [{ patch: 'src/etl.py' }] });
  s.request({ calls: [{ cmd: 'pytest -q tests/test_etl.py', tokens: 300 }] });
  for (let i = 0; i < 14; i++) s.request({ calls: [{ cmd: `sed -n '1,240p' src/stage_${i}.py`, tokens: between(3500, 7000) }] });
  s.request({ calls: [{ cmd: 'pytest -q', tokens: 16000, exit: 1 }] });
  s.abort();
  s.prompt(300);
  s.request({ calls: [{ cmd: 'pytest -q', tokens: 16000, exit: 1 }] });
  s.compact();
  s.request({ calls: [{ cmd: "sed -n '1,200p' src/etl.py", tokens: 2600 }] });
  s.request({ out: 700 });
  return s;
}

function codexG() {
  const s = new Codex({ id: 'a7b6c5d4-0000-4000-8000-000000000017', cwd: '/home/dev/projects/data-pipeline', model: 'gpt-5.1-codex', start: '2026-11-24T16:30:00Z' });
  s.prompt(500);
  for (let i = 0; i < 6; i++) s.request({ calls: [{ cmd: `sed -n '1,160p' src/io_${i}.py`, tokens: between(1500, 3000) }] });
  s.idle(32);
  s.prompt(200);
  s.request({ calls: [{ patch: 'src/io_2.py' }] });
  s.request({ calls: [{ cmd: 'pytest -q tests/test_io.py', tokens: 400 }] });
  s.request({ out: 400 });
  return s;
}

function codexH() {
  const s = new Codex({ id: 'b8c7d6e5-0000-4000-8000-000000000018', cwd: '/home/dev/projects/ml-notebook', model: 'gpt-5.2-codex', start: '2026-11-27T11:00:00Z' });
  s.prompt(600);
  for (let i = 0; i < 5; i++) s.request({ calls: [{ cmd: `cat notebooks/part${i}.py`, tokens: between(2000, 4000) }] });
  s.request({ out: 500 });
  return s;
}

// I: newer Codex rollout shape (custom `exec` tool, item_completed events, wait polling).
function codexNew() {
  const s = new Codex({ id: 'd1c2b3a4-0000-4000-8000-00000000001a', cwd: '/home/dev/projects/billing-api', model: 'gpt-5.1-codex', start: '2026-11-26T13:15:00Z', window: 400_000, version: '0.171.0' });
  const ev = (item) => s.push('event_msg', { type: 'item_completed', item });
  const exec = (cmd, tokens, exit = 0) => {
    const id = 'call_' + uuid().replace(/-/g, '').slice(0, 20);
    s.push('response_item', { type: 'custom_tool_call', status: 'completed', call_id: id, name: 'exec', input: cmd });
    s.wait(between(2, 9));
    ev({ type: 'CommandExecution', id: 'item_' + uuid().slice(0, 8), command: cmd, exit_code: exit, status: exit ? 'failed' : 'completed', duration: { secs: 3, nanos: 0 } });
    s.push('response_item', { type: 'custom_tool_call_output', call_id: id, output: [{ type: 'input_text', text: text(tokens) }] });
    s.ctx += tokens;
  };
  const wait = () => {
    const id = 'call_' + uuid().replace(/-/g, '').slice(0, 20);
    s.push('response_item', { type: 'function_call', name: 'wait', arguments: JSON.stringify({ cell_id: '1', yield_time_ms: 30000 }), call_id: id });
    s.wait(30);
    s.push('response_item', { type: 'function_call_output', call_id: id, output: [{ type: 'input_text', text: 'still running' }] });
    s.ctx += 20;
  };
  const turn = (fn) => { fn(); s.request({ calls: [] }); };
  ev({ type: 'UserMessage', content: [{ type: 'text', text: text(400, 'PRIVATE-PROMPT-MARKER') }] });
  s.ctx += 400;
  turn(() => exec("sed -n '1,200p' src/invoice.py", 2600));
  turn(() => exec('pytest -q tests/test_invoice.py', 4200, 1));
  turn(() => exec('pytest -q tests/test_invoice.py', 4200, 1));
  turn(() => exec('pytest -q tests/test_invoice.py', 4200, 1));
  turn(() => exec('python -m pip install -r requirements.txt', 1800));
  turn(() => exec('pytest -q', 3000));
  for (let i = 0; i < 9; i++) turn(wait);
  turn(() => exec('git status --short', 200));
  s.request({ out: 600 });
  return s;
}

function codexLegacy() {
  const p = join(OUT, 'codex', '2026', '11', '16', 'rollout-2026-11-16T09-00-00-c9d8e7f6-0000-4000-8000-000000000019.jsonl');
  mkdirSync(dirname(p), { recursive: true });
  const lines = [
    { id: 'c9d8e7f6-0000-4000-8000-000000000019', timestamp: '2026-11-16T09:00:00.000Z', instructions: null },
    { record_type: 'state' },
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'PRIVATE-PROMPT-MARKER legacy prompt' }] },
    { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'ls -la'] }), call_id: 'call_legacy1' },
    { type: 'function_call_output', call_id: 'call_legacy1', output: JSON.stringify({ output: 'TOOL-OUTPUT-MARKER', metadata: { exit_code: 0, duration_seconds: 0.1 } }) },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'done' }] },
  ];
  writeFileSync(p, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

// ------------------------------------------------------------ write

rmSync(OUT, { recursive: true, force: true });
sessionA().write();
sessionB().write();
sessionC().write();
sessionD().write();
sessionE('e5f4a3b2-0000-4000-8000-00000000000e', '2026-11-26T10:10:00Z', 'claude-sonnet-5-5', 'acme-web').write();
sessionE('e5f4a3b2-0000-4000-8000-0000000000e2', '2026-11-28T08:45:00Z', 'claude-opus-5-5', 'docs-site').write();
sessionL().write();
codexNew().write();
codexF().write();
codexG().write();
codexH().write();
codexLegacy();
mkdirSync(join(OUT, 'unsupported'), { recursive: true });
writeFileSync(join(OUT, 'unsupported', 'other-tool.jsonl'), JSON.stringify({ event: 'chat', role: 'user', body: 'PRIVATE-PROMPT-MARKER from another tool' }) + '\n');
writeFileSync(join(OUT, 'README.md'), `# Example sessions

Synthetic, generated by \`npm run fixtures\` (scripts/generate-examples.js).
They imitate the on-disk formats of Claude Code and Codex CLI. All paths,
ids, prompts and outputs are invented; tool output is filler text. Marker
strings (\`PRIVATE-PROMPT-MARKER\`, \`TOOL-OUTPUT-MARKER\`, fake keys) let the
test-suite prove that none of it reaches a report.

Planted issues: a long session where most tokens re-send a very large
context, polling and notification turns, a file changed outside the agent,
the newer Codex rollout shape, context pressure and automatic compaction, redundant reads,
a huge whole-file read, edit mismatches, blind retries, a stuck command,
rejected tool calls, a subagent, duplicate searches and fetches, a model
switch, cache rebuilds after idle gaps, an API error, a malformed line,
an unpriced model, a legacy Codex rollout and a file in an unknown format.
`);
console.log('examples written to', OUT);
