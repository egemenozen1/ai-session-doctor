// Claude Code transcript parser (~/.claude/projects/<project>/<session>.jsonl).
//
// Observed format facts this parser relies on:
// - One JSON object per line; `type` is user | assistant | system | summary | ...
// - A single API response can be split over several assistant lines that share
//   `message.id` (one per content block) and repeat the same `usage`. Usage is
//   therefore de-duplicated by message id + requestId.
// - Resumed sessions may copy earlier lines into a new file; the same global
//   de-duplication prevents double counting.
// - Compaction is recorded as `type: "system", subtype: "compact_boundary"` with
//   `compactMetadata.{trigger, preTokens}`; the summary that follows carries
//   `isCompactSummary: true`.
// - Subagent (Task) traffic is marked `isSidechain: true`.

import { basename } from 'node:path';
import { SessionBuilder, measureContent, readJsonl, shortHash, toMs } from '../model.js';
import { classifyClaudeTool, classifyError, normalizePath } from '../tools.js';

const KNOWN_TYPES = new Set(['user', 'assistant', 'system', 'summary', 'file-history-snapshot', 'queue-operation', 'progress', 'attachment', 'custom-title', 'tag']);

function apiErrorKind(text) {
  const t = String(text || '').toLowerCase();
  if (/overloaded|529/.test(t)) return 'overloaded';
  if (/rate.?limit|429|usage limit/.test(t)) return 'rate-limit';
  if (/prompt is too long|context.*(length|window)|too many tokens/.test(t)) return 'context-overflow';
  if (/timeout|timed out|connection|network|econnreset|fetch failed/.test(t)) return 'network';
  if (/500|internal server error|api_error/.test(t)) return 'server-error';
  return 'api-error';
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n');
  return '';
}

export async function parseClaudeFile(file, ctx) {
  const stats = { lines: 0, malformed: 0, unknownTypes: 0 };
  const fileId = basename(file).replace(/\.jsonl$/i, '');
  const touched = new Set();
  const trigger = new Map(); // per session+context: what the next request responds to
  let lastTs = null;

  for await (const { obj } of readJsonl(file, stats)) {
    if (!KNOWN_TYPES.has(obj.type)) { stats.unknownTypes++; continue; }
    const sid = obj.sessionId || fileId;
    const b = ctx.builder(sid, 'claude-code');
    touched.add(b);
    b.addFile(file);
    const ts = toMs(obj.timestamp) ?? lastTs;
    if (ts != null) lastTs = ts;
    b.meta({ cwd: obj.cwd, gitBranch: obj.gitBranch, cliVersion: obj.version });
    const side = !!obj.isSidechain;
    const agent = side ? obj.agentId || 'subagent' : null;
    const tkey = sid + '|' + (agent || 'main');

    if (obj.type === 'attachment') {
      // Claude Code injects a note when a file changed outside the agent (editor, formatter, git).
      const a = obj.attachment;
      if (a && a.type === 'edited_text_file' && typeof a.filename === 'string') b.s.externalChanges.push({ ts, path: normalizePath(a.filename, obj.cwd || b.s.cwd) });
      continue;
    }

    if (obj.type === 'system') {
      if (obj.subtype === 'compact_boundary') {
        const m = obj.compactMetadata || {};
        b.s.compactions.push({ ts, trigger: m.trigger === 'manual' || m.trigger === 'auto' ? m.trigger : 'unknown', preTokens: Number(m.preTokens) || null, inferred: false });
      } else if (obj.subtype === 'api_error' || obj.level === 'error') {
        b.s.apiErrors.push({ ts, kind: apiErrorKind(obj.content || obj.error?.message || obj.cause?.code), retry: obj.retryAttempt ?? null });
      }
      b.touch(ts);
      continue;
    }

    if (obj.type === 'assistant') {
      const msg = obj.message || {};
      const content = Array.isArray(msg.content) ? msg.content : [];
      if (obj.isApiErrorMessage || (msg.model === '<synthetic>' && /^api error/i.test(textOf(content)))) {
        b.s.apiErrors.push({ ts, kind: apiErrorKind(textOf(content)), retry: null });
        b.touch(ts);
        continue;
      }
      const u = msg.usage;
      if (u && msg.model && msg.model !== '<synthetic>') {
        const key = (msg.id || '') + ':' + (obj.requestId || '');
        const prev = msg.id ? ctx.requestKeys.get(key) : null;
        if (prev) {
          // Same response split over several lines: keep the largest output count.
          if (prev.sid === sid) prev.rec.output = Math.max(prev.rec.output, u.output_tokens || 0);
        } else {
          const input = u.input_tokens || 0;
          const cacheRead = u.cache_read_input_tokens || 0;
          const cacheWrite = u.cache_creation_input_tokens || 0;
          const cacheWrite1h = u.cache_creation?.ephemeral_1h_input_tokens || 0;
          const rec = { ts, model: msg.model, input, cacheRead, cacheWrite, cacheWrite1h, output: u.output_tokens || 0, reasoning: null, context: input + cacheRead + cacheWrite, window: null, side, agent, key, trigger: trigger.get(tkey) || 'human', fast: u.speed === 'fast' };
          trigger.set(tkey, 'continue');
          b.addRequest(rec);
          if (cacheWrite || cacheRead) b.s.capabilities.cacheWrites = true;
          if (msg.id) ctx.requestKeys.set(key, { rec, sid });
        }
      }
      for (const block of content) {
        if (!block || block.type !== 'tool_use' || !block.id) continue;
        if (b.toolIndex.has(block.id)) continue;
        const cls = classifyClaudeTool(block.name, block.input, obj.cwd || b.s.cwd);
        b.addTool({
          id: block.id, ts, name: block.name || 'unknown', kind: cls.kind, target: cls.target,
          writes: cls.writes || cls.shell?.writes || [], mutates: !!cls.shell?.mutates,
          reads: cls.shell?.reads || (cls.kind === 'read' && cls.target.path ? [{ path: cls.target.path, range: cls.target.range || '' }] : []),
          inputHash: shortHash(block.input ?? {}), side, agent, polling: !!cls.polling,
          reqKey: (msg.id || '') + ':' + (obj.requestId || ''),
        });
      }
      b.touch(ts);
      continue;
    }

    if (obj.type === 'user') {
      const msg = obj.message || {};
      const content = msg.content;
      if (Array.isArray(content) && content.some((c) => c && c.type === 'tool_result')) {
        for (const c of content) {
          if (!c || c.type !== 'tool_result') continue;
          const m = measureContent(c.content);
          const res = { resultChars: m.chars, resultTokens: m.tokens, resultTs: ts };
          const tur = obj.toolUseResult;
          if (tur && typeof tur === 'object' && tur.file && typeof tur.file === 'object') {
            res.fileInfo = { numLines: tur.file.numLines ?? null, totalLines: tur.file.totalLines ?? null };
          }
          const cls = c.is_error ? classifyError(m.sample) : null;
          if (c.is_error) {
            res.isError = cls !== 'interrupted' && cls !== 'rejected';
            res.errorClass = cls;
          }
          if (cls === 'interrupted') b.s.interruptions.push({ ts, during: 'tool' });
          b.resolveTool(c.tool_use_id, res);
        }
        trigger.set(tkey, 'tool');
        b.touch(ts);
        continue;
      }
      if (obj.isMeta || obj.isCompactSummary) {
        if (obj.isCompactSummary) {
          const last = b.s.compactions[b.s.compactions.length - 1];
          if (!last || ts == null || Math.abs((last.ts ?? 0) - ts) > 120000) b.s.compactions.push({ ts, trigger: 'unknown', preTokens: null, inferred: false });
        }
        b.touch(ts);
        continue;
      }
      const text = textOf(content);
      const kind = obj.origin && typeof obj.origin.kind === 'string' ? obj.origin.kind : null;
      if ((kind && kind !== 'human') || /^\s*<(task-notification|system-reminder|background-task)/.test(text)) {
        // System-generated input (background task finished, reminders): not a human prompt.
        b.s.notifications.push({ ts, kind: kind && /^[\w-]{1,40}$/.test(kind) ? kind : 'notification' });
        trigger.set(tkey, 'notification');
      } else if (/^\[Request interrupted by user/.test(text.trim())) {
        b.s.interruptions.push({ ts, during: 'response' });
      } else if (/^<local-command-(stdout|stderr)>/.test(text.trim())) {
        // Output of a local slash command: not a prompt.
      } else if (text.trim() && !side) {
        b.s.userTurns.push({ ts, chars: text.length, command: /^<command-name>/.test(text.trim()) });
        trigger.set(tkey, 'human');
      }
      b.touch(ts);
    }
  }

  for (const b of touched) {
    b.s.stats.lines += stats.lines;
    b.s.stats.malformed += stats.malformed;
    b.s.stats.unknownTypes += stats.unknownTypes;
  }
  return { stats, sessions: touched.size };
}
