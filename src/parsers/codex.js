// Codex CLI rollout parser (~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl).
//
// Observed format facts this parser relies on:
// - Current format: `{timestamp, type, payload}` per line with type
//   session_meta | turn_context | response_item | event_msg | compacted.
// - `event_msg` / `token_count` carries `info.total_token_usage` (cumulative) and
//   `info.last_token_usage` (latest request) plus `model_context_window`.
//   The same totals can be emitted more than once; a request is only counted
//   when the cumulative total changes.
// - OpenAI `input_tokens` INCLUDES `cached_input_tokens`; we split them so the
//   numbers are comparable with Claude's (uncached input + cache reads).
// - Tool calls are `function_call` / `custom_tool_call` / `local_shell_call`
//   response items, joined to their `*_output` by `call_id`.
// - Legacy (pre-2025-09) rollouts have bare response items and no token usage.

import { basename } from 'node:path';
import { SessionBuilder, measureContent, readJsonl, shortHash, toMs } from '../model.js';
import { classifyCodexTool, classifyError, parseArgs } from '../tools.js';

const ITEM_TYPES = new Set(['message', 'function_call', 'function_call_output', 'custom_tool_call', 'custom_tool_call_output', 'local_shell_call', 'reasoning', 'web_search_call']);
const INJECTED = /^\s*(<environment_context>|<user_instructions>|<permissions|# AGENTS\.md|<user_shell_command>|<turn_aborted>)/;

function parseOutput(output) {
  // Returns { text, exitCode, durationMs, success }
  if (Array.isArray(output)) return { text: output, exitCode: null, durationMs: null, success: null };
  if (output && typeof output === 'object') {
    return { text: output.content ?? '', exitCode: null, durationMs: null, success: output.success ?? null };
  }
  const s = typeof output === 'string' ? output : '';
  if (s.startsWith('{')) {
    try {
      const j = JSON.parse(s);
      const md = j.metadata || {};
      return {
        text: typeof j.output === 'string' ? j.output : s,
        exitCode: md.exit_code ?? null,
        durationMs: md.duration_seconds != null ? Math.round(md.duration_seconds * 1000) : null,
        success: null,
      };
    } catch { /* fall through */ }
  }
  const ec = s.match(/(?:^|\n)\s*(?:Exit code|Process exited with code):?\s*(-?\d+)/i);
  const wt = s.match(/Wall time:\s*([\d.]+)\s*s/i);
  return { text: s, exitCode: ec ? Number(ec[1]) : null, durationMs: wt ? Math.round(Number(wt[1]) * 1000) : null, success: null };
}

export async function parseCodexFile(file, ctx) {
  const stats = { lines: 0, malformed: 0, unknownTypes: 0 };
  const m = basename(file).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  let b = null;
  let model = null;
  let cwd = null;
  let lastTotal = null;
  let lastTs = null;
  let window = null;
  let sawUserEvent = false;
  const fallbackUserTurns = [];
  let pendingCalls = [];   // tool records since the last token_count (same model response)
  let reqSeq = 0;
  let nextTrigger = 'human';
  const pendingId = m ? m[1] : basename(file).replace(/\.jsonl$/i, '');

  const builder = (id) => {
    if (!b) {
      b = ctx.builder(id || pendingId, 'codex');
      b.addFile(file);
    }
    return b;
  };

  for await (const { obj } of readJsonl(file, stats)) {
    const hasWrapper = typeof obj.type === 'string' && 'payload' in obj;
    const ts = toMs(obj.timestamp) ?? lastTs;
    if (ts != null) lastTs = ts;

    if (!hasWrapper) {
      // Legacy format.
      if (obj.record_type === 'state') continue;
      if (obj.id && 'instructions' in obj && !obj.type) {
        builder(obj.id).touch(toMs(obj.timestamp));
        continue;
      }
      if (ITEM_TYPES.has(obj.type)) { handleItem(builder(), obj, ts); continue; }
      stats.unknownTypes++;
      continue;
    }

    const p = obj.payload || {};
    switch (obj.type) {
      case 'session_meta': {
        const s = builder(p.id);
        cwd = p.cwd || cwd;
        s.meta({ cwd: p.cwd, gitBranch: p.git?.branch, cliVersion: p.cli_version });
        s.touch(toMs(p.timestamp) ?? ts);
        break;
      }
      case 'turn_context':
        model = p.model || model;
        if (/^codex-auto-review/.test(String(p.model || ''))) builder().s.role = 'auto-review';
        cwd = p.cwd || cwd;
        builder().meta({ cwd: p.cwd });
        break;
      case 'response_item':
        handleItem(builder(), p, ts);
        break;
      case 'compacted':
        builder().s.compactions.push({ ts, trigger: 'unknown', preTokens: null, inferred: false });
        break;
      case 'world_state':
      case 'token_usage_record':
        break;
      case 'event_msg':
        handleEvent(builder(), p, ts);
        break;
      default:
        stats.unknownTypes++;
    }
  }

  function handleItem(s, it, ts) {
    s.touch(ts);
    switch (it.type) {
      case 'message':
        if (it.role === 'user') {
          const text = (Array.isArray(it.content) ? it.content : []).map((c) => (c && typeof c.text === 'string' ? c.text : '')).join('\n');
          if (text.trim() && !INJECTED.test(text)) fallbackUserTurns.push({ ts, chars: text.length, command: false });
        }
        break;
      case 'function_call':
      case 'custom_tool_call':
      case 'local_shell_call': {
        const name = it.type === 'local_shell_call' ? 'local_shell' : it.name;
        const args = it.type === 'local_shell_call'
          ? { command: it.action?.command, workdir: it.action?.working_directory }
          : it.type === 'custom_tool_call' ? it.input : it.arguments;
        const cls = classifyCodexTool(name, args, cwd || s.s.cwd);
        const id = it.call_id || it.id || null;
        if (id && s.toolIndex.has(id)) break;
        const rec = s.addTool({
          id, ts, name: name || 'unknown', kind: cls.kind, target: cls.target,
          writes: cls.writes || cls.shell?.writes || [], mutates: !!(cls.mutates || cls.shell?.mutates),
          reads: cls.shell?.reads || (cls.kind === 'read' && cls.target.path ? [{ path: cls.target.path, range: cls.target.range || '' }] : []),
          inputHash: shortHash(typeof args === 'string' ? parseArgs(args) : args ?? {}), side: false, agent: null, polling: !!cls.polling,
        });
        pendingCalls.push(rec);
        break;
      }
      case 'function_call_output':
      case 'custom_tool_call_output': {
        const o = parseOutput(it.output);
        const meas = measureContent(o.text);
        const rec = s.toolIndex.get(it.call_id);
        const isPatch = rec && rec.name === 'apply_patch';
        const exitCode = o.exitCode ?? rec?.exitCode ?? null;
        let failed = o.success === false || (exitCode != null && exitCode !== 0);
        if (isPatch && /^(error|failed|apply_patch verification failed|invalid patch)/i.test(String(o.text).trim())) failed = true;
        const res = { resultChars: meas.chars, resultTokens: meas.tokens, resultTs: ts, exitCode, durationMs: o.durationMs ?? rec?.durationMs ?? null };
        if (failed) {
          const cls = classifyError(meas.sample);
          res.isError = cls !== 'rejected' && cls !== 'interrupted';
          res.errorClass = cls;
        } else if (rec && rec.isError) {
          res.isError = true; // failure already reported by an item_completed event
        }
        // Keep only the error class (never the text) in case a later event reports failure.
        res.pendingClass = classifyError(meas.sample);
        s.resolveTool(it.call_id, res);
        nextTrigger = 'tool';
        break;
      }
      case 'web_search_call':
        s.addTool({ id: it.id || null, ts, name: 'web_search', kind: 'web', target: { query: it.action?.query }, writes: [], mutates: false, reads: [], inputHash: shortHash(it.action ?? {}), side: false, agent: null });
        break;
      case 'compaction':
        s.s.compactions.push({ ts, trigger: 'unknown', preTokens: null, inferred: false });
        break;
      default:
        break;
    }
  }

  function applyExit(s, item) {
    // Codex >= 0.17x reports command results as item_completed/CommandExecution. Its id does
    // not match the call_id, so match by command text, else the oldest unresolved shell call.
    const open = s.s.tools.filter((t) => t.kind !== 'edit' && t.kind !== 'meta' && t.target && t.target.command != null && t.exitCode == null);
    const cmd = typeof item.command === 'string' ? item.command.trim() : Array.isArray(item.command) ? item.command.join(' ') : null;
    const rec = (cmd && open.find((t) => t.target.command.trim() === cmd || cmd.endsWith(t.target.command.trim()))) || open[0];
    if (!rec) return;
    if (typeof item.exit_code === 'number') rec.exitCode = item.exit_code;
    const failed = item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0);
    if (failed && rec.errorClass == null) {
      const cls = rec.pendingClass && rec.pendingClass !== 'error' ? rec.pendingClass : 'error';
      rec.isError = cls !== 'rejected' && cls !== 'interrupted';
      rec.errorClass = cls;
    }
    if (item.duration && typeof item.duration === 'object' && item.duration.secs != null) rec.durationMs = Math.round(item.duration.secs * 1000 + (item.duration.nanos || 0) / 1e6);
  }

  function handleEvent(s, ev, ts) {
    s.touch(ts);
    switch (ev.type) {
      case 'token_count': {
        const info = ev.info;
        if (!info) break;
        if (info.model_context_window) { window = info.model_context_window; s.s.capabilities.contextWindowReported = true; }
        const total = info.total_token_usage?.total_tokens;
        const last = info.last_token_usage;
        if (!last || total == null || total === lastTotal) break;
        lastTotal = total;
        const inputAll = last.input_tokens || 0;
        const cached = Math.min(last.cached_input_tokens || 0, inputAll);
        // Newer Codex reports cache writes; like cached reads they are part of input_tokens.
        const written = Math.min(last.cache_write_input_tokens || 0, inputAll - cached);
        const key = 'cx' + reqSeq++;
        s.addRequest({
          ts, model: model || 'unknown', input: inputAll - cached - written, cacheRead: cached, cacheWrite: written, cacheWrite1h: 0,
          output: last.output_tokens || 0, reasoning: last.reasoning_output_tokens ?? null,
          context: inputAll, window: window || null, side: false, agent: null, key, trigger: nextTrigger, fast: false,
        });
        if (written) s.s.capabilities.cacheWrites = true;
        for (const t of pendingCalls) t.reqKey = key;
        pendingCalls = [];
        nextTrigger = 'continue';
        break;
      }
      case 'task_started':
        if (ev.model_context_window) { window = ev.model_context_window; s.s.capabilities.contextWindowReported = true; }
        break;
      case 'item_completed': {
        const item = ev.item || {};
        if (item.type === 'CommandExecution') applyExit(s, item);
        else if (item.type === 'UserMessage') {
          sawUserEvent = true;
          s.s.userTurns.push({ ts, chars: (Array.isArray(item.content) ? item.content : []).reduce((n, c) => n + (c && typeof c.text === 'string' ? c.text.length : 0), 0), command: false });
          nextTrigger = 'human';
        } else if (item.type === 'ContextCompaction') s.s.compactions.push({ ts, trigger: 'unknown', preTokens: null, inferred: false });
        break;
      }
      case 'user_message':
        sawUserEvent = true;
        nextTrigger = 'human';
        s.s.userTurns.push({ ts, chars: typeof ev.message === 'string' ? ev.message.length : 0, command: false });
        break;
      case 'turn_aborted':
        s.s.interruptions.push({ ts, during: typeof ev.reason === 'string' && /^[\w -]{1,40}$/.test(ev.reason) ? ev.reason : 'response' });
        break;
      case 'error':
      case 'stream_error':
        s.s.apiErrors.push({ ts, kind: /context|too long/i.test(ev.message || '') ? 'context-overflow' : /rate|limit/i.test(ev.message || '') ? 'rate-limit' : 'api-error', retry: null });
        break;
      case 'context_compacted':
        s.s.compactions.push({ ts, trigger: 'unknown', preTokens: null, inferred: false });
        break;
      case 'exec_command_end': {
        const rec = s.toolIndex.get(ev.call_id);
        if (rec && rec.exitCode == null && ev.exit_code != null) {
          rec.exitCode = ev.exit_code;
          if (ev.exit_code !== 0 && !rec.isError) { rec.isError = true; rec.errorClass = rec.errorClass || 'error'; }
        }
        break;
      }
      default:
        break;
    }
  }

  if (b) {
    if (!sawUserEvent) b.s.userTurns.push(...fallbackUserTurns);
    // Drop duplicate compaction records emitted as both item and event.
    b.s.compactions.sort((x, y) => (x.ts ?? 0) - (y.ts ?? 0));
    // A compaction record before the first model request is seeded context (e.g. a forked
    // or review thread), not a compaction that happened during this session.
    const firstReq = b.s.requests.length ? Math.min(...b.s.requests.map((r) => r.ts ?? Infinity)) : null;
    if (firstReq != null) b.s.compactions = b.s.compactions.filter((c) => c.ts == null || c.ts >= firstReq);
    b.s.compactions = b.s.compactions.filter((c, i, a) => i === 0 || c.ts == null || Math.abs(c.ts - (a[i - 1].ts ?? 0)) > 15000);
    for (const t of b.s.tools) delete t.pendingClass;
    if (!b.s.capabilities.tokens) b.s.warnings.push('This rollout has no token_count events (older Codex format): token, cache and context metrics are unavailable.');
    b.s.stats.lines += stats.lines;
    b.s.stats.malformed += stats.malformed;
    b.s.stats.unknownTypes += stats.unknownTypes;
  }
  return { stats, sessions: b ? 1 : 0 };
}
