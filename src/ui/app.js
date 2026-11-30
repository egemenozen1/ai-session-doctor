/* Session Doctor dashboard. Vanilla JS + SVG, no dependencies, no network.
   All log-derived strings are inserted with textContent, never as HTML. */
(() => {
  'use strict';

  const R = JSON.parse(document.getElementById('report-data').textContent);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const main = document.getElementById('main');
  const tip = document.getElementById('tip');

  // ------------------------------------------------------------ DOM helpers
  function append(el, kids) {
    for (const c of kids.flat(Infinity)) {
      if (c == null || c === false || c === '') continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  function setProps(el, props, isSvg) {
    if (!props) return;
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') isSvg ? el.setAttribute('class', v) : (el.className = v);
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk, sv);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  function h(tag, props, ...kids) { const el = document.createElement(tag); setProps(el, props, false); return append(el, kids); }
  function s(tag, props, ...kids) { const el = document.createElementNS(SVGNS, tag); setProps(el, props, true); return append(el, kids); }

  // ------------------------------------------------------------ formatting
  const fmtTok = (n) => n == null ? '–' : n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n));
  const fmtInt = (n) => n == null ? '–' : Math.round(n).toLocaleString('en-US');
  const fmtUsd = (n) => n == null ? '–' : n === 0 ? '$0.00' : n < 0.01 ? '<$0.01' : n < 1000 ? '$' + n.toFixed(2) : '$' + Math.round(n).toLocaleString('en-US');
  const fmtPct = (x, d = 0) => x == null || !isFinite(x) ? '–' : (x * 100).toFixed(d) + '%';
  const fmtDate = (ts) => ts == null ? '–' : new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const fmtDateTime = (ts) => ts == null ? '–' : new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fmtTime = (ts) => ts == null ? '–' : new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  function fmtDur(ms) {
    if (ms == null) return '–';
    const m = Math.round(ms / 60000);
    if (ms < 60000) return Math.round(ms / 1000) + 's';
    if (m < 60) return m + 'm';
    const hh = Math.floor(m / 60), mm = m % 60;
    return hh < 48 ? `${hh}h ${String(mm).padStart(2, '0')}m` : `${Math.round(hh / 24)}d`;
  }
  const SOURCE_LABEL = { 'claude-code': 'Claude Code', codex: 'Codex' };
  const TOKEN_CLASSES = [
    { key: 'input', label: 'Input (uncached)', color: 'var(--s1)' },
    { key: 'cacheWrite', label: 'Cache write', color: 'var(--s2)' },
    { key: 'cacheRead', label: 'Cache read', color: 'var(--s3)' },
    { key: 'output', label: 'Output', color: 'var(--s4)' },
  ];
  const KIND_STYLE = {
    read: { label: 'Read', color: 'var(--s1)' }, edit: { label: 'Edit', color: 'var(--s2)' }, shell: { label: 'Shell', color: 'var(--s3)' },
    search: { label: 'Search', color: 'var(--s4)' }, agent: { label: 'Subagent', color: 'var(--s5)' }, mcp: { label: 'MCP', color: 'var(--s6)' },
    web: { label: 'Web', color: 'var(--s7)' }, meta: { label: 'Meta', color: 'var(--muted)' }, other: { label: 'Other', color: 'var(--muted)' },
  };
  const BASIS_HELP = {
    measured: 'Measured: read directly from the log (token counts, error flags, exit codes, timestamps).',
    heuristic: 'Heuristic: an interpretation of logged events. Useful, but it can be wrong — check the evidence.',
    mixed: 'Mixed: the numbers are measured; the attribution or cause is inferred.',
  };
  const SEV_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };
  const sevRank = { high: 0, medium: 1, low: 2 };

  function sevIcon(sev) {
    if (sev === 'high') return s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: 'M8 1.5 15 14H1z', fill: 'currentColor' }), s('path', { d: 'M8 6v4M8 11.6v.4', stroke: 'var(--surface)', 'stroke-width': '1.6', 'stroke-linecap': 'round' }));
    if (sev === 'medium') return s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: 'M8 1 15 8 8 15 1 8z', fill: 'currentColor' }));
    return s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('circle', { cx: 8, cy: 8, r: 5.5, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8' }));
  }
  /** Render `code` spans from analyser-written text. Text nodes only. */
  function rich(text) {
    return String(text || '').split(/(`[^`]+`)/).map((part) => part.startsWith('`') && part.endsWith('`') && part.length > 2 ? h('code', { text: part.slice(1, -1) }) : part);
  }
  const sevTag = (sev, text) => h('span', { class: 'sev ' + sev }, sevIcon(sev), text || SEV_LABEL[sev]);
  const basisTag = (b) => h('span', { class: 'basis ' + b, title: BASIS_HELP[b] || '' }, b);
  const sevDots = (findings) => {
    if (!findings.length) return h('span', { class: 'cell-sub', text: 'none' });
    const sorted = [...findings].sort((a, b) => sevRank[a.severity] - sevRank[b.severity]).slice(0, 8);
    return h('span', { class: 'dots', title: findings.map((f) => `${SEV_LABEL[f.severity]}: ${f.title}`).join('\n') }, sorted.map((f) => h('span', { class: 'dot ' + f.severity })), findings.length > 8 ? h('span', { class: 'cell-sub', text: '+' + (findings.length - 8) }) : null);
  };
  function meter(pctv) {
    if (pctv == null) return h('span', { class: 'cell-sub', text: '–' });
    const cls = pctv >= 0.95 ? 'crit' : pctv >= 0.85 ? 'warn' : '';
    return h('span', { class: 'meter' }, h('span', { class: 'meter-track' }, h('span', { class: 'meter-fill ' + cls, style: { width: Math.min(100, pctv * 100).toFixed(1) + '%' } })), h('span', { class: 'meter-label num', text: fmtPct(pctv) }));
  }
  function barCell(v, max, label, color) {
    const w = max > 0 ? Math.max(2, (v / max) * 90) : 0;
    return h('span', { class: 'bar-cell' }, h('span', { class: 'num', text: label }), h('span', { class: 'bar-track' }, h('span', { class: 'bar', style: { width: w + 'px', background: color || 'var(--s1)' } })));
  }
  const sessionLabel = (x) => x.projectName + ' · ' + fmtDateTime(x.startedAt);
  const sessionIndex = (x) => R.sessions.indexOf(x);

  // ------------------------------------------------------------ tooltip
  function showTip(evt, build) {
    tip.replaceChildren(...[].concat(build()));
    tip.hidden = false;
    const pad = 14;
    const w = tip.offsetWidth, hgt = tip.offsetHeight;
    let x = evt.clientX + pad, y = evt.clientY + pad;
    if (x + w > window.innerWidth - 8) x = evt.clientX - w - pad;
    if (y + hgt > window.innerHeight - 8) y = evt.clientY - hgt - pad;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }
  const hideTip = () => { tip.hidden = true; };
  const tRow = (k, v, color) => h('div', { class: 't-row' }, h('span', { class: 'k' }, color ? h('i', { style: { background: color } }) : null, k), h('b', { text: v }));

  // ------------------------------------------------------------ charts
  let observers = [];
  function mountChart(drawFn, height) {
    const box = h('div', { class: 'chart' });
    let lastW = 0;
    const draw = () => {
      const w = Math.floor(box.clientWidth);
      if (!w || w === lastW) return;
      lastW = w;
      box.replaceChildren(drawFn(w, height));
    };
    const ro = new ResizeObserver(draw);
    ro.observe(box);
    observers.push(ro);
    requestAnimationFrame(draw);
    return box;
  }
  function niceTicks(max, count = 4) {
    if (!(max > 0)) return [0];
    const raw = max / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw) || raw;
    const out = [0];
    while (out[out.length - 1] < max - 1e-9) out.push(+(out[out.length - 1] + step).toPrecision(12));
    return out;
  }
  const roundTop = (x, y, w, hgt, r) => {
    r = Math.min(r, w / 2, hgt);
    return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
  };
  function legend(items) {
    return h('div', { class: 'legend' }, items.map((it) => h('span', null, h('i', { class: it.shape || '', style: it.color ? { background: it.color } : {} }), it.label)));
  }
  function tableView(headers, rows) {
    return h('details', { class: 'table-view' }, h('summary', { text: 'View as table' }),
      h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, headers.map((x, i) => h('th', { class: i ? 'n' : '', text: x })))),
        h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i ? 'n' : '', text: c }))))))));
  }

  function dailyChart(days) {
    return mountChart((W) => {
      const H = 280, m = { l: 48, r: 8, t: 10, b: 28 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const totals = days.map((d) => d.input + d.cacheWrite + d.cacheRead + d.output);
      const max = Math.max(1, ...totals);
      const ticks = niceTicks(max);
      const ymax = ticks[ticks.length - 1] || max;
      const y = (v) => m.t + ih - (v / ymax) * ih;
      const band = iw / Math.max(1, days.length);
      const bw = Math.max(3, Math.min(42, band * 0.64));
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Daily token volume, stacked by token class' });
      for (const t of ticks) {
        svg.append(s('line', { class: 'grid-line', x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }));
        svg.append(s('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end', text: fmtTok(t) }));
      }
      const every = Math.ceil(days.length / Math.max(1, Math.floor(iw / 64)));
      days.forEach((d, i) => {
        const cx = m.l + band * i + band / 2;
        let acc = 0;
        const segs = TOKEN_CLASSES.map((c) => ({ c, v: d[c.key] })).filter((x) => x.v > 0);
        segs.forEach((seg, j) => {
          const y0 = y(acc), y1 = y(acc + seg.v);
          const hgt = Math.max(0, y0 - y1 - (j < segs.length - 1 ? 0 : 0));
          const top = j === segs.length - 1;
          const gap = j > 0 ? 2 : 0;
          if (hgt - gap > 0.5) {
            svg.append(top ? s('path', { d: roundTop(cx - bw / 2, y1, bw, hgt - gap, 4), fill: seg.c.color }) : s('rect', { x: cx - bw / 2, y: y1, width: bw, height: hgt - gap, fill: seg.c.color }));
          }
          acc += seg.v;
        });
        if (i % every === 0) {
          const dt = new Date(d.day + 'T12:00:00');
          svg.append(s('text', { x: cx, y: H - 8, 'text-anchor': 'middle', text: dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }));
        }
        const hit = s('rect', { x: m.l + band * i, y: m.t, width: band, height: ih, fill: 'transparent' });
        hit.addEventListener('pointermove', (e) => showTip(e, () => [
          h('div', { class: 't-title', text: new Date(d.day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) }),
          ...TOKEN_CLASSES.slice().reverse().map((c) => tRow(c.label, fmtTok(d[c.key]), c.color)),
          tRow('Total', fmtTok(totals[i])), tRow('Est. cost', fmtUsd(d.cost)), tRow('Sessions', String(d.sessions)),
        ]));
        hit.addEventListener('pointerleave', hideTip);
        svg.append(hit);
      });
      svg.append(s('line', { class: 'baseline', x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }));
      return svg;
    });
  }

  function contextChart(sess) {
    const d = sess.detail;
    const reqs = d.requests.filter((r) => !r[7]);
    const dur = Math.max(1, sess.durationMs || 0, ...d.requests.map((r) => r[0]), ...d.tools.map((t) => t[0]));
    const win = sess.metrics.context.window;
    const peak = sess.metrics.context.peak;
    return mountChart((W) => {
      const H = 250, m = { l: 52, r: 14, t: 16, b: 26 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const showWin = win && peak / win >= 0.55;
      const ymaxRaw = Math.max(peak * 1.12, showWin ? win * 1.04 : 0, 1000);
      const ticks = niceTicks(ymaxRaw);
      const ymax = Math.max(ticks[ticks.length - 1], ymaxRaw);
      const x = (t) => m.l + (t / dur) * iw;
      const y = (v) => m.t + ih - (v / ymax) * ih;
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Context size per request over the session' });
      for (const t of ticks) {
        svg.append(s('line', { class: 'grid-line', x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }));
        svg.append(s('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end', text: fmtTok(t) }));
      }
      timeAxis(svg, dur, x, H - 8, iw);
      if (showWin) {
        svg.append(s('line', { class: 'window-line', x1: m.l, x2: W - m.r, y1: y(win), y2: y(win) }));
        svg.append(s('text', { x: m.l + 6, y: y(win) - 6, text: `Context window ${fmtTok(win)}` }));
      }
      for (const c of d.compactions) {
        svg.append(s('line', { class: 'marker-line', x1: x(c.t), x2: x(c.t), y1: m.t, y2: m.t + ih }));
        const right = x(c.t) > m.l + iw * 0.7;
        svg.append(s('text', { x: x(c.t) + (right ? -5 : 5), y: m.t + ih - 14, 'text-anchor': right ? 'end' : 'start', text: c.inferred ? 'inferred compaction' : `compaction · ${c.trigger}` }));
      }
      if (reqs.length) {
        const pts = reqs.map((r) => [x(r[0]), y(r[1])]);
        const line = 'M' + pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L');
        svg.append(s('path', { d: line + `L${pts[pts.length - 1][0].toFixed(1)},${y(0)}L${pts[0][0].toFixed(1)},${y(0)}Z`, fill: 'var(--s1)', opacity: '0.12' }));
        svg.append(s('path', { d: line, fill: 'none', stroke: 'var(--s1)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
      }
      for (const u of d.userTurns) svg.append(s('rect', { x: x(u) - 1, y: m.t + ih - 7, width: 2, height: 7, fill: 'var(--text-2)', opacity: '0.7' }));
      svg.append(s('line', { class: 'baseline', x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }));
      const cross = s('line', { class: 'crosshair', y1: m.t, y2: m.t + ih, visibility: 'hidden' });
      const dot = s('circle', { r: 4.5, fill: 'var(--s1)', stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' });
      svg.append(cross, dot);
      const hit = s('rect', { x: m.l, y: m.t, width: iw, height: ih, fill: 'transparent' });
      hit.addEventListener('pointermove', (e) => {
        if (!reqs.length) return;
        const rect = svg.getBoundingClientRect();
        const px = ((e.clientX - rect.left) / rect.width) * W;
        const t = ((px - m.l) / iw) * dur;
        let best = reqs[0];
        for (const r of reqs) if (Math.abs(r[0] - t) < Math.abs(best[0] - t)) best = r;
        cross.setAttribute('x1', x(best[0])); cross.setAttribute('x2', x(best[0])); cross.setAttribute('visibility', 'visible');
        dot.setAttribute('cx', x(best[0])); dot.setAttribute('cy', y(best[1])); dot.setAttribute('visibility', 'visible');
        showTip(e, () => [
          h('div', { class: 't-title', text: fmtTime(d.t0 + best[0]) + ' · +' + fmtDur(best[0]) }),
          tRow('Context', fmtInt(best[1]) + ' tokens', 'var(--s1)'),
          best[8] ? tRow('Window used', fmtPct(best[1] / best[8], 1)) : null,
          tRow('Cache read', fmtTok(best[3]), 'var(--s3)'), tRow('Cache write', fmtTok(best[4]), 'var(--s2)'),
          tRow('Input (uncached)', fmtTok(best[2]), 'var(--s1)'), tRow('Output', fmtTok(best[5]), 'var(--s4)'),
          h('div', { class: 't-sub', text: d.models[best[6]] || '' }),
        ]);
      });
      hit.addEventListener('pointerleave', () => { hideTip(); cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); });
      svg.append(hit);
      return svg;
    });
  }

  function timeAxis(svg, dur, x, yText, iw) {
    const steps = [60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3, 21600e3, 43200e3, 86400e3, 172800e3];
    const target = dur / Math.max(2, Math.floor(iw / 90));
    const step = steps.find((st) => st >= target) || steps[steps.length - 1];
    for (let t = 0; t <= dur + 1; t += step) svg.append(s('text', { x: x(t), y: yText, 'text-anchor': t === 0 ? 'start' : 'middle', text: t === 0 ? 'start' : '+' + fmtDur(t) }));
  }

  function timelineChart(sess) {
    const d = sess.detail;
    const dur = Math.max(1, sess.durationMs || 0, ...d.requests.map((r) => r[0]), ...d.tools.map((t) => t[0]));
    const present = d.kinds.filter((k, i) => d.tools.some((t) => t[1] === i));
    return mountChart((W) => {
      const lane = 28, m = { l: 72, r: 14, t: 6, b: 26 };
      const H = m.t + m.b + lane * Math.max(1, present.length);
      const iw = W - m.l - m.r;
      const x = (t) => m.l + (t / dur) * iw;
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Tool calls over time by kind' });
      const laneY = new Map(present.map((k, i) => [k, m.t + lane * i + lane / 2]));
      present.forEach((k, i) => {
        svg.append(s('line', { class: 'grid-line', x1: m.l, x2: W - m.r, y1: m.t + lane * (i + 1), y2: m.t + lane * (i + 1) }));
        svg.append(s('text', { class: 'lane-label', x: 0, y: laneY.get(k) + 4, text: KIND_STYLE[k].label }));
      });
      timeAxis(svg, dur, x, H - 8, iw);
      const pts = [];
      for (const t of d.tools) {
        const kind = d.kinds[t[1]];
        const cx = x(t[0]), cy = laneY.get(kind);
        const r = t[4] >= 10000 ? 6.5 : t[4] >= 2000 ? 5 : 4;
        const color = KIND_STYLE[kind].color;
        const g = s('g', { opacity: t[6] ? '0.55' : '1' });
        if (t[3] === 2) g.append(s('circle', { cx, cy, r, fill: 'var(--surface)', stroke: color, 'stroke-width': 1.8 }));
        else g.append(s('circle', { cx, cy, r, fill: color, stroke: 'var(--surface)', 'stroke-width': 2 }));
        if (t[3] === 1) g.append(s('path', { d: `M${cx - 4},${cy - 4}L${cx + 4},${cy + 4}M${cx + 4},${cy - 4}L${cx - 4},${cy + 4}`, stroke: 'var(--critical)', 'stroke-width': 2.2, 'stroke-linecap': 'round' }));
        svg.append(g);
        pts.push([cx, cy, t]);
      }
      const hit = s('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent' });
      hit.addEventListener('pointermove', (e) => {
        const rect = svg.getBoundingClientRect();
        const px = ((e.clientX - rect.left) / rect.width) * W, py = ((e.clientY - rect.top) / rect.height) * H;
        let best = null, bd = 144;
        for (const p of pts) { const dd = (p[0] - px) ** 2 + (p[1] - py) ** 2; if (dd < bd) { bd = dd; best = p; } }
        if (!best) return hideTip();
        const t = best[2];
        showTip(e, () => [
          h('div', { class: 't-title', text: d.toolNames[t[2]] }),
          tRow('When', fmtTime(d.t0 + t[0]) + ' · +' + fmtDur(t[0])),
          tRow('Status', t[3] === 1 ? 'Failed' + (t[7] && t[7] !== 'error' ? ' · ' + t[7] : '') : t[3] === 2 ? 'Rejected by user' : 'OK'),
          tRow('Result size', t[4] ? '~' + fmtTok(t[4]) + ' tokens' : '–'),
          t[6] ? tRow('Context', 'Subagent') : null,
          t[5] ? h('div', { class: 't-sub', text: t[5] }) : null,
        ]);
      });
      hit.addEventListener('pointerleave', hideTip);
      svg.append(hit);
      return svg;
    });
  }

  // ------------------------------------------------------------ shared blocks
  function kpi(label, value, foot, extra, unit) {
    return h('div', { class: 'kpi' }, h('div', { class: 'kpi-label', text: label }), h('div', { class: 'kpi-value' }, value, unit ? h('small', { text: unit }) : null), extra || null, foot ? h('div', { class: 'kpi-foot', text: foot }) : null);
  }
  function mixBar(tokens) {
    const total = TOKEN_CLASSES.reduce((a, c) => a + (tokens[c.key] || 0), 0) || 1;
    const bar = h('div', { class: 'mix', role: 'img', 'aria-label': TOKEN_CLASSES.map((c) => `${c.label} ${fmtPct(tokens[c.key] / total)}`).join(', ') },
      TOKEN_CLASSES.map((c) => h('span', { style: { width: ((tokens[c.key] || 0) / total) * 100 + '%', background: c.color } })));
    bar.addEventListener('pointermove', (e) => showTip(e, () => [h('div', { class: 't-title', text: 'Token mix' }), ...TOKEN_CLASSES.map((c) => tRow(c.label, `${fmtTok(tokens[c.key])} · ${fmtPct(tokens[c.key] / total)}`, c.color))]));
    bar.addEventListener('pointerleave', hideTip);
    return bar;
  }
  function pulse() {
    return s('svg', { class: 'pulse', viewBox: '0 0 400 44', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      s('path', { d: 'M0 26H120l8-12 10 24 9-30 8 30 6-12H250l7-6 7 6H400' }));
  }

  function findingCard(f) {
    const ev = f.evidence || [];
    const evTable = ev.length ? h('div', { class: 'table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', { text: 'When' }), h('th', { text: 'Tool' }), h('th', { text: 'Target / item' }), h('th', { class: 'n', text: 'Value' }), h('th', { text: 'Note' }))),
      h('tbody', null, ev.map((e) => h('tr', null,
        h('td', { class: 'num cell-sub', text: e.ts ? fmtTime(e.ts) : '–' }),
        h('td', null, e.tool ? h('span', { class: 'chip mono', text: e.tool }) : h('span', { class: 'cell-sub', text: '–' })),
        h('td', null, h('span', { class: 'mono trunc', title: e.target || e.label || '', text: e.target || e.label || '–' })),
        h('td', { class: 'n num' }, e.value != null ? `${e.unit === '%' ? e.value + '%' : e.unit && /token/.test(e.unit) ? fmtTok(e.value) : fmtInt(e.value)}${e.unit && e.unit !== '%' ? ' ' + e.unit : ''}` : '–', e.tokens != null && !/token/.test(e.unit || '') ? h('div', { class: 'cell-sub', text: '~' + fmtTok(e.tokens) + ' est. tokens' }) : null),
        h('td', { class: 'cell-sub' }, e.note || '', e.contributors && e.contributors.length ? h('div', null, e.contributors.map((c) => h('div', { class: 'mono', text: `${c.tool} ${c.target ? '· ' + c.target : ''} · ~${fmtTok(c.tokens)}` }))) : null),
      ))))) : null;
    return h('article', { class: 'finding ' + f.severity },
      h('div', { class: 'finding-head' }, h('div', { class: 'finding-bar' }),
        h('div', { style: { flex: '1', 'min-width': '0' } },
          h('div', { class: 'finding-title' }, sevTag(f.severity), h('h3', { text: f.title }), basisTag(f.basis)),
          h('p', { class: 'finding-summary' }, rich(f.summary)))),
      h('div', { class: 'finding-body' },
        h('div', null, h('h4', { text: 'Why it matters' }), h('p', { text: f.detail })),
        h('div', null, h('h4', { text: 'What to try' }), h('ul', null, f.recommendation.map((r) => h('li', null, rich(r)))))),
      evTable ? h('details', null, h('summary', { text: `Evidence (${ev.length})` }), h('div', { class: 'evidence' }, evTable)) : null);
  }

  function sourceChip(src) { return h('span', { class: 'chip' }, h('span', { class: 'sw', style: { background: src === 'codex' ? 'var(--s7)' : 'var(--s2)' } }), SOURCE_LABEL[src] || src); }
  function scopeLine() {
    const parts = Object.entries(R.scope.bySource).map(([k, v]) => `${v} ${SOURCE_LABEL[k] || k}`);
    const range = R.scope.firstTs ? `${fmtDate(R.scope.firstTs)} – ${fmtDate(R.scope.lastTs)}` : '';
    return `${R.totals.sessions} session${R.totals.sessions === 1 ? '' : 's'} (${parts.join(', ')})${range ? ', ' + range : ''}.`;
  }

  // ------------------------------------------------------------ pages
  function pageOverview() {
    const T = R.totals;
    const affected = R.sessions.filter((x) => x.findings.some((f) => f.severity !== 'low'));
    const low = R.sessions.reduce((a, x) => a + x.findings.filter((f) => f.severity === 'low').length, 0);
    const worstPeak = [...R.sessions].filter((x) => x.metrics.context.peakPct != null).sort((a, b) => b.metrics.context.peakPct - a.metrics.context.peakPct)[0];
    const autoC = R.sessions.reduce((a, x) => a + x.metrics.compactions.auto, 0);

    const hero = h('section', { class: 'card hero' },
      h('p', { class: 'eyebrow', text: 'Diagnosis' }),
      pulse(),
      h('h2', { class: 'hero-title' }, affected.length
        ? [h('em', { text: `${affected.length} of ${T.sessions} sessions` }), ' show patterns worth fixing']
        : T.findings ? 'Only minor findings' : 'No issues found against current thresholds'),
      h('div', { class: 'sev-counts' },
        h('span', { class: 'pill' }, sevTag('high', `${T.high} high`)), h('span', { class: 'pill' }, sevTag('medium', `${T.medium} medium`)), h('span', { class: 'pill' }, sevTag('low', `${low} low`))),
      R.rules.length ? h('ul', { class: 'top-findings' }, R.rules.slice(0, 5).map((r) => h('li', null, h('a', { href: '#/findings/' + r.rule },
        h('span', { class: 'sev ' + (r.high ? 'high' : r.medium ? 'medium' : 'low'), title: SEV_LABEL[r.high ? 'high' : r.medium ? 'medium' : 'low'] }, sevIcon(r.high ? 'high' : r.medium ? 'medium' : 'low')),
        h('span', { text: r.title }),
        h('span', { class: 'meta', text: `${r.sessions} session${r.sessions === 1 ? '' : 's'}${r.tokensInvolved ? ' · ~' + fmtTok(r.tokensInvolved) + ' tok' : ''}` }))))) : null);

    const kpis = h('section', { class: 'kpis' },
      kpi('Tokens processed', fmtTok(T.tokens.total), `${fmtInt(T.requests)} model requests`, mixBar(T.tokens)),
      kpi('Cache reuse', fmtPct(T.cacheHitRate), 'of prompt tokens read from cache'),
      kpi('API list-price estimate', fmtUsd(T.cost), T.unpricedTokens ? `+${fmtTok(T.unpricedTokens)} tokens on unpriced models` : 'Estimate · not your bill or quota'),
      kpi('Highest context peak', worstPeak ? fmtPct(worstPeak.metrics.context.peakPct) : '–', worstPeak ? `${worstPeak.projectName} · ${fmtTok(worstPeak.metrics.context.peak)} of ${fmtTok(worstPeak.metrics.context.window)}` : 'No token data'),
      kpi('Compactions', fmtInt(T.compactions), `${autoC} automatic`),
      kpi('Tool failure rate', fmtPct(T.toolCalls ? T.failures / T.toolCalls : null, 1), `${fmtInt(T.failures)} of ${fmtInt(T.toolCalls)} calls · rejections excluded`));

    const days = R.daily;
    const daily = h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', { text: 'Daily token volume' }), h('span', { class: 'hint', text: 'Stacked by token class · local dates' })),
      legend(TOKEN_CLASSES.slice().reverse()),
      days.length ? dailyChart(days) : h('div', { class: 'empty', text: 'No token usage recorded.' }),
      days.length ? tableView(['Day', 'Input', 'Cache write', 'Cache read', 'Output', 'Est. cost'], days.map((d) => [d.day, fmtInt(d.input), fmtInt(d.cacheWrite), fmtInt(d.cacheRead), fmtInt(d.output), fmtUsd(d.cost)])) : null);

    const score = (x) => x.findings.reduce((a, f) => a + (f.severity === 'high' ? 9 : f.severity === 'medium' ? 3 : 1), 0);
    const worst = [...R.sessions].filter((x) => x.findings.length).sort((a, b) => score(b) - score(a)).slice(0, 6);
    const maxTok = Math.max(1, ...R.byModel.map((m) => m.tokens));
    const bottom = h('div', { class: 'grid cols-2 section-gap' },
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Sessions needing attention' }), h('a', { class: 'hint', href: '#/sessions', text: 'All sessions →' })),
        worst.length ? h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, worst.map((x) => {
          const tr = h('tr', { class: 'link' }, h('td', null, h('div', { class: 'cell-main', text: x.projectName }), h('div', { class: 'cell-sub', text: `${SOURCE_LABEL[x.source]} · ${fmtDateTime(x.startedAt)}` })),
            h('td', { class: 'n' }, sevDots(x.findings)), h('td', { class: 'n num', text: fmtTok(x.metrics.tokens.total) }));
          tr.addEventListener('click', () => { location.hash = '#/session/' + sessionIndex(x); });
          return tr;
        })))) : h('div', { class: 'empty', text: 'Nothing flagged.' })),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Models' }), h('a', { class: 'hint', href: '#/compare', text: 'Compare →' })),
        h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { text: 'Model' }), h('th', { class: 'n', text: 'Tokens' }), h('th', { class: 'n', text: 'Cache' }), h('th', { class: 'n', text: 'Est. cost' }))),
          h('tbody', null, R.byModel.slice(0, 7).map((m) => h('tr', null, h('td', null, h('span', { class: 'mono', text: m.key })), h('td', { class: 'n' }, barCell(m.tokens, maxTok, fmtTok(m.tokens))), h('td', { class: 'n num', text: fmtPct(m.cacheHitRate) }), h('td', { class: 'n num', text: m.priced ? fmtUsd(m.cost) : 'unpriced' }))))))));

    return [
      h('div', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow', text: R.demo ? 'Demo report · synthetic data' : 'Report' }), h('h1', { text: 'Session health' }), h('p', { class: 'sub', text: scopeLine() + ' Analysed locally from on-disk logs.' }))),
      R.demo ? h('div', { class: 'notice', style: { 'margin-bottom': '16px' } }, 'These sessions are synthetic examples bundled with the tool. Run ', h('span', { class: 'mono', text: 'npx ai-session-doctor' }), ' to analyse your own logs.') : null,
      kpis,
      h('div', { class: 'grid cols-hero section-gap' }, hero, daily),
      bottom,
    ];
  }

  const sessState = { q: '', source: 'all', only: false, sort: 'startedAt', dir: -1 };
  function pageSessions() {
    const body = h('tbody');
    const count = h('span', { class: 'hint' });
    const cols = [
      { key: 'startedAt', label: 'Started', get: (x) => x.startedAt ?? 0 },
      { key: 'project', label: 'Project', get: (x) => x.projectName.toLowerCase() },
      { key: 'activeMs', label: 'Active', n: true, get: (x) => x.activeMs ?? 0, cls: 'hide-sm' },
      { key: 'requests', label: 'Requests', n: true, get: (x) => x.metrics.requests, cls: 'hide-sm' },
      { key: 'tokens', label: 'Tokens', n: true, get: (x) => x.metrics.tokens.total },
      { key: 'cache', label: 'Cache', n: true, get: (x) => x.metrics.cacheHitRate ?? -1, cls: 'hide-sm' },
      { key: 'peak', label: 'Peak context', n: true, get: (x) => x.metrics.context.peakPct ?? -1 },
      { key: 'cost', label: 'Est. cost', n: true, get: (x) => x.metrics.cost, cls: 'hide-sm' },
      { key: 'findings', label: 'Findings', n: true, get: (x) => x.findings.reduce((a, f) => a + (f.severity === 'high' ? 100 : f.severity === 'medium' ? 10 : 1), 0) },
    ];
    const maxTok = Math.max(1, ...R.sessions.map((x) => x.metrics.tokens.total));
    const head = h('tr');
    const draw = () => {
      const q = sessState.q.toLowerCase();
      const col = cols.find((c) => c.key === sessState.sort) || cols[0];
      const rows = R.sessions.filter((x) => (sessState.source === 'all' || x.source === sessState.source) && (!sessState.only || x.findings.length) &&
        (!q || [x.projectName, x.project, x.branch || '', ...x.models.map((m) => m.model)].join(' ').toLowerCase().includes(q)))
        .sort((a, b) => { const va = col.get(a), vb = col.get(b); return (va < vb ? -1 : va > vb ? 1 : 0) * sessState.dir; });
      count.textContent = `${rows.length} of ${R.sessions.length}`;
      head.replaceChildren(...cols.map((c) => h('th', { class: (c.n ? 'n ' : '') + (c.cls || '') }, h('button', { type: 'button', 'aria-sort': sessState.sort === c.key ? (sessState.dir > 0 ? 'ascending' : 'descending') : null, text: c.label, onclick: () => { if (sessState.sort === c.key) sessState.dir *= -1; else { sessState.sort = c.key; sessState.dir = c.n || c.key === 'startedAt' ? -1 : 1; } draw(); } }))));
      body.replaceChildren(...rows.map((x) => {
        const tr = h('tr', { class: 'link', tabindex: '0' },
          h('td', null, h('div', { class: 'num', text: fmtDateTime(x.startedAt) }), h('div', { class: 'cell-sub' }, sourceChip(x.source))),
          h('td', null, h('div', { class: 'cell-main', text: x.projectName }), h('div', { class: 'cell-sub mono trunc', text: x.models.map((m) => m.model).join(', ') || 'no token data' })),
          h('td', { class: 'n num hide-sm', text: fmtDur(x.activeMs) }),
          h('td', { class: 'n num hide-sm', text: fmtInt(x.metrics.requests) }),
          h('td', { class: 'n' }, barCell(x.metrics.tokens.total, maxTok, fmtTok(x.metrics.tokens.total))),
          h('td', { class: 'n num hide-sm', text: fmtPct(x.metrics.cacheHitRate) }),
          h('td', { class: 'n' }, meter(x.metrics.context.peakPct)),
          h('td', { class: 'n num hide-sm', text: x.metrics.requests ? (x.metrics.priced ? fmtUsd(x.metrics.cost) : fmtUsd(x.metrics.cost) + '*') : '–' }),
          h('td', { class: 'n' }, sevDots(x.findings)));
        const go = () => { location.hash = '#/session/' + sessionIndex(x); };
        tr.addEventListener('click', go);
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        return tr;
      }));
      if (!rows.length) body.replaceChildren(h('tr', null, h('td', { colspan: cols.length, class: 'empty', text: 'No sessions match the filters.' })));
    };
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Filter by project, branch or model', value: sessState.q, 'aria-label': 'Filter sessions' });
    search.addEventListener('input', () => { sessState.q = search.value; draw(); });
    const srcSel = h('select', { class: 'select', 'aria-label': 'Tool' }, h('option', { value: 'all', text: 'All tools' }), h('option', { value: 'claude-code', text: 'Claude Code' }), h('option', { value: 'codex', text: 'Codex' }));
    srcSel.value = sessState.source;
    srcSel.addEventListener('change', () => { sessState.source = srcSel.value; draw(); });
    const only = h('input', { type: 'checkbox' });
    only.checked = sessState.only;
    only.addEventListener('change', () => { sessState.only = only.checked; draw(); });
    draw();
    return [
      h('div', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow', text: 'Sessions' }), h('h1', { text: 'All sessions' }), h('p', { class: 'sub', text: scopeLine() }))),
      h('section', { class: 'card' },
        h('div', { class: 'filters' }, search, srcSel, h('label', { class: 'check' }, only, 'Only with findings'), h('span', { style: { 'margin-left': 'auto' } }, count)),
        h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, head), body)),
        R.sessions.some((x) => x.metrics.unpricedTokens) ? h('p', { class: 'note', text: '* Partly unpriced: the session used a model that is not in the price table. Add it with --pricing.' }) : null),
    ];
  }

  function pageSession(idx) {
    const x = R.sessions[Number(idx)];
    if (!x) return [h('div', { class: 'empty', text: 'Session not found.' })];
    const M = x.metrics;
    const vit = h('section', { class: 'vitals' },
      kpi('Tokens', fmtTok(M.tokens.total), `${fmtInt(M.requests)} requests${M.mainRequests !== M.requests ? ` · ${fmtInt(M.requests - M.mainRequests)} subagent` : ''}`, mixBar(M.tokens)),
      kpi('Peak context', M.context.peak ? fmtTok(M.context.peak) : '–', M.context.window ? `${fmtPct(M.context.peakPct)} of ${fmtTok(M.context.window)} (${M.context.windowSource})` : 'window unknown'),
      kpi('Cache reuse', fmtPct(M.cacheHitRate), 'prompt tokens from cache'),
      kpi('Compactions', fmtInt(M.compactions.total), [M.compactions.auto ? `${M.compactions.auto} auto` : '', M.compactions.manual ? `${M.compactions.manual} manual` : '', M.compactions.inferred ? `${M.compactions.inferred} inferred` : ''].filter(Boolean).join(' · ') || 'none'),
      kpi('Tool calls', fmtInt(M.tools.calls), `${fmtInt(M.tools.failures)} failed · ${fmtInt(M.tools.rejected)} rejected`),
      kpi('Est. cost', M.requests ? fmtUsd(M.cost) : '–', M.unpricedTokens ? `+${fmtTok(M.unpricedTokens)} unpriced tokens` : 'API list price'));
    const d = x.detail;
    const charts = d ? [
      h('section', { class: 'card section-gap' },
        h('div', { class: 'card-head' }, h('h2', { text: 'Context growth' }), h('span', { class: 'hint', text: 'Prompt size of each main-thread request (input + cache read + cache write)' })),
        legend([{ label: 'Context tokens', color: 'var(--s1)', shape: 'line' }, ...(M.context.window && M.context.peakPct >= 0.55 ? [{ label: 'Context window', shape: 'dash' }] : []), { label: 'Your prompts (ticks)', color: 'var(--text-2)' }]),
        d.requests.length ? contextChart(x) : h('div', { class: 'empty', text: 'This log records no token usage, so context size is unavailable.' }),
        M.context.window && M.context.peakPct < 0.55 ? h('p', { class: 'note', text: `The context window (${fmtTok(M.context.window)}, ${M.context.windowSource}) is far above the peak and is not drawn to scale.` }) : null,
        d.requests.length ? tableView(['Time', 'Context', 'Input', 'Cache read', 'Cache write', 'Output'], d.requests.filter((r) => !r[7]).map((r) => [fmtTime(d.t0 + r[0]), fmtInt(r[1]), fmtInt(r[2]), fmtInt(r[3]), fmtInt(r[4]), fmtInt(r[5])])) : null),
      h('section', { class: 'card section-gap' },
        h('div', { class: 'card-head' }, h('h2', { text: 'Tool timeline' }), h('span', { class: 'hint', text: 'Same time axis as above · dot size = result size' })),
        legend([...d.kinds.filter((k, i) => d.tools.some((t) => t[1] === i)).map((k) => ({ label: KIND_STYLE[k].label, color: KIND_STYLE[k].color })), { label: 'Failed', shape: 'x' }, { label: 'Rejected', shape: 'ring' }]),
        d.tools.length ? timelineChart(x) : h('div', { class: 'empty', text: 'No tool calls.' }),
        d.truncated ? h('p', { class: 'note', text: 'Long session: the timeline shows a sample of requests and the first 4,000 tool calls.' }) : null),
    ] : [h('div', { class: 'notice section-gap', text: 'Timelines are included for the most recent sessions only (see --max-detail). Metrics and findings below are complete.' })];

    const maxCalls = Math.max(1, ...M.tools.byName.map((t) => t.calls));
    const toolsCard = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Tools used' }), h('span', { class: 'hint', text: 'Result size is estimated (characters ÷ 4)' })),
      M.tools.byName.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { text: 'Tool' }), h('th', { class: 'n', text: 'Calls' }), h('th', { class: 'n', text: 'Failed' }), h('th', { class: 'n', text: 'Result tokens' }))),
        h('tbody', null, M.tools.byName.map((t) => h('tr', null, h('td', null, h('span', { class: 'chip mono' }, h('span', { class: 'sw', style: { background: (KIND_STYLE[t.kind] || KIND_STYLE.other).color } }), t.name)),
          h('td', { class: 'n' }, barCell(t.calls, maxCalls, fmtInt(t.calls), (KIND_STYLE[t.kind] || KIND_STYLE.other).color)), h('td', { class: 'n num', text: t.errors ? fmtInt(t.errors) : '–' }), h('td', { class: 'n num', text: '~' + fmtTok(t.resultTokens) }))))))
        : h('div', { class: 'empty', text: 'No tool calls.' }));
    const infoCard = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Session facts' })),
      h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null,
        [['Tool', SOURCE_LABEL[x.source] + (x.cliVersion ? ' ' + x.cliVersion : '')], ['Project', x.project], ['Branch', x.branch || '–'], ['Session id', x.id],
          ['Started', fmtDateTime(x.startedAt)], ['Duration', `${fmtDur(x.durationMs)} wall · ${fmtDur(x.activeMs)} active`],
          ['Prompts', `${fmtInt(M.userTurns)}${M.commands ? ` + ${M.commands} slash commands` : ''}`], ['Interruptions', fmtInt(M.interruptions)], ['API errors', fmtInt(M.apiErrors)],
          ['Subagent share', fmtPct(M.subagentShare)], ['Models', x.models.map((m) => m.model).join(', ') || '–'],
          ...(x.files.length ? [['Log file', x.files.join('\n')]] : [])].map(([k, v]) => h('tr', null, h('td', { class: 'cell-sub', text: k }), h('td', null, h('span', { class: k === 'Session id' || k === 'Log file' || k === 'Project' ? 'mono' : '', style: { 'white-space': 'pre-wrap', 'word-break': 'break-all' }, text: v }))))))),
      x.warnings.length ? h('div', { class: 'notice', style: { 'margin-top': '12px' } }, x.warnings.join(' · ')) : null);

    return [
      h('a', { class: 'back', href: '#/sessions', text: '← All sessions' }),
      h('div', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow', text: 'Session' }),
        h('div', { class: 'session-title' }, h('h1', { text: x.projectName }), sourceChip(x.source), x.branch ? h('span', { class: 'chip mono', text: x.branch }) : null),
        h('div', { class: 'kv' }, h('span', null, 'Started ', h('b', { text: fmtDateTime(x.startedAt) })), h('span', null, 'Active ', h('b', { text: fmtDur(x.activeMs) })), h('span', null, 'Prompts ', h('b', { text: fmtInt(M.userTurns) })), h('span', null, 'Findings ', h('b', { text: String(x.findings.length) }))))),
      vit,
      ...charts,
      h('div', { class: 'section-gap' }, h('div', { class: 'card-head' }, h('h2', { text: `Findings (${x.findings.length})` }), h('span', { class: 'hint', text: 'Ordered by severity' })),
        x.findings.length ? h('div', { class: 'stack' }, x.findings.map((f) => findingCard(f))) : h('div', { class: 'card empty', text: 'No findings for this session.' })),
      h('div', { class: 'grid cols-2 section-gap' }, toolsCard, infoCard),
    ];
  }

  const findState = { sev: 'all' };
  function pageFindings(focus) {
    const wrap = h('div', { class: 'stack' });
    const draw = () => {
      const groups = R.rules.map((r) => {
        const items = [];
        R.sessions.forEach((x) => x.findings.forEach((f) => { if (f.rule === r.rule && (findState.sev === 'all' || f.severity === findState.sev)) items.push({ x, f }); }));
        items.sort((a, b) => sevRank[a.f.severity] - sevRank[b.f.severity] || (b.f.tokensInvolved || 0) - (a.f.tokensInvolved || 0));
        return { r, items };
      }).filter((g) => g.items.length);
      wrap.replaceChildren(...(groups.length ? groups.map(({ r, items }) => {
        const worst = items[0].f.severity;
        return h('section', { class: 'card', id: 'rule-' + r.rule },
          h('div', { class: 'card-head' }, h('div', { class: 'finding-title' }, sevTag(worst), h('h2', { text: r.title }), basisTag(r.basis)),
            h('span', { class: 'hint', text: `${items.length} session${items.length === 1 ? '' : 's'}${r.tokensInvolved ? ' · ~' + fmtTok(r.tokensInvolved) + ' tokens involved' : ''}` })),
          h('p', { class: 'sub', style: { 'margin-top': '-6px', 'margin-bottom': '10px' }, text: items[0].f.detail }),
          h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, items.map(({ x, f }) => {
            const tr = h('tr', { class: 'link' }, h('td', { style: { width: '92px' } }, sevTag(f.severity)), h('td', { style: { width: '230px' } }, h('div', { class: 'cell-main', text: x.projectName }), h('div', { class: 'cell-sub', text: `${SOURCE_LABEL[x.source]} · ${fmtDateTime(x.startedAt)}` })), h('td', { text: f.summary }));
            tr.addEventListener('click', () => { location.hash = '#/session/' + sessionIndex(x); });
            return tr;
          })))),
          h('div', { style: { 'margin-top': '12px' } }, h('h4', { class: 'eyebrow', text: 'What to try' }), h('ul', { style: { margin: '0', 'padding-left': '18px' } }, items[0].f.recommendation.map((t) => h('li', null, rich(t))))));
      }) : [h('div', { class: 'card empty', text: 'No findings at this severity.' })]));
    };
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Severity filter' }, ['all', 'high', 'medium', 'low'].map((k) => {
      const b = h('button', { type: 'button', 'aria-pressed': String(findState.sev === k), text: k === 'all' ? 'All' : SEV_LABEL[k] });
      b.addEventListener('click', () => { findState.sev = k; seg.querySelectorAll('button').forEach((bb) => bb.setAttribute('aria-pressed', String(bb === b))); draw(); });
      return b;
    }));
    draw();
    if (focus) requestAnimationFrame(() => { const el = document.getElementById('rule-' + focus); if (el) el.scrollIntoView({ block: 'start' }); });
    return [
      h('div', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow', text: 'Findings' }), h('h1', { text: 'Patterns across sessions' }), h('p', { class: 'sub', text: 'Each finding states whether it is measured, heuristic, or mixed. Hover the tag for the definition.' })), seg),
      wrap,
    ];
  }

  const cmpState = { by: 'model' };
  function pageCompare() {
    const wrap = h('div');
    const draw = () => {
      let rows, headers;
      if (cmpState.by === 'model') {
        const max = Math.max(1, ...R.byModel.map((m) => m.tokens));
        headers = ['Model', 'Sessions', 'Requests', 'Tokens', 'Cache reuse', 'Output', 'Est. cost'];
        rows = R.byModel.map((m) => [h('span', { class: 'mono', text: m.key }), fmtInt(m.sessions), fmtInt(m.requests), barCell(m.tokens, max, fmtTok(m.tokens)), fmtPct(m.cacheHitRate), fmtTok(m.output), m.priced ? fmtUsd(m.cost) : 'unpriced']);
      } else {
        const list = cmpState.by === 'project' ? R.byProject : R.bySource;
        const max = Math.max(1, ...list.map((m) => m.tokens));
        headers = [cmpState.by === 'project' ? 'Project' : 'Tool', 'Sessions', 'Tokens', 'Cache reuse', 'Avg peak context', 'Tool failure rate', 'Findings / session', 'Est. cost'];
        rows = list.map((p) => [cmpState.by === 'project' ? h('div', null, h('div', { class: 'cell-main', text: p.name }), h('div', { class: 'cell-sub mono trunc', text: p.key })) : sourceChip(p.key),
          fmtInt(p.sessions), barCell(p.tokens, max, fmtTok(p.tokens)), fmtPct(p.cacheHitRate), meter(p.avgPeakPct), fmtPct(p.failureRate, 1), p.findingsPerSession.toFixed(1), fmtUsd(p.cost)]);
      }
      wrap.replaceChildren(h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, headers.map((x, i) => h('th', { class: i ? 'n' : '', text: x })))),
        h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i ? 'n num' : '' }, c))))))));
    };
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Group by' }, [['model', 'By model'], ['project', 'By project'], ['source', 'By tool']].map(([k, l]) => {
      const b = h('button', { type: 'button', 'aria-pressed': String(cmpState.by === k), text: l });
      b.addEventListener('click', () => { cmpState.by = k; seg.querySelectorAll('button').forEach((bb) => bb.setAttribute('aria-pressed', String(bb === b))); draw(); });
      return b;
    }));
    draw();
    return [
      h('div', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow', text: 'Compare' }), h('h1', { text: 'Models, projects and tools' }), h('p', { class: 'sub', text: 'Raw token totals are not comparable to subscription quota, and Claude and OpenAI count tokens with different tokenizers.' })), seg),
      h('section', { class: 'card' }, wrap),
    ];
  }

  function pageMethod() {
    const th = R.methodology.thresholds;
    const thr = [
      ['Context pressure', `peak ≥ ${fmtPct(th.contextPressurePct)} of window (high at ${fmtPct(th.contextCriticalPct)})`],
      ['Sudden context growth', `one step adds ≥ ${fmtTok(th.contextJumpTokens)} tokens`],
      ['Large tool output', `≥ ${fmtTok(th.largeOutputTokens)} est. tokens in one result`],
      ['Redundant reads', `≥ ${th.redundantReadsMin} re-reads, or a file read 3+ times, with no edit or compaction in between`],
      ['Duplicate calls', `≥ ${th.duplicateCallsMin} repeats of an identical successful call with no file changes in between`],
      ['Retry loops', `≥ ${th.blindRetryMin} identical retries after failure, or ${th.stuckFailuresMin}+ failures of the same operation`],
      ['High failure rate', `≥ ${fmtPct(th.failureRateMin)} of ≥ ${th.failureRateMinCalls} calls failed`],
      ['Cache rebuild', `gap > ${th.cacheTtlMs / 60000} min (60 min if 1-hour cache writes are seen) and most of the context re-cached`],
      ['Low cache reuse', `< ${fmtPct(th.lowCacheReuse)} cache reads over ≥ ${th.lowCacheReuseMinRequests} requests`],
      ['Inferred compaction', `context drops by > ${fmtPct(th.inferredCompactionDrop)} from ≥ ${fmtTok(th.inferredCompactionMinContext)} with no recorded compaction`],
    ];
    const src = R.sources;
    const list = (v) => Array.isArray(v) ? v : [];
    const download = h('button', { class: 'btn primary', type: 'button', text: 'Download report JSON' });
    download.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(R, null, 2)], { type: 'application/json' });
      const a = h('a', { href: URL.createObjectURL(blob), download: `session-doctor-${R.privacy}.json` });
      document.body.append(a); a.click(); a.remove();
    });
    const print = h('button', { class: 'btn', type: 'button', text: 'Print / save as PDF' });
    print.addEventListener('click', () => window.print());
    return [
      h('div', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow', text: 'Method' }), h('h1', { text: 'How this report is made' }), h('p', { class: 'sub', text: 'Deterministic analysis of local log files. No AI model is called and nothing leaves your machine.' })), h('div', { class: 'filters', style: { margin: 0 } }, download, print)),
      h('div', { class: 'grid cols-2' },
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Reading a finding' })),
          h('div', { class: 'stack', style: { gap: '10px' } }, ['measured', 'heuristic', 'mixed'].map((b) => h('div', { style: { display: 'flex', gap: '10px', 'align-items': 'baseline' } }, basisTag(b), h('span', { text: BASIS_HELP[b].split(': ')[1] })))),
          h('p', { class: 'note', text: 'Severity reflects likely impact on context and cost, not certainty. Recommendations are suggestions; no savings are promised.' })),
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'What is estimated' })),
          h('ul', { style: { margin: 0, 'padding-left': '18px' } },
            h('li', { text: R.methodology.tokenEstimate }),
            h('li', { text: `Costs are API list-price estimates (${R.pricing.asOf} price table). They are not your bill and say nothing about subscription quota (Claude Pro/Max, ChatGPT plans).` }),
            h('li', { text: 'Claude Code: context = input + cache read + cache write of each request. Codex: input tokens of the latest request (cached input included).' }),
            h('li', { text: 'Claude context windows come from the model table unless a larger context is observed; Codex reports its window in the log.' }),
            h('li', { text: 'Cache lifetimes are assumed (5 min default, 60 min when 1-hour cache writes appear). Codex does not log cache writes.' })))),
      h('section', { class: 'card section-gap' }, h('div', { class: 'card-head' }, h('h2', { text: 'Thresholds' }), h('span', { class: 'hint', text: 'Defaults in src/analyze.js' })),
        h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, thr.map(([k, v]) => h('tr', null, h('td', { class: 'cell-main', text: k }), h('td', { text: v }))))))),
      h('section', { class: 'card section-gap' }, h('div', { class: 'card-head' }, h('h2', { text: 'Prices used' }), h('span', { class: 'hint', text: `USD per 1M tokens · table as of ${R.pricing.asOf} · override with --pricing` })),
        h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['Model in logs', 'Matched', 'Input', 'Cache read', 'Cache write 5m', 'Cache write 1h', 'Output', 'Window'].map((x, i) => h('th', { class: i > 1 ? 'n' : '', text: x })))),
          h('tbody', null, R.pricing.rows.map((p) => h('tr', null, h('td', null, h('span', { class: 'mono', text: p.model })), h('td', null, p.matched ? h('span', { class: 'mono cell-sub', text: p.matched + (p.custom ? ' (custom)' : '') }) : h('span', { class: 'sev medium', text: 'no price' })),
            ...[p.input, p.cacheRead, p.cacheWrite5m, p.cacheWrite1h, p.output].map((v) => h('td', { class: 'n num', text: v == null ? '–' : '$' + v })), h('td', { class: 'n num', text: p.window ? fmtTok(p.window) : '–' }))))))),
      h('div', { class: 'grid cols-2 section-gap' },
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Sources' })),
          h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null,
            [['Files scanned', fmtInt(src.scanned)], ['Claude Code files parsed', fmtInt(src.parsed['claude-code'])], ['Codex files parsed', fmtInt(src.parsed.codex)], ['Lines read', fmtInt(src.lines)], ['Malformed lines skipped', fmtInt(src.malformed)],
              ['Unsupported files', fmtInt(Array.isArray(src.unsupported) ? src.unsupported.length : src.unsupported)], ['Empty files', fmtInt(src.empty)], ['Older than --since', fmtInt(src.skippedOld)]].map(([k, v]) => h('tr', null, h('td', { text: k }), h('td', { class: 'n num', text: v })))))),
          list(src.unsupported).length ? h('details', { class: 'table-view' }, h('summary', { text: 'Unsupported files' }), h('div', { class: 'mono cell-sub', style: { 'white-space': 'pre-wrap', 'word-break': 'break-all', 'margin-top': '8px' }, text: list(src.unsupported).join('\n') })) : null),
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Privacy' }), h('span', { class: 'badge' + (R.privacy === 'share' ? ' share' : ''), text: R.privacy === 'share' ? 'share-safe' : 'local' })),
          h('ul', { style: { margin: 0, 'padding-left': '18px' } },
            h('li', { text: 'Never included: prompts, responses, thinking, tool output, file contents, patch bodies.' }),
            R.privacy === 'share'
              ? h('li', { text: 'Share-safe mode: file paths, projects, branches, session ids and MCP server names are replaced by random per-report pseudonyms; commands are reduced to the program name.' })
              : h('li', { text: 'Local mode: file paths (home folder shown as ~) and shell commands are shown after secret scrubbing. Re-run with --share before sending this report to anyone.' }),
            h('li', { text: 'This page makes no network requests (enforced by its Content-Security-Policy) and has no telemetry.' })))),
    ];
  }

  // ------------------------------------------------------------ router & chrome
  function render() {
    observers.forEach((o) => o.disconnect());
    observers = [];
    hideTip();
    const parts = location.hash.replace(/^#\/?/, '').split('/');
    const name = parts[0] || 'overview';
    const pages = { overview: pageOverview, sessions: pageSessions, session: pageSession, findings: pageFindings, compare: pageCompare, method: pageMethod };
    const fn = pages[name] || pageOverview;
    main.replaceChildren(...[].concat(fn(parts[1])).filter(Boolean));
    const active = name === 'session' ? 'sessions' : (pages[name] ? name : 'overview');
    document.querySelectorAll('.tabs a').forEach((a) => a.toggleAttribute('aria-current', false));
    const cur = document.querySelector(`.tabs a[data-route="${active}"]`);
    if (cur) cur.setAttribute('aria-current', 'page');
    if (!(name === 'findings' && parts[1])) window.scrollTo(0, 0);
    document.title = (name === 'session' && R.sessions[Number(parts[1])] ? R.sessions[Number(parts[1])].projectName + ' · ' : '') + 'Session Doctor';
  }

  function initTheme() {
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    let stored = null;
    try { stored = localStorage.getItem('sd-theme'); } catch { /* file:// may block storage */ }
    const forced = new URLSearchParams(location.search).get('theme');
    if (forced === 'dark' || forced === 'light') stored = forced;
    const apply = (t) => { root.dataset.theme = t; root.classList.toggle('prefers-dark', mq.matches); };
    apply(stored || 'auto');
    mq.addEventListener('change', () => apply(root.dataset.theme));
    document.getElementById('theme-toggle').addEventListener('click', () => {
      const dark = root.dataset.theme === 'dark' || (root.dataset.theme === 'auto' && mq.matches);
      const next = dark ? 'light' : 'dark';
      apply(next);
      try { localStorage.setItem('sd-theme', next); } catch { /* ignore */ }
    });
  }

  const badge = document.getElementById('privacy-badge');
  badge.textContent = R.privacy === 'share' ? 'Share-safe' : 'Local report';
  badge.className = 'badge' + (R.privacy === 'share' ? ' share' : '') + (R.demo ? ' demo' : '');
  badge.title = R.privacy === 'share' ? 'Paths, projects and commands are pseudonymised.' : 'Contains file paths and scrubbed commands. Use --share for a report you send to others.';
  document.getElementById('version').textContent = 'v' + R.tool.version;
  document.getElementById('generated').textContent = 'Generated ' + new Date(R.generatedAt).toLocaleString('en-US');
  initTheme();
  window.addEventListener('hashchange', render);
  render();
})();
