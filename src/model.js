// Normalised in-memory session model shared by all parsers.
// Parsers keep metadata only: sizes, flags, hashes, tool names, file paths and
// shell commands. Prompt text and tool output text are never stored.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export const IMAGE_TOKEN_ESTIMATE = 1500;

/** Rough token estimate from characters (~4 chars/token). Always labelled "est." in the UI. */
export function estimateTokens(chars) {
  return Math.round((chars || 0) / 4);
}

export function shortHash(value, len = 12) {
  return createHash('sha256').update(typeof value === 'string' ? value : stableStringify(value)).digest('hex').slice(0, len);
}

export function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}

export function toMs(ts) {
  if (ts == null) return null;
  const n = typeof ts === 'number' ? (ts < 1e12 ? ts * 1000 : ts) : Date.parse(ts);
  return Number.isFinite(n) ? n : null;
}

/** Measure text/blocks of a tool result without keeping them. */
export function measureContent(content) {
  let chars = 0;
  let images = 0;
  let text = '';
  const visit = (c) => {
    if (c == null) return;
    if (typeof c === 'string') { chars += c.length; if (text.length < 4000) text += c.slice(0, 4000 - text.length); return; }
    if (Array.isArray(c)) { c.forEach(visit); return; }
    if (typeof c === 'object') {
      if (c.type === 'image' || c.type === 'input_image') { images++; return; }
      if (typeof c.text === 'string') return visit(c.text);
      if (typeof c.content === 'string' || Array.isArray(c.content)) return visit(c.content);
      if (typeof c.output === 'string') return visit(c.output);
    }
  };
  visit(content);
  // `text` is a short prefix used only for local classification, then dropped.
  return { chars, images, tokens: estimateTokens(chars) + images * IMAGE_TOKEN_ESTIMATE, sample: text };
}

/** Split a stream on LF only. node:readline also breaks on U+2028/U+2029,
 *  which may legally appear unescaped inside JSON strings. */
async function* lines(stream) {
  let buf = '';
  for await (const chunk of stream) {
    buf += chunk;
    let start = 0;
    let i;
    while ((i = buf.indexOf('\n', start)) >= 0) { yield buf.slice(start, i); start = i + 1; }
    buf = buf.slice(start);
  }
  if (buf) yield buf;
}

export async function* readJsonl(file, stats) {
  let n = 0;
  for await (const line of lines(createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 }))) {
    n++;
    const s = line.trim();
    if (!s) continue;
    stats.lines++;
    let obj;
    try {
      obj = JSON.parse(s);
    } catch {
      stats.malformed++;
      continue;
    }
    if (obj && typeof obj === 'object') yield { obj, line: n };
    else stats.malformed++;
  }
}

export class SessionBuilder {
  constructor(id, source) {
    this.s = {
      id,
      source,
      files: [],
      cwd: null,
      gitBranch: null,
      cliVersion: null,
      startedAt: null,
      endedAt: null,
      requests: [],
      tools: [],
      userTurns: [],
      notifications: [],
      externalChanges: [],
      role: null,
      compactions: [],
      apiErrors: [],
      interruptions: [],
      warnings: [],
      capabilities: { tokens: false, cacheWrites: false, contextWindowReported: false, toolResults: false },
      stats: { lines: 0, malformed: 0, unknownTypes: 0 },
    };
    this.toolIndex = new Map();
  }

  touch(ts) {
    if (ts == null) return;
    if (this.s.startedAt == null || ts < this.s.startedAt) this.s.startedAt = ts;
    if (this.s.endedAt == null || ts > this.s.endedAt) this.s.endedAt = ts;
  }

  meta(m) {
    for (const k of ['cwd', 'gitBranch', 'cliVersion']) if (m[k] && !this.s[k]) this.s[k] = m[k];
  }

  addFile(f) { if (!this.s.files.includes(f)) this.s.files.push(f); }

  addRequest(r) { this.s.requests.push(r); this.s.capabilities.tokens = true; this.touch(r.ts); }

  addTool(t) {
    const rec = { resultChars: 0, resultTokens: 0, isError: false, errorClass: null, exitCode: null, durationMs: null, hasResult: false, ...t };
    this.s.tools.push(rec);
    if (t.id) this.toolIndex.set(t.id, rec);
    this.touch(t.ts);
    return rec;
  }

  resolveTool(id, res) {
    const rec = this.toolIndex.get(id);
    if (!rec) return null;
    Object.assign(rec, res, { hasResult: true });
    this.s.capabilities.toolResults = true;
    return rec;
  }

  finalize() {
    const s = this.s;
    const byTs = (a, b) => (a.ts ?? 0) - (b.ts ?? 0);
    s.requests.sort(byTs);
    s.tools.sort(byTs);
    s.userTurns.sort(byTs);
    s.externalChanges.sort(byTs);
    s.compactions.sort(byTs);
    if (s.stats.malformed) s.warnings.push(`${s.stats.malformed} malformed line(s) skipped`);
    return s;
  }
}
