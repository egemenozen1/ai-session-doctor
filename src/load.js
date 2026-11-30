// Log discovery, format detection and parsing orchestration.

import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { SessionBuilder } from './model.js';
import { parseClaudeFile } from './parsers/claude.js';
import { parseCodexFile } from './parsers/codex.js';

export function defaultLocations(env = process.env) {
  const home = homedir();
  const claude = [];
  if (env.CLAUDE_CONFIG_DIR) for (const d of env.CLAUDE_CONFIG_DIR.split(/[,;]/)) if (d.trim()) claude.push(join(d.trim(), 'projects'));
  claude.push(join(home, '.claude', 'projects'), join(home, '.config', 'claude', 'projects'));
  const codexHome = env.CODEX_HOME || join(home, '.codex');
  return [
    ...[...new Set(claude)].map((dir) => ({ tool: 'claude-code', dir })),
    { tool: 'codex', dir: join(codexHome, 'sessions') },
    { tool: 'codex', dir: join(codexHome, 'archived_sessions') },
  ];
}

async function walk(dir, out, depth = 0) {
  if (depth > 8) return;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out, depth + 1);
    else if (e.isFile() && e.name.toLowerCase().endsWith('.jsonl')) out.push(p);
  }
}

export async function findFiles(paths) {
  const files = [];
  const missing = [];
  for (const p of paths) {
    const abs = resolve(p);
    let st;
    try { st = await stat(abs); } catch { missing.push(abs); continue; }
    if (st.isDirectory()) await walk(abs, files);
    else if (st.isFile()) files.push(abs);
  }
  const uniq = [...new Set(files)];
  const withStat = [];
  for (const f of uniq) {
    try { const st = await stat(f); withStat.push({ file: f, size: st.size, mtime: st.mtimeMs }); } catch { /* vanished */ }
  }
  return { files: withStat, missing };
}

/** Sniff the first lines of a file. Returns 'claude-code' | 'codex' | 'unknown' | 'empty'. */
export async function detectFormat(file) {
  let fh;
  try {
    fh = await open(file, 'r');
    const buf = Buffer.alloc(64 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const text = buf.subarray(0, bytesRead).toString('utf8');
    const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 25);
    if (!lines.length) return 'empty';
    let claude = 0;
    let codex = 0;
    for (const l of lines) {
      let o;
      try { o = JSON.parse(l); } catch { continue; }
      if (!o || typeof o !== 'object') continue;
      if ('payload' in o && /^(session_meta|turn_context|response_item|event_msg|compacted)$/.test(o.type)) codex += 2;
      else if (o.record_type === 'state' || (o.id && 'instructions' in o && !o.sessionId)) codex += 2;
      else if (!o.sessionId && /^(message|function_call|function_call_output|reasoning)$/.test(o.type)) codex += 1;
      if (o.sessionId && /^(user|assistant|system|summary|progress|attachment)$/.test(o.type)) claude += 2;
      else if (o.type === 'summary' && o.leafUuid) claude += 2;
      else if (o.type === 'file-history-snapshot' || o.type === 'queue-operation') claude += 1;
    }
    if (claude === 0 && codex === 0) return 'unknown';
    return claude >= codex ? 'claude-code' : 'codex';
  } catch {
    return 'unknown';
  } finally {
    await fh?.close();
  }
}

export function parseSince(value, now = Date.now()) {
  if (!value) return null;
  const rel = String(value).match(/^(\d+)\s*([hdw])$/i);
  if (rel) {
    const n = Number(rel[1]);
    const unit = { h: 3600e3, d: 86400e3, w: 7 * 86400e3 }[rel[2].toLowerCase()];
    return now - n * unit;
  }
  const t = Date.parse(value);
  if (!Number.isFinite(t)) throw new Error(`Invalid --since value "${value}". Use e.g. 7d, 12h, 2w or 2026-11-01.`);
  return t;
}

/**
 * Discover, detect and parse logs.
 * @param {{paths:string[], since?:number|null, project?:string|null}} opts
 */
export async function loadSessions({ paths, since = null, project = null }) {
  const { files, missing } = await findFiles(paths);
  const sources = { scanned: 0, parsed: { 'claude-code': 0, codex: 0 }, skippedOld: 0, unsupported: [], empty: 0, missing, lines: 0, malformed: 0 };
  const builders = new Map();
  const ctx = {
    requestKeys: new Map(),
    builder(id, source) {
      const key = source + ':' + id;
      if (!builders.has(key)) builders.set(key, new SessionBuilder(id, source));
      return builders.get(key);
    },
  };

  files.sort((a, b) => a.mtime - b.mtime || a.file.localeCompare(b.file));
  for (const f of files) {
    if (since != null && f.mtime < since) { sources.skippedOld++; continue; }
    sources.scanned++;
    const fmt = await detectFormat(f.file);
    if (fmt === 'empty') { sources.empty++; continue; }
    if (fmt === 'unknown') { sources.unsupported.push(f.file); continue; }
    try {
      const r = fmt === 'claude-code' ? await parseClaudeFile(f.file, ctx) : await parseCodexFile(f.file, ctx);
      sources.parsed[fmt]++;
      sources.lines += r.stats.lines;
      sources.malformed += r.stats.malformed;
    } catch (err) {
      sources.unsupported.push(f.file + ' (' + (err && err.message ? err.message : 'read error') + ')');
    }
  }

  let sessions = [...builders.values()].map((b) => b.finalize());
  sessions = sessions.filter((s) => s.requests.length || s.tools.length || s.userTurns.length);
  if (since != null) sessions = sessions.filter((s) => (s.endedAt ?? 0) >= since);
  if (project) {
    const needle = project.toLowerCase();
    sessions = sessions.filter((s) => (s.cwd || '').toLowerCase().includes(needle));
  }
  return { sessions, sources };
}
