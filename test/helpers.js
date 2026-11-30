// Tiny builders for hand-written test transcripts. Each test states its own
// expected numbers, so fixtures stay small and readable.

import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function tmpDir() {
  return mkdtempSync(join(tmpdir(), 'asd-test-'));
}

export function writeJsonl(dir, name, lines) {
  const p = join(dir, name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  return p;
}

const T0 = Date.parse('2026-11-10T10:00:00Z');
export const at = (sec) => new Date(T0 + sec * 1000).toISOString();

/** Claude Code line builder. */
export function claude(sessionId = 'sess-1', cwd = '/home/u/proj') {
  let n = 0;
  const base = (sec, extra) => ({ sessionId, cwd, version: '2.1.0', gitBranch: 'main', uuid: 'u' + n++, timestamp: at(sec), isSidechain: false, ...extra });
  return {
    prompt: (sec, text = 'hello') => base(sec, { type: 'user', message: { role: 'user', content: text } }),
    assistant: (sec, { id = 'msg' + n, usage = {}, content = [], model = 'claude-sonnet-4-5-20250929', side = false } = {}) => base(sec, {
      type: 'assistant', requestId: 'req-' + id, isSidechain: side,
      message: { id, role: 'assistant', model, content, usage: { input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 100, ...usage } },
    }),
    toolUse: (id, name, input) => ({ type: 'tool_use', id, name, input }),
    result: (sec, id, content = 'ok', isError = false, extra = {}) => base(sec, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] }, ...extra }),
    compact: (sec, trigger = 'auto', preTokens = 150000) => base(sec, { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger, preTokens } }),
  };
}

/** One Claude request that calls a single tool and gets a result. */
export function claudeCall(c, sec, id, name, input, { result = 'x'.repeat(400), error = false, usage } = {}) {
  return [
    c.assistant(sec, { id: 'm-' + id, usage, content: [c.toolUse(id, name, input)] }),
    c.result(sec + 1, id, result, error),
  ];
}

/** Codex rollout builder. */
export function codex(id = '11111111-2222-4333-8444-555555555555', cwd = '/home/u/py', model = 'gpt-5-codex') {
  const total = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 0 };
  return {
    meta: (sec) => [
      { timestamp: at(sec), type: 'session_meta', payload: { id, timestamp: at(sec), cwd, cli_version: '0.60.0', git: { branch: 'dev' } } },
      { timestamp: at(sec), type: 'turn_context', payload: { cwd, model } },
    ],
    user: (sec, text = 'do it') => [
      { timestamp: at(sec), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } },
      { timestamp: at(sec), type: 'event_msg', payload: { type: 'user_message', message: text } },
    ],
    tokens: (sec, input, cached, output, window = 272000) => {
      const last = { input_tokens: input, cached_input_tokens: cached, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output };
      for (const k of Object.keys(total)) total[k] += last[k];
      return { timestamp: at(sec), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { ...total }, last_token_usage: last, model_context_window: window } } };
    },
    shell: (sec, callId, cmd, { exit = 0, output = 'out', raw } = {}) => [
      { timestamp: at(sec), type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', cmd], workdir: cwd }), call_id: callId } },
      { timestamp: at(sec + 1), type: 'response_item', payload: { type: 'function_call_output', call_id: callId, output: raw ?? JSON.stringify({ output, metadata: { exit_code: exit, duration_seconds: 0.5 } }) } },
    ],
    patch: (sec, callId, file, out) => [
      { timestamp: at(sec), type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: callId, input: `*** Begin Patch\n*** Update File: ${file}\n@@\n-a\n+b\n*** End Patch` } },
      { timestamp: at(sec + 1), type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: callId, output: out ?? JSON.stringify({ output: 'Success', metadata: { exit_code: 0 } }) } },
    ],
  };
}
