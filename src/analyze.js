// Deterministic session analysis: metrics + diagnostic findings.
// Every finding states its basis:
//   measured  - read directly from the log (token counts, flags, exit codes)
//   heuristic - an interpretation of measured events that can be wrong
//   mixed     - measured numbers with a heuristic attribution or cause

export const THRESHOLDS = {
  contextPressurePct: 0.85,
  contextCriticalPct: 0.95,
  contextJumpTokens: 25_000,
  largeOutputTokens: 10_000,
  redundantReadsMin: 3,
  duplicateCallsMin: 3,
  blindRetryMin: 2,
  stuckFailuresMin: 5,
  editMismatchMin: 2,
  failureRateMin: 0.25,
  failureRateMinCalls: 8,
  cacheTtlMs: 5 * 60_000,
  cacheTtl1hMs: 60 * 60_000,
  cacheRebuildMinContext: 20_000,
  lowCacheReuse: 0.5,
  lowCacheReuseMinRequests: 10,
  rejectionsMin: 3,
  interruptionsMin: 3,
  inferredCompactionDrop: 0.4,
  inferredCompactionMinContext: 50_000,
  largeContextTokens: 200_000,
  largeContextShare: 0.5,
  largeContextMinRequests: 10,
  replayWindow: 250_000,
  replayKeep: 30_000,
  replayMinReduction: 0.15,
  bookkeepingMin: 8,
  bookkeepingShare: 0.1,
};

/** Context-size bands used for the "where do tokens go" breakdown. */
export const CONTEXT_BANDS = [
  { label: '<50k', min: 0, max: 50_000 },
  { label: '50–100k', min: 50_000, max: 100_000 },
  { label: '100–200k', min: 100_000, max: 200_000 },
  { label: '200–300k', min: 200_000, max: 300_000 },
  { label: '300–500k', min: 300_000, max: 500_000 },
  { label: '≥500k', min: 500_000, max: Infinity },
];

export function contextBands(requests) {
  const out = CONTEXT_BANDS.map((b) => ({ label: b.label, min: b.min, requests: 0, tokens: 0, cost: 0 }));
  for (const r of requests) {
    const i = CONTEXT_BANDS.findIndex((b) => r.context >= b.min && r.context < b.max);
    const o = out[i < 0 ? 0 : i];
    o.requests++; o.tokens += r.input + r.cacheRead + r.cacheWrite + r.output; o.cost += r.cost || 0;
  }
  return out;
}

const T = THRESHOLDS;
const sum = (arr, f) => arr.reduce((a, x) => a + (f ? f(x) : x), 0);
const fmtK = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(Math.round(n)));
const pct = (x) => Math.round(x * 100) + '%';

function tool(source) {
  return source === 'codex'
    ? { name: 'Codex', compact: '/compact', fresh: 'start a new session (/new)', memory: 'AGENTS.md' }
    : { name: 'Claude Code', compact: '/compact <what to keep>', fresh: 'run /clear (or start a new session)', memory: 'CLAUDE.md' };
}

// ------------------------------------------------------------------ metrics

export function sessionMetrics(s, prices) {
  const main = s.requests.filter((r) => !r.side);
  const tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 };
  let cost = 0;
  let unpricedTokens = 0;
  const costParts = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const models = new Map();
  for (const r of s.requests) {
    const cp = prices.costParts(r.model, r);
    if (cp) for (const k of Object.keys(costParts)) costParts[k] += cp[k];
    tokens.input += r.input; tokens.cacheRead += r.cacheRead; tokens.cacheWrite += r.cacheWrite; tokens.output += r.output;
    tokens.reasoning += r.reasoning || 0;
    const c = prices.cost(r.model, r);
    const t = r.input + r.cacheRead + r.cacheWrite + r.output;
    r.cost = c;
    if (c == null) unpricedTokens += t; else cost += c;
    const m = models.get(r.model) || { model: r.model, requests: 0, tokens: 0, cost: 0, priced: c != null };
    m.requests++; m.tokens += t; m.cost += c || 0;
    models.set(r.model, m);
  }
  const total = tokens.input + tokens.cacheRead + tokens.cacheWrite + tokens.output;
  const promptTotal = tokens.input + tokens.cacheRead + tokens.cacheWrite;

  // Context window: reported (Codex) > model table > inferred from observed size.
  let peak = 0; let peakTs = null; let window = null; let windowSource = 'unknown';
  for (const r of main) {
    if (r.context > peak) { peak = r.context; peakTs = r.ts; }
    if (r.window) { window = Math.max(window || 0, r.window); windowSource = 'reported'; }
  }
  if (!window && main.length) {
    const counts = new Map();
    for (const r of main) counts.set(r.model, (counts.get(r.model) || 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const w = prices.window(top);
    if (w) { window = w; windowSource = 'model table'; }
  }
  if (window && peak > window) { window = window < 1_000_000 ? 1_000_000 : peak; windowSource = 'inferred'; }
  for (const r of main) if (!r.window) r.window = window;

  // Inferred compactions: large drops in context with no recorded boundary.
  const compactions = s.compactions.map((c) => ({ ...c }));
  for (let i = 1; i < main.length; i++) {
    const a = main[i - 1]; const b = main[i];
    if (a.context >= T.inferredCompactionMinContext && b.context < a.context * (1 - T.inferredCompactionDrop)) {
      const near = compactions.some((c) => c.ts != null && c.ts >= (a.ts ?? 0) - 120_000 && c.ts <= (b.ts ?? 0) + 120_000);
      if (!near) compactions.push({ ts: b.ts, trigger: 'unknown', preTokens: a.context, inferred: true });
    }
  }
  compactions.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));

  const calls = s.tools.filter((t) => t.kind !== 'meta');
  const failures = calls.filter((t) => t.isError);
  const rejected = s.tools.filter((t) => t.errorClass === 'rejected');
  const byKind = {};
  for (const t of s.tools) byKind[t.kind] = (byKind[t.kind] || 0) + 1;
  const byName = new Map();
  for (const t of s.tools) {
    const e = byName.get(t.name) || { name: t.name, kind: t.kind, calls: 0, errors: 0, resultTokens: 0 };
    e.calls++; if (t.isError) e.errors++; e.resultTokens += t.resultTokens || 0;
    byName.set(t.name, e);
  }

  // Active time: sum of gaps shorter than 15 minutes.
  const stamps = [...s.requests.map((r) => r.ts), ...s.tools.map((t) => t.ts), ...s.userTurns.map((u) => u.ts)].filter((x) => x != null).sort((a, b) => a - b);
  let activeMs = 0;
  for (let i = 1; i < stamps.length; i++) { const g = stamps[i] - stamps[i - 1]; if (g < 15 * 60_000) activeMs += g; }

  const sideTokens = sum(s.requests.filter((r) => r.side), (r) => r.input + r.cacheRead + r.cacheWrite + r.output);
  const agents = new Map();
  for (const r of s.requests.filter((x) => x.side)) {
    const a = agents.get(r.agent) || { requests: 0, tokens: 0, startContext: r.context };
    a.requests++; a.tokens += r.input + r.cacheRead + r.cacheWrite + r.output;
    agents.set(r.agent, a);
  }
  const bk = findBookkeeping(s);

  return {
    requests: s.requests.length,
    mainRequests: main.length,
    tokens: { ...tokens, total },
    cost,
    costParts,
    unpricedTokens,
    priced: unpricedTokens === 0 && s.requests.length > 0,
    avgContext: main.length ? sum(main, (r) => r.context) / main.length : null,
    bands: contextBands(s.requests),
    bookkeeping: bk ? { requests: bk.list.length, polling: bk.polling, notification: bk.notification, context: bk.context, share: main.length ? bk.list.length / main.length : 0 } : null,
    notifications: s.notifications.length,
    subagents: { count: agents.size, avgStartContext: agents.size ? sum([...agents.values()], (a) => a.startContext) / agents.size : null, tokens: sideTokens },
    models: [...models.values()].sort((a, b) => b.tokens - a.tokens),
    cacheHitRate: promptTotal > 0 ? tokens.cacheRead / promptTotal : null,
    context: { peak, peakTs, window, windowSource, peakPct: window ? peak / window : null },
    compactions: {
      list: compactions,
      auto: compactions.filter((c) => c.trigger === 'auto').length,
      manual: compactions.filter((c) => c.trigger === 'manual').length,
      unknown: compactions.filter((c) => c.trigger === 'unknown' && !c.inferred).length,
      inferred: compactions.filter((c) => c.inferred).length,
    },
    durationMs: s.startedAt != null && s.endedAt != null ? s.endedAt - s.startedAt : null,
    activeMs,
    userTurns: s.userTurns.filter((u) => !u.command).length,
    commands: s.userTurns.filter((u) => u.command).length,
    interruptions: s.interruptions.length,
    apiErrors: s.apiErrors.length,
    tools: {
      calls: s.tools.length,
      failures: failures.length,
      rejected: rejected.length,
      failureRate: calls.length ? failures.length / calls.length : null,
      resultTokens: sum(s.tools, (t) => t.resultTokens || 0),
      byKind,
      byName: [...byName.values()].sort((a, b) => b.calls - a.calls),
    },
    subagentShare: total ? sideTokens / total : 0,
  };
}

// ------------------------------------------------------------------ detectors

function ctxKey(t) { return t.side ? 'agent:' + (t.agent || '?') : 'main'; }
function changesFiles(t) { return !t.isError && t.errorClass == null && ((t.writes && t.writes.length > 0) || !!t.mutates); }

export function findRedundantReads(s) {
  const state = new Map();
  const pathEpoch = new Map();
  let globalEpoch = 0;
  const comps = s.compactions.filter((c) => c.ts != null).map((c) => c.ts).sort((a, b) => a - b);
  let ci = 0;
  const events = [];
  const perPath = new Map();
  const ext = (s.externalChanges || []).filter((e) => e.ts != null && e.path);
  let ei = 0;
  for (const t of s.tools) {
    while (ci < comps.length && t.ts != null && comps[ci] <= t.ts) { state.delete('main'); ci++; }
    // Files changed outside the agent (reported by the CLI) make the next read legitimate.
    while (ei < ext.length && t.ts != null && ext[ei].ts <= t.ts) { pathEpoch.set(ext[ei].path, (pathEpoch.get(ext[ei].path) || 0) + 1); ei++; }
    // Only successful writes change a file; a failed edit leaves it as it was.
    if (!t.isError && t.errorClass == null) {
      for (const w of t.writes || []) pathEpoch.set(w, (pathEpoch.get(w) || 0) + 1);
      if (t.mutates) globalEpoch++;
    }
    if (t.kind !== 'read' || t.isError || !t.hasResult || !(t.reads && t.reads.length)) continue;
    const k = ctxKey(t);
    if (!state.has(k)) state.set(k, new Map());
    const st = state.get(k);
    for (const r of t.reads) {
      const ep = globalEpoch + ':' + (pathEpoch.get(r.path) || 0);
      if (!st.has(r.path)) st.set(r.path, new Map());
      const ranges = st.get(r.path);
      const same = ranges.get(r.range);
      const full = ranges.get('');
      const prior = same && same.ep === ep ? same : full && full.ep === ep ? full : null;
      const pp = perPath.get(r.path) || { path: r.path, reads: 0, redundant: 0, tokens: 0 };
      pp.reads++;
      if (prior) {
        const tokens = Math.round((t.resultTokens || 0) / t.reads.length);
        pp.redundant++; pp.tokens += tokens;
        events.push({ ts: t.ts, path: r.path, range: r.range, tokens, tool: t.name });
      } else {
        ranges.set(r.range, { ep });
      }
      perPath.set(r.path, pp);
    }
  }
  return { events, perPath: [...perPath.values()].filter((p) => p.redundant > 0).sort((a, b) => b.redundant - a.redundant || b.tokens - a.tokens) };
}

const TRIVIAL = /^(sleep|echo|pwd|date|wait|true|clear|cls|printf)$/;

function callKey(t) {
  if (t.target?.command) return t.name + '|' + t.target.command.replace(/\s+/g, ' ').trim();
  return t.name + '|' + t.inputHash;
}

export function findDuplicateCalls(s) {
  let epoch = 0;
  const seen = new Map();
  const groups = new Map();
  for (const t of s.tools) {
    if (changesFiles(t)) epoch++;
    if (!['search', 'shell', 'web', 'mcp', 'other'].includes(t.kind)) continue;
    if (t.target?.program && TRIVIAL.test(t.target.program)) continue;
    if (!t.hasResult) continue;
    const key = ctxKey(t) + '|' + callKey(t);
    const prev = seen.get(key);
    if (prev && prev.epoch === epoch && prev.ok && !t.isError && t.errorClass == null) {
      const g = groups.get(key) || { name: t.name, target: t.target, kind: t.kind, repeats: 0, tokens: 0, firstTs: prev.ts, lastTs: t.ts };
      g.repeats++; g.tokens += t.resultTokens || 0; g.lastTs = t.ts;
      groups.set(key, g);
    }
    seen.set(key, { epoch, ok: !t.isError && t.errorClass == null, ts: t.ts });
  }
  const list = [...groups.values()].sort((a, b) => b.repeats - a.repeats || b.tokens - a.tokens);
  return { groups: list, repeats: sum(list, (g) => g.repeats), tokens: sum(list, (g) => g.tokens) };
}

function signature(t) {
  if (t.kind === 'edit' && t.target?.path) return t.name + '|' + t.target.path;
  if (t.target?.command) {
    const parts = t.target.command.trim().split(/\s+/).filter((p) => !p.startsWith('-'));
    return t.name + '|' + parts.slice(0, 2).join(' ');
  }
  if (t.target?.path) return t.name + '|' + t.target.path;
  return t.name;
}

export function findRetryLoops(s) {
  let epoch = 0;
  const lastExact = new Map();
  const blind = [];
  const sig = new Map();
  const stuck = [];
  const flush = (k, st) => { if (st && st.fails >= T.stuckFailuresMin) stuck.push({ ...st, key: k }); };
  for (const t of s.tools) {
    if (t.kind === 'meta' || !t.hasResult) continue;
    const exact = ctxKey(t) + '|' + callKey(t);
    if (t.isError) {
      const prev = lastExact.get(exact);
      if (prev && prev.isError && prev.epoch === epoch) blind.push({ ts: t.ts, name: t.name, target: t.target, errorClass: t.errorClass });
      const k = ctxKey(t) + '|' + signature(t);
      const st = sig.get(k) || { name: t.name, target: t.target, fails: 0, firstTs: t.ts, lastTs: t.ts, classes: {} };
      st.fails++; st.lastTs = t.ts; st.classes[t.errorClass || 'error'] = (st.classes[t.errorClass || 'error'] || 0) + 1;
      sig.set(k, st);
    } else {
      const k = ctxKey(t) + '|' + signature(t);
      if (sig.has(k)) { flush(k, sig.get(k)); sig.delete(k); }
    }
    lastExact.set(exact, { isError: t.isError, epoch });
    if (changesFiles(t)) epoch++;
  }
  for (const [k, st] of sig) flush(k, st);
  // Group blind retries by call.
  const byCall = new Map();
  for (const b of blind) {
    const k = b.name + '|' + (b.target?.command || b.target?.path || '');
    const g = byCall.get(k) || { name: b.name, target: b.target, repeats: 0, errorClass: b.errorClass, firstTs: b.ts };
    g.repeats++;
    byCall.set(k, g);
  }
  return { blind: [...byCall.values()].sort((a, b) => b.repeats - a.repeats), blindCount: blind.length, stuck: stuck.sort((a, b) => b.fails - a.fails) };
}

export function findContextJumps(s) {
  const main = s.requests.filter((r) => !r.side && r.ts != null);
  const jumps = [];
  for (let i = 1; i < main.length; i++) {
    const a = main[i - 1]; const b = main[i];
    const delta = b.context - a.context;
    if (delta < T.contextJumpTokens) continue;
    const contributors = s.tools
      .filter((t) => !t.side && (t.resultTs ?? t.ts) != null && (t.resultTs ?? t.ts) > a.ts && (t.resultTs ?? t.ts) <= b.ts && t.resultTokens > 0)
      .sort((x, y) => y.resultTokens - x.resultTokens);
    const userChars = sum(s.userTurns.filter((u) => u.ts > a.ts && u.ts <= b.ts), (u) => u.chars);
    const explained = sum(contributors, (t) => t.resultTokens) + Math.round(userChars / 4);
    jumps.push({ ts: b.ts, from: a.context, to: b.context, delta, contributors: contributors.slice(0, 3), userTokens: Math.round(userChars / 4), explainedShare: Math.min(1, explained / delta) });
  }
  return jumps.sort((a, b) => b.delta - a.delta);
}

export function findCacheRebuilds(s) {
  const main = s.requests.filter((r) => !r.side && r.ts != null);
  const uses1h = s.requests.some((r) => r.cacheWrite1h > 0);
  const ttl = uses1h ? T.cacheTtl1hMs : T.cacheTtlMs;
  const events = [];
  for (let i = 1; i < main.length; i++) {
    const a = main[i - 1]; const b = main[i];
    const gap = b.ts - a.ts;
    if (gap <= ttl || b.context < T.cacheRebuildMinContext) continue;
    if (s.source === 'codex') {
      if (b.cacheRead < 0.2 * b.context && a.cacheRead >= 0.5 * a.context) events.push({ ts: b.ts, gapMs: gap, tokens: b.input, cost: b.cost });
    } else if (b.cacheWrite >= 0.5 * b.context) {
      events.push({ ts: b.ts, gapMs: gap, tokens: b.cacheWrite, cost: b.cost });
    }
  }
  return { events, ttlMs: ttl, ttlAssumed: true };
}

export function findModelSwitches(s) {
  const main = s.requests.filter((r) => !r.side);
  const out = [];
  for (let i = 1; i < main.length; i++) {
    const a = main[i - 1]; const b = main[i];
    if (a.model !== b.model && a.model !== 'unknown' && b.model !== 'unknown') {
      out.push({ ts: b.ts, from: a.model, to: b.model, coldCache: b.context > 0 && b.cacheRead < 0.2 * b.context, tokens: b.cacheWrite || b.input });
    }
  }
  return out;
}

/** Main-thread requests that only did bookkeeping: polling/meta tools, or answering a system notification. */
export function findBookkeeping(s) {
  if (!s.tools.some((t) => t.reqKey) && !s.requests.some((r) => r.trigger === 'notification')) return null;
  const byReq = new Map();
  for (const t of s.tools) if (t.reqKey) { if (!byReq.has(t.reqKey)) byReq.set(t.reqKey, []); byReq.get(t.reqKey).push(t); }
  const list = [];
  let polling = 0; let notification = 0;
  for (const r of s.requests) {
    if (r.side) continue;
    const tools = byReq.get(r.key) || [];
    if (tools.length && tools.every((t) => t.kind === 'meta')) {
      const isPoll = tools.some((t) => t.polling);
      if (isPoll) polling++;
      list.push({ ts: r.ts, key: r.key, context: r.context, reason: isPoll ? 'polling' : 'bookkeeping tools only' });
    } else if (!tools.length && r.trigger === 'notification') {
      notification++;
      list.push({ ts: r.ts, key: r.key, context: r.context, reason: 'reply to a background notification' });
    }
  }
  return { list, polling, notification, context: sum(list, (x) => x.context) };
}

/**
 * What-if replay (heuristic): re-run the recorded context growth as if the session had
 * compacted whenever context exceeded `window`, keeping `keep` tokens. Ignores re-reading
 * after compaction and summary quality, so it is an estimate, never a promise.
 */
export function replayCompaction(requests, window = T.replayWindow, keep = T.replayKeep) {
  let offset = 0; let prev = null; let actual = 0; let sim = 0; let n = 0;
  for (const r of requests) {
    if (prev != null && r.context < prev * 0.6) offset = 0; // a real compaction or clear happened
    let c = r.context - offset;
    if (c > window) { offset = r.context - keep; c = keep; n++; }
    if (c < 0) { offset = 0; c = r.context; }
    actual += r.context; sim += c; prev = r.context;
  }
  return { window, keep, compactions: n, actual, simulated: sim, reduction: actual ? 1 - sim / actual : 0 };
}

// ------------------------------------------------------------------ findings

function finding(f) {
  return { recommendation: [], evidence: [], tokensInvolved: null, ...f };
}

export function diagnose(s, m) {
  const out = [];
  const tl = tool(s.source);
  const ctx = m.context;

  if (ctx.peakPct != null && ctx.peakPct >= T.contextPressurePct) {
    out.push(finding({
      rule: 'context-pressure', basis: ctx.windowSource === 'reported' ? 'measured' : 'mixed',
      severity: ctx.peakPct >= T.contextCriticalPct ? 'high' : 'medium',
      title: 'Context window nearly full',
      summary: `Context peaked at ${fmtK(ctx.peak)} tokens, ${pct(ctx.peakPct)} of a ${fmtK(ctx.window)} window (${ctx.windowSource}).`,
      detail: 'Near the limit the agent is close to automatic compaction, which replaces history with a summary and can drop details it later has to rediscover. Every request also re-sends this whole context.',
      recommendation: [
        `Split long work into task-sized sessions: ${tl.fresh} once a task is done and carry state over in a short handover note.`,
        `Compact deliberately at a natural boundary (${tl.compact}) instead of waiting for the automatic trigger.`,
      ],
      evidence: [{ ts: ctx.peakTs, label: 'Peak context', value: ctx.peak, unit: 'tokens' }],
    }));
  }

  const mainReqs = s.requests.filter((r) => !r.side);
  const heavy = mainReqs.filter((r) => r.context >= T.largeContextTokens);
  const mainPrompt = sum(mainReqs, (r) => r.context);
  const heavyShare = mainPrompt ? sum(heavy, (r) => r.context) / mainPrompt : 0;
  if (heavy.length >= T.largeContextMinRequests && heavyShare >= T.largeContextShare) {
    const replay = replayCompaction(mainReqs);
    const avgHeavy = sum(heavy, (r) => r.context) / heavy.length;
    const heavyCost = sum(heavy, (r) => r.cost || 0);
    const evidence = [
      { label: `Requests at ≥${fmtK(T.largeContextTokens)} context`, value: heavy.length, unit: 'requests' },
      { label: 'Share of prompt tokens they processed', value: Math.round(heavyShare * 1000) / 10, unit: '%' },
      { label: 'Average context in those requests', value: Math.round(avgHeavy), unit: 'tokens' },
    ];
    if (m.cost > 0 && heavyCost > 0) evidence.push({ label: 'Share of the list-price estimate', value: Math.round((heavyCost / m.cost) * 1000) / 10, unit: '%' });
    if (replay.compactions && replay.reduction >= T.replayMinReduction) {
      evidence.push({ label: `What-if: compact at ${fmtK(replay.window)} (simulation)`, value: Math.round(replay.reduction * 1000) / 10, unit: '%', note: 'Fewer context tokens re-sent in a replay of this session. Ignores re-reading after compaction and summary quality; not a promised saving.' });
    }
    out.push(finding({
      rule: 'long-context-load', basis: 'measured',
      severity: heavyShare >= 0.7 && avgHeavy >= 300_000 ? 'high' : 'medium',
      title: 'Most tokens went into re-sending a very large context',
      summary: `${heavy.length} requests ran at ≥${fmtK(T.largeContextTokens)} context and processed ${pct(heavyShare)} of this session's prompt tokens (avg ${fmtK(avgHeavy)} per request${m.compactions.list.length ? '' : ', no compaction'}).`,
      detail: 'Every request re-sends the whole conversation. Prompt caching makes those tokens cheaper, not free: in long sessions the size of the context per request usually drives volume more than model choice or output. Lower raw totals elsewhere are not proof of better efficiency if the work was lighter.',
      recommendation: [
        'Treat ~250–300k context as a decision point at a natural boundary: continue, compact with focus instructions, or hand over to a fresh session with a short summary.',
        s.source === 'codex'
          ? 'Use /compact at task boundaries, or start a new session per task.'
          : 'Claude Code can compact earlier than the default: lower the auto-compact window (/autocompact, or autoCompactWindow in settings) and compare a later session.',
        'Read targeted ranges and filter command output so the context grows more slowly.',
      ],
      evidence,
      tokensInvolved: sum(heavy, (r) => r.context),
    }));
  }

  const bk = findBookkeeping(s);
  if (bk && bk.list.length >= T.bookkeepingMin && bk.list.length / Math.max(1, mainReqs.length) >= T.bookkeepingShare) {
    out.push(finding({
      rule: 'bookkeeping-turns', basis: 'heuristic',
      severity: bk.context >= 5_000_000 ? 'medium' : 'low',
      title: 'Turns spent waiting or on bookkeeping',
      summary: `${bk.list.length} of ${mainReqs.length} requests only polled, updated plans/todos, or answered a background notification, re-sending ${fmtK(bk.context)} context tokens in total.`,
      detail: 'Each turn re-sends the full context even when it does no real work. The request count and context are measured; classifying a turn as bookkeeping is a heuristic based on the tools it called (only status/wait/plan tools) or the input it answered (a system notification).',
      recommendation: [
        'Wait for background work in one blocking call, or let agents report once when done, instead of polling.',
        'Batch status checks and plan updates into turns that also do real work.',
      ],
      evidence: [
        { label: 'Polling turns', value: bk.polling, unit: 'requests' },
        { label: 'Replies to background notifications', value: bk.notification, unit: 'requests' },
        { label: 'Bookkeeping-only turns', value: bk.list.length - bk.polling - bk.notification, unit: 'requests' },
        ...bk.list.slice().sort((a, b) => b.context - a.context).slice(0, 4).map((x) => ({ ts: x.ts, label: x.reason, value: x.context, unit: 'tokens re-sent' })),
      ],
      tokensInvolved: bk.context,
    }));
  }

  const autoC = m.compactions.auto;
  const unknownC = m.compactions.unknown;
  const allC = m.compactions.list.length;
  if (autoC + unknownC + m.compactions.inferred >= 1) {
    const n = autoC + unknownC + m.compactions.inferred;
    const parts = [
      autoC ? `${autoC} automatic` : null,
      unknownC ? `${unknownC} with unrecorded trigger` : null,
      m.compactions.inferred ? `${m.compactions.inferred} inferred from sudden context drops` : null,
    ].filter(Boolean);
    out.push(finding({
      rule: 'auto-compaction', basis: m.compactions.inferred && !autoC && !unknownC ? 'heuristic' : 'measured',
      severity: n >= 2 ? 'medium' : 'low',
      title: n >= 2 ? 'Repeated compaction' : 'Context was compacted',
      summary: `${parts.join(', ')} compaction(s)${m.compactions.manual ? ` plus ${m.compactions.manual} manual` : ''}; ${allC} in total.`,
      detail: 'Automatic compaction triggers when the context is full. The summary keeps the gist but loses exact file contents and earlier tool output, which often leads to re-reading files afterwards.',
      recommendation: [
        `Compact manually at a natural break with focus instructions (${tl.compact}) so the summary keeps what matters.`,
        `Keep durable project facts (build/test commands, conventions) in ${tl.memory} instead of relying on conversation history.`,
      ],
      evidence: m.compactions.list.map((c) => ({ ts: c.ts, label: c.inferred ? 'Inferred compaction (context drop)' : `Compaction (${c.trigger})`, value: c.preTokens, unit: c.preTokens ? 'tokens before' : null })),
    }));
  }

  const jumps = findContextJumps(s);
  if (jumps.length) {
    const big = jumps[0];
    out.push(finding({
      rule: 'context-jumps', basis: 'mixed',
      severity: big.delta >= 60_000 || jumps.length >= 4 ? 'medium' : 'low',
      title: 'Sudden context growth',
      summary: `${jumps.length} step(s) added ≥${fmtK(T.contextJumpTokens)} tokens at once; the largest added ${fmtK(big.delta)} (${fmtK(big.from)} → ${fmtK(big.to)}).`,
      detail: 'Context growth is measured from request sizes. Attribution to the tool results that arrived in between is an estimate (characters ÷ 4). Large jumps stay in context for every later request until compaction.',
      recommendation: [
        'Ask for targeted reads (line ranges, symbols) instead of whole files or full command logs.',
        'Pipe noisy commands through filters (e.g. `| tail -n 50`, `--quiet`, `-q`) so only the relevant part enters the context.',
      ],
      evidence: jumps.slice(0, 5).map((j) => ({
        ts: j.ts, label: `+${fmtK(j.delta)} tokens`, value: j.delta, unit: 'tokens',
        contributors: j.contributors.map((t) => ({ tool: t.name, target: t.target, tokens: t.resultTokens })),
        note: j.explainedShare < 0.3 ? 'Mostly not explained by tool results (pasted text, attachments, images or injected context).' : null,
      })),
      tokensInvolved: sum(jumps, (j) => j.delta),
    }));
  }

  const large = s.tools.filter((t) => (t.resultTokens || 0) >= T.largeOutputTokens).sort((a, b) => b.resultTokens - a.resultTokens);
  if (large.length) {
    const tot = sum(large, (t) => t.resultTokens);
    const recs = new Set();
    for (const t of large) {
      if (t.kind === 'read') recs.add('Read large files in ranges (offset/limit, `sed -n 120,200p`) or search for the symbol first.');
      else if (t.kind === 'shell') recs.add('Trim command output: `| tail -n 80`, `--silent`/`-q`, or write logs to a file and grep them.');
      else if (t.kind === 'search') recs.add('Narrow searches: restrict paths/globs, list matching files first, cap results (head_limit / `-m`).');
      else if (t.kind === 'web') recs.add('Ask web fetches for a specific section or question rather than the whole page.');
      else if (t.kind === 'mcp') recs.add('Use MCP tool parameters that limit result size (filters, page size, fields).');
    }
    out.push(finding({
      rule: 'large-tool-outputs', basis: 'measured',
      severity: large.length >= 3 || tot >= 50_000 ? 'medium' : 'low',
      title: 'Large tool outputs entered the context',
      summary: `${large.length} tool result(s) of ≥${fmtK(T.largeOutputTokens)} est. tokens, ${fmtK(tot)} est. tokens in total.`,
      detail: 'Sizes are measured in characters and converted to tokens with a ~4 chars/token estimate. A large result is carried in the context for all following requests (usually as cheaper cache reads) until compaction.',
      recommendation: [...recs],
      evidence: large.slice(0, 8).map((t) => ({
        ts: t.ts, tool: t.name, target: t.target, value: t.resultTokens, unit: 'est. tokens',
        note: t.fileInfo && t.fileInfo.totalLines && t.fileInfo.numLines >= t.fileInfo.totalLines && t.fileInfo.totalLines >= 400 ? `Whole file read (${t.fileInfo.totalLines} lines)` : null,
      })),
      tokensInvolved: tot,
    }));
  }

  const rr = findRedundantReads(s);
  if (rr.events.length >= T.redundantReadsMin || rr.perPath.some((p) => p.redundant >= 2)) {
    const tok = sum(rr.events, (e) => e.tokens);
    out.push(finding({
      rule: 'redundant-reads', basis: 'heuristic',
      severity: tok >= 20_000 ? 'medium' : 'low',
      title: 'Files re-read without changes in between',
      summary: `${rr.events.length} re-read(s) of content already in context across ${rr.perPath.length} file(s), ~${fmtK(tok)} est. tokens.`,
      detail: 'A re-read counts only when the same file (and range) was read before in the same context, with no edit by the agent and no compaction in between. Changes made outside the agent (your editor, formatters, git) are invisible in the log, so some re-reads may be legitimate.',
      recommendation: [
        'Point the agent at exact locations ("see src/x.ts lines 40–90") instead of asking it to look again.',
        `Keep frequently needed facts (structure, commands, key APIs) in ${tl.memory} so they do not have to be re-read.`,
      ],
      evidence: rr.perPath.slice(0, 8).map((p) => ({ target: { path: p.path }, label: `${p.reads} reads`, value: p.redundant, unit: 'redundant', tokens: p.tokens })),
      tokensInvolved: tok,
    }));
  }

  const dup = findDuplicateCalls(s);
  if (dup.repeats >= T.duplicateCallsMin) {
    out.push(finding({
      rule: 'duplicate-calls', basis: 'heuristic',
      severity: dup.tokens >= 20_000 ? 'medium' : 'low',
      title: 'Identical tool calls repeated',
      summary: `${dup.repeats} repeat(s) of an identical, previously successful call with no edits in between (${fmtK(dup.tokens)} est. tokens of output).`,
      detail: 'Identical input, a successful earlier result and no file changes by the agent in between usually means the same answer was fetched twice. Commands that observe changing external state (servers, CI, time) can legitimately repeat.',
      recommendation: [
        'When the agent repeats a search or command, ask it to reuse the earlier result or summarise it once.',
        'For polling (CI, servers), prefer a single wait/watch command over repeated identical checks.',
      ],
      evidence: dup.groups.slice(0, 8).map((g) => ({ ts: g.firstTs, tool: g.name, target: g.target, value: g.repeats + 1, unit: 'identical calls', tokens: g.tokens })),
      tokensInvolved: dup.tokens,
    }));
  }

  const rl = findRetryLoops(s);
  if (rl.blindCount >= T.blindRetryMin || rl.stuck.length) {
    const worst = rl.stuck[0];
    out.push(finding({
      rule: 'retry-loops', basis: 'mixed',
      severity: (worst && worst.fails >= 8) || rl.blindCount >= 5 ? 'high' : 'medium',
      title: 'Failing calls retried',
      summary: [
        rl.blindCount ? `${rl.blindCount} identical retry(s) of a call that had just failed, with no change in between` : null,
        rl.stuck.length ? `${rl.stuck.length} operation(s) failed ${T.stuckFailuresMin}+ times before succeeding or being abandoned` : null,
      ].filter(Boolean).join('; ') + '.',
      detail: 'Failures are measured (error flags / exit codes). Calling a retry "blind" is a heuristic: the exact same input failed before and the agent changed no files in between, so the outcome was unlikely to differ.',
      recommendation: [
        'After two failures, stop and ask the agent to explain the root cause before trying again.',
        `Write the correct build/test/lint commands and environment quirks into ${tl.memory}.`,
      ],
      evidence: [
        ...rl.blind.slice(0, 5).map((b) => ({ ts: b.firstTs, tool: b.name, target: b.target, value: b.repeats, unit: 'blind retries', note: b.errorClass })),
        ...rl.stuck.slice(0, 5).map((st) => ({ ts: st.firstTs, tool: st.name, target: st.target, value: st.fails, unit: 'failures', note: Object.keys(st.classes).join(', ') })),
      ],
    }));
  }

  const mism = s.tools.filter((t) => t.errorClass === 'edit-mismatch' || t.errorClass === 'not-read');
  if (mism.length >= T.editMismatchMin) {
    out.push(finding({
      rule: 'edit-mismatches', basis: 'measured',
      severity: mism.length >= 5 ? 'medium' : 'low',
      title: 'Edits failed to match the file',
      summary: `${mism.length} edit(s) failed because the expected text was not found or the file had not been read.`,
      detail: 'This usually means the agent edited from a stale or partial view of the file, often after compaction, after a formatter rewrote it, or when the same text occurs more than once.',
      recommendation: [
        'Have the agent re-read only the target region right before editing after a formatter or a long gap.',
        'Run formatters at the end of a change instead of between edits.',
      ],
      evidence: mism.slice(0, 8).map((t) => ({ ts: t.ts, tool: t.name, target: t.target, note: t.errorClass === 'not-read' ? 'Edit before read' : 'Text not found' })),
    }));
  }

  const fr = m.tools.failureRate;
  const nonMeta = s.tools.filter((t) => t.kind !== 'meta').length;
  if (fr != null && fr >= T.failureRateMin && nonMeta >= T.failureRateMinCalls) {
    const classes = {};
    for (const t of s.tools) if (t.isError) classes[t.errorClass || 'error'] = (classes[t.errorClass || 'error'] || 0) + 1;
    out.push(finding({
      rule: 'high-failure-rate', basis: 'measured', severity: fr >= 0.4 ? 'high' : 'medium',
      title: 'High tool failure rate',
      summary: `${m.tools.failures} of ${nonMeta} tool calls failed (${pct(fr)}). User rejections are not counted.`,
      detail: 'Each failure costs a round trip and puts error output into the context. Clusters of the same error class usually point to one environmental cause.',
      recommendation: [
        'Look at the dominant error class below and fix its cause once (missing dependency, wrong working directory, wrong command).',
        `Record environment specifics (OS, shell, package manager) in ${tl.memory}.`,
      ],
      evidence: Object.entries(classes).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, value: v, unit: 'failures' })),
    }));
  }

  const cr = findCacheRebuilds(s);
  if (cr.events.length) {
    const tok = sum(cr.events, (e) => e.tokens);
    out.push(finding({
      rule: 'cache-rebuilds', basis: 'mixed',
      severity: cr.events.length >= 3 || tok >= 200_000 ? 'medium' : 'low',
      title: 'Prompt cache rebuilt after idle gaps',
      summary: `${cr.events.length} request(s) after a pause longer than ~${Math.round(cr.ttlMs / 60000)} min re-processed ${fmtK(tok)} tokens that were previously cached.`,
      detail: s.source === 'codex'
        ? 'Measured: cached input dropped to near zero after a pause. The cause (cache expiry) is inferred; OpenAI does not log cache lifetimes.'
        : 'Measured: these requests wrote most of their context to the cache again (billed at the higher cache-write rate). Cache lifetime is assumed from Anthropic defaults (5 min, or 1 h when 1-hour cache writes are seen).',
      recommendation: [
        `Before a break, wrap up or compact (${tl.compact}) so the context that must be rebuilt is smaller.`,
        'Returning to an old, very long session costs a full re-cache; a fresh session with a short summary is often cheaper.',
      ],
      evidence: cr.events.slice(0, 8).map((e) => ({ ts: e.ts, label: `after ${Math.round(e.gapMs / 60000)} min idle`, value: e.tokens, unit: 'tokens re-cached' })),
      tokensInvolved: tok,
    }));
  }

  if (m.cacheHitRate != null && m.cacheHitRate < T.lowCacheReuse && m.mainRequests >= T.lowCacheReuseMinRequests) {
    out.push(finding({
      rule: 'low-cache-reuse', basis: 'mixed', severity: 'low',
      title: 'Low prompt-cache reuse',
      summary: `Only ${pct(m.cacheHitRate)} of prompt tokens were served from cache across ${m.mainRequests} requests.`,
      detail: 'Agent sessions usually reuse most of the prompt between requests. Low reuse can come from frequent model switches, changing tool lists or instructions, long pauses, or a client that does not cache. The cause is not visible in the log.',
      recommendation: [
        'Avoid switching models mid-session; each model has its own cache.',
        'Avoid changing MCP servers, tools or memory files in the middle of a session.',
      ],
      evidence: [{ label: 'Cache read share', value: Math.round(m.cacheHitRate * 1000) / 10, unit: '%' }],
    }));
  }

  const sw = findModelSwitches(s).filter((x) => x.coldCache);
  if (sw.length) {
    out.push(finding({
      rule: 'model-switches', basis: 'measured', severity: 'low',
      title: 'Model switches restarted the cache',
      summary: `${sw.length} model switch(es) mid-session were followed by a cold cache (${fmtK(sum(sw, (x) => x.tokens))} tokens re-processed).`,
      detail: 'Prompt caches are per model, so switching models re-sends the full context uncached.',
      recommendation: ['Choose the model at the start of a task, or start a fresh session when switching.'],
      evidence: sw.slice(0, 6).map((x) => ({ ts: x.ts, label: `${x.from} → ${x.to}`, value: x.tokens, unit: 'tokens' })),
      tokensInvolved: sum(sw, (x) => x.tokens),
    }));
  }

  if (m.tools.rejected >= T.rejectionsMin) {
    out.push(finding({
      rule: 'user-rejections', basis: 'measured', severity: 'low',
      title: 'Many tool calls rejected',
      summary: `You rejected ${m.tools.rejected} tool call(s) in this session.`,
      detail: 'Rejections are often a sign that the agent lacked a constraint it should have known up front.',
      recommendation: [
        `State constraints at the start or in ${tl.memory} (files not to touch, commands not to run).`,
        'Consider a plan-first step for larger changes so the approach is agreed before tools run.',
      ],
      evidence: s.tools.filter((t) => t.errorClass === 'rejected').slice(0, 6).map((t) => ({ ts: t.ts, tool: t.name, target: t.target })),
    }));
  }

  if (m.interruptions >= T.interruptionsMin) {
    out.push(finding({
      rule: 'interruptions', basis: 'measured', severity: 'low',
      title: 'Frequent interruptions',
      summary: `You interrupted the agent ${m.interruptions} time(s).`,
      detail: 'Frequent course corrections can mean the task was under-specified. Interrupted work still consumed tokens.',
      recommendation: ['Spend a few lines up front on scope, acceptance criteria and files involved, or ask for a plan before execution.'],
      evidence: s.interruptions.slice(0, 6).map((i) => ({ ts: i.ts, label: 'Interrupted', note: i.during })),
    }));
  }

  if (m.apiErrors >= 1) {
    const kinds = {};
    for (const e of s.apiErrors) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
    out.push(finding({
      rule: 'api-errors', basis: 'measured', severity: m.apiErrors >= 5 || kinds['context-overflow'] ? 'medium' : 'low',
      title: 'API errors during the session',
      summary: `${m.apiErrors} API error(s): ${Object.entries(kinds).map(([k, v]) => `${k} ×${v}`).join(', ')}.`,
      detail: 'Overload and network errors are external. "Prompt too long" errors mean the context exceeded the model limit.',
      recommendation: kinds['context-overflow'] ? [`Context overflowed: ${tl.fresh} or compact earlier (${tl.compact}).`] : ['Usually transient; no action needed unless it repeats across sessions.'],
      evidence: Object.entries(kinds).map(([k, v]) => ({ label: k, value: v, unit: 'errors' })),
    }));
  }

  const order = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}

// ------------------------------------------------------------------ aggregate

function localDay(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function analyzeAll(sessions, prices) {
  const analyzed = sessions.map((s) => {
    const metrics = sessionMetrics(s, prices);
    const findings = diagnose(s, metrics);
    return { session: s, metrics, findings };
  }).sort((a, b) => (b.session.startedAt ?? 0) - (a.session.startedAt ?? 0));

  const daily = new Map();
  const byModel = new Map();
  for (const a of analyzed) {
    for (const r of a.session.requests) {
      if (r.ts != null) {
        const k = localDay(r.ts);
        const d = daily.get(k) || { day: k, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0, sessions: new Set() };
        d.input += r.input; d.cacheRead += r.cacheRead; d.cacheWrite += r.cacheWrite; d.output += r.output; d.cost += r.cost || 0; d.sessions.add(a.session.id);
        daily.set(k, d);
      }
      const mm = byModel.get(r.model) || { key: r.model, source: a.session.source, requests: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0, priced: r.cost != null, sessions: new Set(), ctxSum: 0 };
      mm.requests++; mm.ctxSum += r.context; mm.input += r.input; mm.cacheRead += r.cacheRead; mm.cacheWrite += r.cacheWrite; mm.output += r.output; mm.cost += r.cost || 0; mm.sessions.add(a.session.id);
      byModel.set(r.model, mm);
    }
  }

  const group = (keyFn) => {
    const g = new Map();
    for (const a of analyzed) {
      const k = keyFn(a);
      const e = g.get(k) || { key: k, sessions: 0, requests: 0, tokens: 0, cacheRead: 0, prompt: 0, cost: 0, peakPcts: [], findings: 0, high: 0, toolCalls: 0, failures: 0, source: a.session.source, ctxSum: 0, mainReq: 0 };
      e.sessions++; e.requests += a.metrics.requests; e.tokens += a.metrics.tokens.total; e.cost += a.metrics.cost;
      e.ctxSum += sum(a.session.requests.filter((r) => !r.side), (r) => r.context); e.mainReq += a.metrics.mainRequests;
      e.cacheRead += a.metrics.tokens.cacheRead; e.prompt += a.metrics.tokens.input + a.metrics.tokens.cacheRead + a.metrics.tokens.cacheWrite;
      if (a.metrics.context.peakPct != null) e.peakPcts.push(a.metrics.context.peakPct);
      e.findings += a.findings.length; e.high += a.findings.filter((f) => f.severity === 'high').length;
      e.toolCalls += a.metrics.tools.calls; e.failures += a.metrics.tools.failures;
      g.set(k, e);
    }
    return [...g.values()].map((e) => ({
      key: e.key, source: e.source, sessions: e.sessions, requests: e.requests, tokens: e.tokens, cost: e.cost,
      cacheHitRate: e.prompt ? e.cacheRead / e.prompt : null,
      avgPeakPct: e.peakPcts.length ? sum(e.peakPcts) / e.peakPcts.length : null,
      avgContext: e.mainReq ? e.ctxSum / e.mainReq : null,
      findingsPerSession: e.findings / e.sessions, high: e.high,
      failureRate: e.toolCalls ? e.failures / e.toolCalls : null, toolCalls: e.toolCalls,
    })).sort((a, b) => b.tokens - a.tokens);
  };

  const ruleSummary = new Map();
  for (const a of analyzed) {
    for (const f of a.findings) {
      const e = ruleSummary.get(f.rule) || { rule: f.rule, title: f.title, basis: f.basis, sessions: 0, high: 0, medium: 0, low: 0, tokensInvolved: 0, recommendation: f.recommendation };
      e.sessions++; e[f.severity]++; e.tokensInvolved += f.tokensInvolved || 0;
      ruleSummary.set(f.rule, e);
    }
  }

  const totals = {
    sessions: analyzed.length,
    requests: sum(analyzed, (a) => a.metrics.requests),
    tokens: ['input', 'cacheRead', 'cacheWrite', 'output', 'total'].reduce((o, k) => ((o[k] = sum(analyzed, (a) => a.metrics.tokens[k])), o), {}),
    cost: sum(analyzed, (a) => a.metrics.cost),
    unpricedTokens: sum(analyzed, (a) => a.metrics.unpricedTokens),
    toolCalls: sum(analyzed, (a) => a.metrics.tools.calls),
    failures: sum(analyzed, (a) => a.metrics.tools.failures),
    compactions: sum(analyzed, (a) => a.metrics.compactions.list.length),
    findings: sum(analyzed, (a) => a.findings.length),
    high: sum(analyzed, (a) => a.findings.filter((f) => f.severity === 'high').length),
    medium: sum(analyzed, (a) => a.findings.filter((f) => f.severity === 'medium').length),
    firstTs: Math.min(...analyzed.map((a) => a.session.startedAt ?? Infinity)),
    lastTs: Math.max(...analyzed.map((a) => a.session.endedAt ?? -Infinity)),
  };
  const prompt = totals.tokens.input + totals.tokens.cacheRead + totals.tokens.cacheWrite;
  totals.cacheHitRate = prompt ? totals.tokens.cacheRead / prompt : null;
  totals.costParts = ['input', 'cacheRead', 'cacheWrite', 'output'].reduce((o, k) => ((o[k] = sum(analyzed, (a) => a.metrics.costParts[k])), o), {});
  const allMain = analyzed.flatMap((a) => a.session.requests.filter((r) => !r.side));
  totals.avgContext = allMain.length ? sum(allMain, (r) => r.context) / allMain.length : null;
  totals.bands = contextBands(analyzed.flatMap((a) => a.session.requests));

  return {
    analyzed,
    totals,
    daily: [...daily.values()].map((d) => ({ ...d, sessions: d.sessions.size })).sort((a, b) => a.day.localeCompare(b.day)),
    byModel: [...byModel.values()].map((m) => ({ ...m, sessions: m.sessions.size, avgContext: m.requests ? m.ctxSum / m.requests : null, tokens: m.input + m.cacheRead + m.cacheWrite + m.output, cacheHitRate: (m.input + m.cacheRead + m.cacheWrite) ? m.cacheRead / (m.input + m.cacheRead + m.cacheWrite) : null })).sort((a, b) => b.tokens - a.tokens),
    byProject: group((a) => a.session.cwd || '(unknown project)'),
    bySource: group((a) => a.session.source),
    rules: [...ruleSummary.values()].sort((a, b) => b.high - a.high || b.medium - a.medium || b.sessions - a.sessions),
  };
}
