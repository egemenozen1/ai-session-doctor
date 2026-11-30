/* Session Doctor dashboard. DOM + SVG built by hand; bundled by scripts/build-ui.js
   with Motion (animation) and Lucide (icons). No network access at runtime.
   All log-derived strings are inserted with textContent, never as HTML.
   Motion is disabled under prefers-reduced-motion and with ?motion=off. */
import { animate, stagger, inView } from 'motion';
import { Activity, Rows3, Stethoscope, Columns2, FlaskConical, Moon, Sun, ArrowLeft, ChevronRight, Download, Printer, GitCompareArrows } from 'lucide';

(() => {
  'use strict';

  const R = JSON.parse(document.getElementById('report-data').textContent);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const main = document.getElementById('main');
  const tip = document.getElementById('tip');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).get('motion') === 'off';
  if (reduced) document.documentElement.classList.add('no-motion');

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
  let uid = 0;
  const nextId = (p) => `${p}${++uid}`;

  // ------------------------------------------------------------ formatting
  const fmtTok = (n) => n == null || !isFinite(n) ? '–' : n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n));
  const fmtInt = (n) => n == null ? '–' : Math.round(n).toLocaleString('en-US');
  const fmtUsd = (n) => n == null ? '–' : n === 0 ? '$0.00' : n < 0.01 ? '<$0.01' : n < 1000 ? '$' + n.toFixed(2) : '$' + Math.round(n).toLocaleString('en-US');
  const fmtPct = (x, d = 0) => x == null || !isFinite(x) ? '–' : (x * 100).toFixed(d) + '%';
  const fmtDate = (ts) => ts == null ? '–' : new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const fmtShort = (ts) => ts == null ? '–' : new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const fmtDateTime = (ts) => ts == null ? '–' : new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fmtTime = (ts) => ts == null ? '–' : new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  function fmtDur(ms) {
    if (ms == null) return '–';
    if (ms < 60000) return Math.round(ms / 1000) + 's';
    const m = Math.round(ms / 60000);
    if (m < 60) return m + 'm';
    const hh = Math.floor(m / 60), mm = m % 60;
    return hh < 48 ? `${hh}h ${String(mm).padStart(2, '0')}m` : `${Math.round(hh / 24)}d`;
  }
  const sum = (a, f) => a.reduce((n, x) => n + (f ? f(x) : x), 0);

  const SOURCE = { 'claude-code': { label: 'Claude Code', color: 'var(--s2)' }, codex: { label: 'Codex', color: 'var(--s1)' } };
  const TOKEN_CLASSES = [
    { key: 'cacheRead', label: 'Cache read', color: 'var(--c-read)' },
    { key: 'cacheWrite', label: 'Cache write', color: 'var(--s2)' },
    { key: 'input', label: 'Input (uncached)', color: 'var(--s1)' },
    { key: 'output', label: 'Output', color: 'var(--s4)' },
  ];
  const KIND_STYLE = {
    read: { label: 'Read', color: 'var(--s1)' }, edit: { label: 'Edit', color: 'var(--s2)' }, shell: { label: 'Shell', color: 'var(--s3)' },
    search: { label: 'Search', color: 'var(--s4)' }, agent: { label: 'Subagent', color: 'var(--s5)' }, mcp: { label: 'MCP', color: 'var(--s6)' },
    web: { label: 'Web', color: 'var(--s7)' }, meta: { label: 'Wait / plan', color: 'var(--muted)' }, other: { label: 'Other', color: 'var(--muted)' },
  };
  const BASIS_HELP = {
    measured: 'Measured: read directly from the log (token counts, error flags, exit codes, timestamps).',
    heuristic: 'Heuristic: an interpretation of logged events. Useful, but it can be wrong — check the evidence.',
    mixed: 'Mixed: the numbers are measured; the attribution or cause is inferred.',
  };
  const SEV_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };
  const sevRank = { high: 0, medium: 1, low: 2 };
  const LARGE = R.methodology.thresholds.largeContextTokens || 200000;

  // Lucide icon nodes ([tag, attrs][]) rendered with s(), so icons stay plain inline SVG.
  const ICONS = { overview: Activity, sessions: Rows3, findings: Stethoscope, compare: Columns2, method: FlaskConical, moon: Moon, sun: Sun, back: ArrowLeft, chev: ChevronRight, download: Download, print: Printer, vs: GitCompareArrows };
  const icon = (name) => s('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    (ICONS[name] || []).map(([tag, attrs]) => s(tag, attrs)));
  const chev = () => h('span', { class: 'chev' }, icon('chev'));

  // ------------------------------------------------------------ motion (Motion library)
  const EASE = 'cubic-bezier(.2, .8, .2, 1)';
  const SPRING = { type: 'spring', stiffness: 260, damping: 30, mass: 0.9 };
  /** Staggered entrance for a page's blocks: rise, unblur, fade. */
  function enter(nodes) {
    if (reduced) return;
    const els = [...nodes].filter((n) => n instanceof Element).slice(0, 18);
    if (!els.length) return;
    animate(els, { opacity: [0, 1], y: [14, 0], filter: ['blur(4px)', 'blur(0px)'] }, { ...SPRING, delay: stagger(0.045) });
  }
  /** Word-by-word reveal for display headlines (text stays in textContent). */
  function revealWords(el) {
    if (reduced) return el;
    const words = [];
    const walk = (node) => {
      for (const c of [...node.childNodes]) {
        if (c.nodeType === 3) {
          const parts = c.textContent.split(/(\s+)/);
          const frag = document.createDocumentFragment();
          for (const p of parts) { if (!p) continue; if (/^\s+$/.test(p)) frag.append(p); else { const w = h('span', { class: 'w', text: p }); words.push(w); frag.append(w); } }
          c.replaceWith(frag);
        } else if (c.nodeType === 1) walk(c);
      }
    };
    walk(el);
    requestAnimationFrame(() => animate(words, { opacity: [0, 1], y: ['0.35em', '0em'], filter: ['blur(6px)', 'blur(0px)'] }, { duration: 0.7, ease: [0.2, 0.8, 0.2, 1], delay: stagger(0.055, { startDelay: 0.1 }) }));
    return el;
  }
  function countUp(el, to, fmt) {
    el.textContent = fmt(to);
    if (reduced || !isFinite(to) || to === 0) return;
    el.textContent = fmt(0);
    inView(el, () => { animate(0, to, { duration: 1.1, ease: [0.16, 1, 0.3, 1], onUpdate: (v) => { el.textContent = fmt(v); }, onComplete: () => { el.textContent = fmt(to); } }); });
  }
  /** Run fn once the element scrolls into view (immediately when motion is off). */
  function whenVisible(el, fn) {
    if (reduced || typeof IntersectionObserver === 'undefined') { fn(); return; }
    let done = false;
    inView(el, () => { if (!done) { done = true; fn(); } }, { amount: 0.15 });
  }
  /** Pen-stroke draw-in for a line; hidden until its chart is on screen. */
  function drawIn(path, delay = 0, box = null, duration = 1400) {
    if (reduced || !path.getTotalLength) return;
    requestAnimationFrame(() => {
      const len = path.getTotalLength();
      if (!len) return;
      path.style.strokeDasharray = `${len}`;
      path.style.strokeDashoffset = `${len}`;
      const run = () => path.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration, delay, easing: EASE, fill: 'forwards' }).finished
        .then(() => { path.style.strokeDasharray = ''; path.style.strokeDashoffset = ''; }).catch(() => {});
      box && box.whenShown ? box.whenShown(run) : run();
    });
  }
  function expand(el, open) {
    if (reduced || !el.animate) { el.hidden = !open; return; }
    if (open) {
      el.hidden = false;
      const hgt = el.scrollHeight;
      el.animate([{ height: '0px', opacity: 0 }, { height: hgt + 'px', opacity: 1 }], { duration: 320, easing: EASE });
    } else {
      const hgt = el.scrollHeight;
      el.animate([{ height: hgt + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 240, easing: EASE }).finished.then(() => { el.hidden = true; }).catch(() => { el.hidden = true; });
    }
  }

  // ------------------------------------------------------------ small components
  function rich(text) {
    return String(text || '').split(/(`[^`]+`)/).map((part) => part.length > 2 && part.startsWith('`') && part.endsWith('`') ? h('code', { text: part.slice(1, -1) }) : part);
  }
  function sevIcon(sev) {
    if (sev === 'high') return s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: 'M8 1.5 15 14H1z', fill: 'currentColor' }), s('path', { d: 'M8 6v4M8 11.7v.3', stroke: 'var(--surface)', 'stroke-width': '1.7', 'stroke-linecap': 'round' }));
    if (sev === 'medium') return s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: 'M8 1 15 8 8 15 1 8z', fill: 'currentColor' }));
    return s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('circle', { cx: 8, cy: 8, r: 5.5, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8' }));
  }
  const sevTag = (sev, text) => h('span', { class: 'sev ' + sev }, sevIcon(sev), text || SEV_LABEL[sev]);
  const basisTag = (b) => h('span', { class: 'basis ' + b, title: BASIS_HELP[b] || '' }, b);
  const worstOf = (fs) => fs.reduce((w, f) => (sevRank[f.severity] < sevRank[w] ? f.severity : w), 'low');
  function sevDots(findings) {
    if (!findings.length) return h('span', { class: 'cell-sub', text: 'clear' });
    const sorted = [...findings].sort((a, b) => sevRank[a.severity] - sevRank[b.severity]).slice(0, 8);
    return h('span', { class: 'dots', title: findings.map((f) => `${SEV_LABEL[f.severity]}: ${f.title}`).join('\n') }, sorted.map((f) => h('span', { class: 'dot ' + f.severity })), findings.length > 8 ? h('span', { class: 'cell-sub', text: '+' + (findings.length - 8) }) : null);
  }
  function meter(p) {
    if (p == null) return h('span', { class: 'cell-sub', text: '–' });
    const cls = p >= 0.95 ? 'crit' : p >= 0.85 ? 'warn' : '';
    return h('span', { class: 'meter' }, h('span', { class: 'meter-track' }, h('span', { class: 'meter-fill ' + cls, style: { width: Math.min(100, p * 100).toFixed(1) + '%' } })), h('span', { class: 'meter-label num', text: fmtPct(p) }));
  }
  function barCell(v, max, label, color) {
    const w = max > 0 ? Math.max(2, (v / max) * 100) : 0;
    return h('span', { class: 'bar-cell' }, h('span', { class: 'num', text: label }), h('span', { class: 'bar-track' }, h('span', { class: 'bar', style: { width: w + '%', background: color || 'var(--band-lo)' } })));
  }
  function sourceChip(src) { const st = SOURCE[src] || { label: src, color: 'var(--muted)' }; return h('span', { class: 'chip' }, h('span', { class: 'sw', style: { background: st.color } }), st.label); }
  function roleChip(x) { return x.role === 'auto-review' ? h('span', { class: 'chip', title: 'An automated review thread run by the CLI, not an interactive session.', text: 'auto-review' }) : null; }
  const sessionIndex = (x) => R.sessions.indexOf(x);
  const go = (hash) => { location.hash = hash; };

  // tooltip
  function showTip(evt, build) {
    tip.replaceChildren(...[].concat(build()).filter(Boolean));
    tip.hidden = false;
    const pad = 14, w = tip.offsetWidth, hgt = tip.offsetHeight;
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
  /** Responsive SVG chart. Entrance animations wait until the chart is on screen (.play). */
  function mountChart(drawFn) {
    const box = h('div', { class: 'chart' });
    let lastW = 0, first = true;
    const onShow = [];
    box.whenShown = (fn) => (box.classList.contains('play') ? fn() : onShow.push(fn));
    const draw = () => {
      const w = Math.floor(box.clientWidth);
      if (!w || Math.abs(w - lastW) < 2) return;
      lastW = w;
      box.replaceChildren(drawFn(w, first, box));
      first = false;
    };
    const ro = new ResizeObserver(draw);
    ro.observe(box);
    observers.push(ro);
    requestAnimationFrame(draw);
    whenVisible(box, () => { box.classList.add('play'); onShow.splice(0).forEach((fn) => fn()); });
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
  const legend = (items) => h('div', { class: 'legend' }, items.map((it) => h('span', null, h('i', { class: it.shape || '', style: it.color ? { background: it.color } : {} }), it.label)));
  function tableView(headers, rows) {
    return h('details', { class: 'table-view' }, h('summary', { text: 'View as table' }),
      h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, headers.map((x, i) => h('th', { class: i ? 'n' : '', text: x })))),
        h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i ? 'n num' : '', text: c }))))))));
  }
  function hitLayer(svg, W, H, onMove) {
    const hit = s('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent' });
    hit.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(); onMove(e, ((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H); });
    hit.addEventListener('pointerleave', () => { hideTip(); onMove(null); });
    return hit;
  }
  function timeAxis(svg, dur, x, yText, iw) {
    const steps = [60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3, 21600e3, 43200e3, 86400e3, 172800e3];
    const target = dur / Math.max(2, Math.floor(iw / 90));
    const step = steps.find((st) => st >= target) || steps[steps.length - 1];
    for (let t = 0; t <= dur + 1; t += step) svg.append(s('text', { x: x(t), y: yText, 'text-anchor': t === 0 ? 'start' : 'middle', text: t === 0 ? 'start' : '+' + fmtDur(t) }));
  }

  /** Hero pulse: one beat per day, height = that day's tokens. Decorative but data-driven. */
  function heroTrace() {
    const days = R.daily.length ? R.daily : [{ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }];
    const W = 1200, H = 46, mid = 30;
    const tot = days.map((d) => d.input + d.cacheRead + d.cacheWrite + d.output);
    const max = Math.max(1, ...tot);
    const seg = W / days.length;
    let d = `M0 ${mid}`;
    days.forEach((_, i) => {
      const x0 = i * seg, amp = 4 + (tot[i] / max) * 24;
      d += ` L${(x0 + seg * 0.40).toFixed(1)} ${mid} L${(x0 + seg * 0.46).toFixed(1)} ${(mid - amp).toFixed(1)} L${(x0 + seg * 0.52).toFixed(1)} ${(mid + amp * 0.42).toFixed(1)} L${(x0 + seg * 0.57).toFixed(1)} ${mid}`;
    });
    d += ` L${W} ${mid}`;
    const path = s('path', { d });
    const svg = s('svg', { class: 'pulse-line', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, s('line', { class: 'base', x1: 0, x2: W, y1: mid, y2: mid }), path);
    drawIn(path, 350, null, 2200);
    return svg;
  }

  function dailyChart(days) {
    return mountChart((W, first) => {
      const H = 300, m = { l: 46, r: 8, t: 10, b: 28 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const totals = days.map((d) => d.input + d.cacheWrite + d.cacheRead + d.output);
      const ticks = niceTicks(Math.max(1, ...totals));
      const ymax = ticks[ticks.length - 1];
      const y = (v) => m.t + ih - (v / ymax) * ih;
      const band = iw / Math.max(1, days.length);
      const bw = Math.max(3, Math.min(38, band * 0.62));
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Daily token volume, stacked by token class' });
      for (const t of ticks) { svg.append(s('line', { class: 'grid-line', x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }), s('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end', text: fmtTok(t) })); }
      const every = Math.ceil(days.length / Math.max(1, Math.floor(iw / 60)));
      days.forEach((d, i) => {
        const cx = m.l + band * i + band / 2;
        const g = s('g', { class: first ? 'grow' : '', style: { '--i': i } });
        let acc = 0;
        const segs = TOKEN_CLASSES.map((c) => ({ c, v: d[c.key] })).filter((x) => x.v > 0);
        segs.forEach((seg, j) => {
          const y0 = y(acc), y1 = y(acc + seg.v), gap = j > 0 ? 2 : 0, hgt = y0 - y1 - gap;
          if (hgt > 0.5) g.append(j === segs.length - 1 ? s('path', { d: roundTop(cx - bw / 2, y1, bw, hgt, 4), fill: seg.c.color }) : s('rect', { x: cx - bw / 2, y: y1, width: bw, height: hgt, fill: seg.c.color }));
          acc += seg.v;
        });
        svg.append(g);
        if (i % every === 0) svg.append(s('text', { x: cx, y: H - 8, 'text-anchor': 'middle', text: fmtShort(Date.parse(d.day + 'T12:00:00')) }));
      });
      svg.append(s('line', { class: 'baseline', x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }));
      svg.append(hitLayer(svg, W, H, (e, px) => {
        if (!e) return;
        const i = Math.floor((px - m.l) / band);
        const d = days[i];
        if (!d) return hideTip();
        showTip(e, () => [h('div', { class: 't-title', text: new Date(d.day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) }),
          ...TOKEN_CLASSES.map((c) => tRow(c.label, fmtTok(d[c.key]), c.color)), tRow('Total', fmtTok(totals[i])), tRow('Est. cost', fmtUsd(d.cost)), tRow('Sessions', String(d.sessions))]);
      }));
      return svg;
    });
  }

  /** Token load by context size: where the volume and the estimate actually come from. */
  function bandsChart(bands) {
    const total = sum(bands, (b) => b.tokens) || 1;
    const totalCost = sum(bands, (b) => b.cost);
    return mountChart((W, first) => {
      const H = 260, m = { l: 4, r: 4, t: 40, b: 44 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const shares = bands.map((b) => b.tokens / total);
      const ymax = Math.max(0.05, ...shares) * 1.06;
      const band = iw / bands.length, bw = Math.min(72, band * 0.7);
      const y = (v) => m.t + ih - (v / ymax) * ih;
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Share of tokens by context size per request' });
      const zi = bands.findIndex((b) => b.min >= LARGE);
      if (zi >= 0) {
        const zx = m.l + band * zi;
        const zshare = sum(shares.slice(zi));
        svg.append(s('rect', { class: 'zone', x: zx, y: 6, width: W - m.r - zx, height: m.t + ih - 6 }));
        svg.append(s('line', { class: 'zone-edge', x1: zx, x2: zx, y1: 6, y2: m.t + ih }));
        const avail = W - m.r - zx - 12, long = `≥${fmtTok(LARGE)} CONTEXT · ${fmtPct(zshare)} OF TOKENS`, short = `≥${fmtTok(LARGE)} · ${fmtPct(zshare)}`;
        const label = long.length * 7 <= avail ? long : short;
        const fits = label.length * 7 <= avail;
        svg.append(s('text', { class: 'zone-text', x: fits ? zx + 8 : W - m.r - 4, 'text-anchor': fits ? 'start' : 'end', y: 20, text: label }));
      }
      bands.forEach((b, i) => {
        const cx = m.l + band * i + band / 2, top = y(shares[i]), hi = b.min >= LARGE;
        if (shares[i] > 0) svg.append(s('path', { class: first ? 'grow' : '', style: { '--i': i * 3 }, d: roundTop(cx - bw / 2, top, bw, y(0) - top, 2), fill: hi ? 'var(--band-hi)' : 'var(--band-lo)' }));
        svg.append(s('text', { class: 'val' + (hi ? ' hi' : ''), x: cx, y: top - 7, 'text-anchor': 'middle', text: shares[i] ? fmtPct(shares[i]) : '' }));
        const narrow = band < 64;
        svg.append(s('text', { class: 'axis-strong', x: cx, y: H - 24, 'text-anchor': 'middle', text: narrow ? (i === 0 ? b.label : fmtTok(b.min) + '+') : b.label }));
        svg.append(s('text', { x: cx, y: H - 9, 'text-anchor': 'middle', text: narrow ? fmtInt(b.requests) : `${fmtInt(b.requests)} req` }));
      });
      svg.append(s('line', { class: 'baseline', x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }));
      svg.append(hitLayer(svg, W, H, (e, px) => {
        if (!e) return;
        const b = bands[Math.floor((px - m.l) / band)];
        if (!b) return hideTip();
        showTip(e, () => [h('div', { class: 't-title', text: `Context ${b.label} per request` }), tRow('Requests', fmtInt(b.requests)), tRow('Tokens processed', `${fmtTok(b.tokens)} · ${fmtPct(b.tokens / total)}`),
          totalCost ? tRow('Est. cost', `${fmtUsd(b.cost)} · ${fmtPct(b.cost / totalCost)}`) : null]);
      }));
      return svg;
    });
  }

  function contextChart(sess) {
    const d = sess.detail;
    const reqs = d.requests.filter((r) => !r[7]);
    const dur = Math.max(1, sess.durationMs || 0, ...d.requests.map((r) => r[0]), ...d.tools.map((t) => t[0]));
    const win = sess.metrics.context.window, peak = sess.metrics.context.peak;
    const gid = nextId('tf');
    return mountChart((W, first, box) => {
      const H = 300, m = { l: 52, r: 14, t: 18, b: 28 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const showWin = win && peak / win >= 0.55;
      const ticks = niceTicks(Math.max(peak * 1.12, showWin ? win * 1.04 : 0, 1000));
      const ymax = ticks[ticks.length - 1];
      const x = (t) => m.l + (t / dur) * iw;
      const y = (v) => m.t + ih - (Math.min(v, ymax) / ymax) * ih;
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Context size per request over the session' },
        s('defs', null, s('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 }, s('stop', { offset: '0%', 'stop-color': 'var(--trace)', 'stop-opacity': '0.16' }), s('stop', { offset: '100%', 'stop-color': 'var(--trace)', 'stop-opacity': '0' }))));
      // ECG paper: a fine minor grid and a major grid every fifth line, plot area only.
      const ecg = s('g', { 'aria-hidden': 'true' });
      for (let gx = 0, k = 0; gx <= iw + 0.5; gx += 10, k++) ecg.append(s('line', { class: k % 5 ? 'ecg-minor' : 'ecg-major', x1: m.l + gx, x2: m.l + gx, y1: m.t, y2: m.t + ih }));
      for (let gy = 0, k = 0; gy <= ih + 0.5; gy += 10, k++) ecg.append(s('line', { class: k % 5 ? 'ecg-minor' : 'ecg-major', x1: m.l, x2: m.l + iw, y1: m.t + ih - gy, y2: m.t + ih - gy }));
      svg.append(ecg);
      if (ymax > LARGE) {
        svg.append(s('rect', { class: 'zone', x: m.l, y: m.t, width: iw, height: y(LARGE) - m.t }));
        svg.append(s('line', { class: 'zone-edge', x1: m.l, x2: W - m.r, y1: y(LARGE), y2: y(LARGE) }));
        svg.append(s('text', { class: 'zone-text', x: m.l + 8, y: Math.min(y(LARGE) - 6, m.t + 14), text: `LARGE-CONTEXT ZONE ≥${fmtTok(LARGE)}` }));
      }
      for (const t of ticks) svg.append(s('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end', text: fmtTok(t) }));
      timeAxis(svg, dur, x, H - 8, iw);
      if (showWin) { svg.append(s('line', { class: 'window-line', x1: m.l, x2: W - m.r, y1: y(win), y2: y(win) }), s('text', { x: W - m.r, y: y(win) - 6, 'text-anchor': 'end', text: `window ${fmtTok(win)}` })); }
      for (const c of d.compactions) {
        const right = x(c.t) > m.l + iw * 0.7;
        svg.append(s('line', { class: 'marker-line', x1: x(c.t), x2: x(c.t), y1: m.t, y2: m.t + ih }), s('text', { class: 'marker-text', x: x(c.t) + (right ? -6 : 6), y: m.t + ih - 14, 'text-anchor': right ? 'end' : 'start', text: c.inferred ? 'inferred compaction' : `compaction · ${c.trigger}` }));
      }
      let line = null;
      if (reqs.length) {
        const pts = reqs.map((r) => [x(r[0]), y(r[1])]);
        const dl = 'M' + pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L');
        svg.append(s('path', { d: dl + `L${pts[pts.length - 1][0].toFixed(1)},${y(0)}L${pts[0][0].toFixed(1)},${y(0)}Z`, fill: `url(#${gid})` }));
        line = s('path', { class: 'trace-line', d: dl });
        svg.append(line);
        reqs.forEach((r, i) => { if (r[9]) svg.append(s('circle', { class: first ? 'pop' : '', style: { '--i': i }, cx: x(r[0]), cy: y(r[1]), r: 3.2, fill: 'var(--surface)', stroke: 'var(--muted)', 'stroke-width': 1.5 })); });
      }
      for (const u of d.userTurns) svg.append(s('rect', { x: x(u) - 1, y: m.t + ih - 8, width: 2, height: 8, rx: 1, fill: 'var(--text-2)', opacity: '0.75' }));
      svg.append(s('line', { class: 'baseline', x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }));
      const cross = s('line', { class: 'crosshair', y1: m.t, y2: m.t + ih, visibility: 'hidden' });
      const dot = s('circle', { r: 5, fill: 'var(--trace)', stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' });
      svg.append(cross, dot);
      svg.append(hitLayer(svg, W, H, (e, px) => {
        if (!e || !reqs.length) { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); return; }
        const t = ((px - m.l) / iw) * dur;
        let best = reqs[0];
        for (const r of reqs) if (Math.abs(r[0] - t) < Math.abs(best[0] - t)) best = r;
        cross.setAttribute('x1', x(best[0])); cross.setAttribute('x2', x(best[0])); cross.setAttribute('visibility', 'visible');
        dot.setAttribute('cx', x(best[0])); dot.setAttribute('cy', y(best[1])); dot.setAttribute('visibility', 'visible');
        showTip(e, () => [h('div', { class: 't-title', text: fmtTime(d.t0 + best[0]) + ' · +' + fmtDur(best[0]) }),
          tRow('Context', fmtInt(best[1]) + ' tokens', 'var(--trace)'), best[8] ? tRow('Window used', fmtPct(best[1] / best[8], 1)) : null,
          tRow('Cache read', fmtTok(best[3]), 'var(--c-read)'), tRow('Cache write', fmtTok(best[4]), 'var(--s2)'), tRow('Input (uncached)', fmtTok(best[2]), 'var(--s1)'), tRow('Output', fmtTok(best[5]), 'var(--s4)'),
          best[9] ? h('div', { class: 't-sub', text: 'Bookkeeping or waiting turn' }) : null, h('div', { class: 't-sub', text: d.models[best[6]] || '' })]);
      }));
      if (first && line) drawIn(line, 0, box, 1800);
      return svg;
    });
  }

  function timelineChart(sess) {
    const d = sess.detail;
    const dur = Math.max(1, sess.durationMs || 0, ...d.requests.map((r) => r[0]), ...d.tools.map((t) => t[0]));
    const present = d.kinds.filter((k, i) => d.tools.some((t) => t[1] === i));
    return mountChart((W, first) => {
      const lane = 30, m = { l: 82, r: 14, t: 6, b: 28 };
      const H = m.t + m.b + lane * Math.max(1, present.length), iw = W - m.l - m.r;
      const x = (t) => m.l + (t / dur) * iw;
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Tool calls over time by kind' });
      const laneY = new Map(present.map((k, i) => [k, m.t + lane * i + lane / 2]));
      present.forEach((k, i) => { svg.append(s('line', { class: 'grid-line', x1: m.l, x2: W - m.r, y1: m.t + lane * (i + 1), y2: m.t + lane * (i + 1) }), s('text', { class: 'lane-label', x: 0, y: laneY.get(k) + 4, text: KIND_STYLE[k].label })); });
      timeAxis(svg, dur, x, H - 8, iw);
      const pts = [];
      d.tools.forEach((t, i) => {
        const kind = d.kinds[t[1]], cx = x(t[0]), cy = laneY.get(kind);
        const r = t[4] >= 10000 ? 6.5 : t[4] >= 2000 ? 5 : 4, color = KIND_STYLE[kind].color;
        const g = s('g', { class: first ? 'pop' : '', style: { '--i': Math.min(i, 200) }, opacity: t[6] ? '0.55' : '1' });
        g.append(t[3] === 2 ? s('circle', { cx, cy, r, fill: 'var(--surface)', stroke: color, 'stroke-width': 1.8 }) : s('circle', { cx, cy, r, fill: color, stroke: 'var(--surface)', 'stroke-width': 2 }));
        if (t[3] === 1) g.append(s('path', { d: `M${cx - 4},${cy - 4}L${cx + 4},${cy + 4}M${cx + 4},${cy - 4}L${cx - 4},${cy + 4}`, stroke: 'var(--critical-fill)', 'stroke-width': 2.2, 'stroke-linecap': 'round' }));
        svg.append(g);
        pts.push([cx, cy, t]);
      });
      svg.append(hitLayer(svg, W, H, (e, px, py) => {
        if (!e) return;
        let best = null, bd = 144;
        for (const p of pts) { const dd = (p[0] - px) ** 2 + (p[1] - py) ** 2; if (dd < bd) { bd = dd; best = p; } }
        if (!best) return hideTip();
        const t = best[2];
        showTip(e, () => [h('div', { class: 't-title', text: d.toolNames[t[2]] }), tRow('When', fmtTime(d.t0 + t[0]) + ' · +' + fmtDur(t[0])),
          tRow('Status', t[3] === 1 ? 'Failed' + (t[7] && t[7] !== 'error' ? ' · ' + t[7] : '') : t[3] === 2 ? 'Rejected by you' : 'OK'), tRow('Result size', t[4] ? '~' + fmtTok(t[4]) + ' tokens' : '–'),
          t[6] ? tRow('Context', 'Subagent') : null, t[5] ? h('div', { class: 't-sub', text: t[5] }) : null]);
      }));
      return svg;
    });
  }

  /** Session map: average context per request (x) vs. total tokens (y, log). */
  function sessionMap(list) {
    const pts = list.filter((x) => x.metrics.avgContext > 0 && x.metrics.tokens.total > 0);
    return mountChart((W, first) => {
      const H = 300, m = { l: 52, r: 18, t: 16, b: 34 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const xTicks = niceTicks(Math.max(LARGE * 1.2, ...pts.map((p) => p.metrics.avgContext)) * 1.05);
      const xmax = xTicks[xTicks.length - 1];
      const ys = pts.map((p) => Math.log10(p.metrics.tokens.total));
      const y0 = Math.floor(Math.min(4, ...ys)), y1 = Math.ceil(Math.max(5, ...ys));
      const x = (v) => m.l + (v / xmax) * iw;
      const y = (v) => m.t + ih - ((Math.log10(v) - y0) / (y1 - y0)) * ih;
      const rmax = Math.max(1, ...pts.map((p) => p.metrics.requests));
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Sessions by average context per request and total tokens' });
      svg.append(s('rect', { class: 'zone', x: x(LARGE), y: m.t, width: Math.max(0, W - m.r - x(LARGE)), height: ih, rx: 8 }), s('text', { class: 'zone-text', x: x(LARGE) + 8, y: m.t + 14, text: `AVG CONTEXT ≥${fmtTok(LARGE)}` }));
      for (let e = y0; e <= y1; e++) { const v = Math.pow(10, e); svg.append(s('line', { class: 'grid-line', x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }), s('text', { x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end', text: fmtTok(v) })); }
      for (const t of xTicks) svg.append(s('text', { x: x(t), y: H - 14, 'text-anchor': 'middle', text: fmtTok(t) }));
      svg.append(s('text', { x: W - m.r, y: H - 1, 'text-anchor': 'end', text: 'average context per request →' }), s('text', { x: m.l, y: m.t - 4, text: 'tokens per session (log)' }));
      const order = [...pts].sort((a, b) => b.metrics.requests - a.metrics.requests);
      const drawn = [];
      order.forEach((p, i) => {
        const cx = x(p.metrics.avgContext), cy = y(p.metrics.tokens.total), r = 4 + Math.sqrt(p.metrics.requests / rmax) * 12;
        const worst = p.findings.length ? worstOf(p.findings) : null;
        const g = s('g', { class: first ? 'pop' : '', style: { '--i': i * 3, cursor: 'pointer' } });
        g.append(s('circle', { cx, cy, r, fill: (SOURCE[p.source] || {}).color || 'var(--muted)', 'fill-opacity': '0.78', stroke: worst === 'high' ? 'var(--critical-fill)' : 'var(--surface)', 'stroke-width': worst === 'high' ? 2.5 : 1.5 }));
        g.addEventListener('click', () => go('#/session/' + sessionIndex(p)));
        svg.append(g);
        drawn.push({ cx, cy, r, p });
      });
      svg.append(hitLayer(svg, W, H, (e, px, py) => {
        if (!e) return;
        let best = null, bd = Infinity;
        for (const q of drawn) { const dd = Math.hypot(q.cx - px, q.cy - py) - q.r; if (dd < bd) { bd = dd; best = q; } }
        if (!best || bd > 10) return hideTip();
        const p = best.p;
        showTip(e, () => [h('div', { class: 't-title', text: p.projectName }), tRow('Tool', (SOURCE[p.source] || {}).label || p.source, (SOURCE[p.source] || {}).color), tRow('Started', fmtDateTime(p.startedAt)), tRow('Avg context', fmtTok(p.metrics.avgContext)),
          tRow('Tokens', fmtTok(p.metrics.tokens.total)), tRow('Requests', fmtInt(p.metrics.requests)), tRow('Findings', String(p.findings.length)), h('div', { class: 't-sub', text: 'Click to open' })]);
      }));
      svg.lastChild.addEventListener('click', (e) => {
        const r = svg.getBoundingClientRect();
        const px = ((e.clientX - r.left) / r.width) * W, py = ((e.clientY - r.top) / r.height) * H;
        const q = drawn.find((d) => Math.hypot(d.cx - px, d.cy - py) <= d.r + 6);
        if (q) go('#/session/' + sessionIndex(q.p));
      });
      svg.lastChild.style.cursor = 'pointer';
      return svg;
    });
  }

  /** Context traces of several sessions overlaid by request number. */
  function overlayChart(list, colors) {
    return mountChart((W, first, box) => {
      const H = 280, m = { l: 52, r: 16, t: 14, b: 30 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const series = list.map((x) => (x.detail ? x.detail.requests.filter((r) => !r[7]).map((r) => r[1]) : []));
      const nmax = Math.max(2, ...series.map((sr) => sr.length));
      const ticks = niceTicks(Math.max(1000, ...series.flat()) * 1.08);
      const ymax = ticks[ticks.length - 1];
      const x = (i) => m.l + (i / (nmax - 1)) * iw, y = (v) => m.t + ih - (v / ymax) * ih;
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Context per request, sessions overlaid' });
      if (ymax > LARGE) svg.append(s('rect', { class: 'zone', x: m.l, y: m.t, width: iw, height: y(LARGE) - m.t }));
      for (const t of ticks) svg.append(s('line', { class: 'grid-line', x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }), s('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end', text: fmtTok(t) }));
      for (const t of niceTicks(nmax, 5)) if (t <= nmax) svg.append(s('text', { x: x(t), y: H - 10, 'text-anchor': 'middle', text: t === 0 ? 'request 1' : String(t) }));
      series.forEach((sr, k) => {
        if (!sr.length) return;
        const p = s('path', { d: 'M' + sr.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('L'), fill: 'none', stroke: colors[k], 'stroke-width': 2, 'stroke-linejoin': 'round' });
        svg.append(p);
        if (first) drawIn(p, k * 160, box);
      });
      svg.append(s('line', { class: 'baseline', x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }));
      svg.append(hitLayer(svg, W, H, (e, px) => {
        if (!e) return;
        const i = Math.round(((px - m.l) / iw) * (nmax - 1));
        if (i < 0 || i >= nmax) return hideTip();
        showTip(e, () => [h('div', { class: 't-title', text: `Request ${i + 1}` }), ...list.map((x, k) => tRow(x.projectName + ' · ' + fmtShort(x.startedAt), series[k][i] != null ? fmtTok(series[k][i]) : '–', colors[k]))]);
      }));
      return svg;
    });
  }

  // ------------------------------------------------------------ blocks
  function kpi(label, value, fmt, foot) {
    const v = h('div', { class: 'kpi-value num' });
    if (typeof value === 'number' && fmt) countUp(v, value, fmt); else v.textContent = value;
    return h('div', { class: 'kpi' }, h('div', { class: 'kpi-label', text: label }), v, foot ? h('div', { class: 'kpi-foot', text: foot }) : null);
  }
  function mixBar(obj, classes) {
    const total = sum(classes, (c) => obj[c.key] || 0) || 1;
    const bar = h('div', { class: 'mix', role: 'img', 'aria-label': classes.map((c) => `${c.label} ${fmtPct((obj[c.key] || 0) / total)}`).join(', ') },
      classes.map((c) => h('span', { style: { width: ((obj[c.key] || 0) / total) * 100 + '%', background: c.color } })));
    return bar;
  }
  function tokensVsCost(tokens, costParts, compact) {
    const tTot = sum(TOKEN_CLASSES, (c) => tokens[c.key] || 0) || 1;
    const cTot = sum(TOKEN_CLASSES, (c) => costParts[c.key] || 0);
    const row = (title, obj, total, fmtv) => h('div', { class: 'mixrow' }, h('div', { class: 'mixrow-head' }, h('span', { text: title }), h('b', { text: fmtv(total) })), mixBar(obj, TOKEN_CLASSES));
    const wrap = h('div', { class: 'mixrows' }, row('Tokens processed', tokens, tTot, fmtTok), cTot ? row('API list-price estimate', costParts, cTot, fmtUsd) : null,
      h('div', { class: 'mix-legend' }, TOKEN_CLASSES.map((c) => h('span', null, h('i', { style: { background: c.color } }), c.label, h('b', { class: 'num', style: { 'margin-left': 'auto' }, text: `${fmtPct((tokens[c.key] || 0) / tTot)}${cTot ? ' · ' + fmtPct((costParts[c.key] || 0) / cTot) : ''}` })))));
    wrap.addEventListener('pointermove', (e) => showTip(e, () => [h('div', { class: 't-title', text: 'Share of tokens · share of estimate' }), ...TOKEN_CLASSES.map((c) => tRow(c.label, `${fmtTok(tokens[c.key])} · ${cTot ? fmtUsd(costParts[c.key]) : '–'}`, c.color))]));
    wrap.addEventListener('pointerleave', hideTip);
    if (compact) wrap.style.gap = '12px';
    return wrap;
  }
  function insightLine(bands, tokens, costParts) {
    const total = sum(bands, (b) => b.tokens);
    const big = sum(bands.filter((b) => b.min >= LARGE), (b) => b.tokens);
    const parts = [];
    if (total && big / total >= 0.3) parts.push([h('b', { text: fmtPct(big / total) }), ` of all tokens were processed in requests carrying ≥${fmtTok(LARGE)} of context. Context size per request is the main driver of volume here.`]);
    const tTot = sum(TOKEN_CLASSES, (c) => tokens[c.key] || 0), cTot = sum(TOKEN_CLASSES, (c) => costParts[c.key] || 0);
    if (tTot && cTot) parts.push([' Cache reads are ', h('b', { text: fmtPct(tokens.cacheRead / tTot) }), ' of tokens but ', h('b', { text: fmtPct(costParts.cacheRead / cTot) }), ' of the list-price estimate.']);
    return parts.length ? h('p', { class: 'lede' }, parts) : null;
  }

  function findingCard(f) {
    const ev = (f.evidence || []).filter((e) => !/^What-if/.test(e.label || ''));
    const whatIf = (f.evidence || []).find((e) => /^What-if/.test(e.label || ''));
    const impact = f.rule === 'long-context-load' ? (f.evidence.find((e) => e.unit === '%') || null) : null;
    const evTable = ev.length ? h('div', { class: 'table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', { text: 'When' }), h('th', { text: 'Tool' }), h('th', { text: 'Target / item' }), h('th', { class: 'n', text: 'Value' }), h('th', { text: 'Note' }))),
      h('tbody', null, ev.map((e) => h('tr', null,
        h('td', { class: 'num cell-sub', text: e.ts ? fmtTime(e.ts) : '–' }),
        h('td', null, e.tool ? h('span', { class: 'chip mono', text: e.tool }) : h('span', { class: 'cell-sub', text: '–' })),
        h('td', null, h('span', { class: 'mono trunc', title: e.target || e.label || '', text: e.target || e.label || '–' })),
        h('td', { class: 'n num' }, e.value != null ? `${e.unit === '%' ? e.value + '%' : e.unit && /token/.test(e.unit) ? fmtTok(e.value) : fmtInt(e.value)}${e.unit && e.unit !== '%' ? ' ' + e.unit : ''}` : '–', e.tokens != null && !/token/.test(e.unit || '') ? h('div', { class: 'cell-sub', text: '~' + fmtTok(e.tokens) + ' est. tokens' }) : null),
        h('td', { class: 'cell-sub' }, e.note || '', e.contributors && e.contributors.length ? h('div', null, e.contributors.map((c) => h('div', { class: 'mono', text: `${c.tool}${c.target ? ' · ' + c.target : ''} · ~${fmtTok(c.tokens)}` }))) : null)))))) : null;
    const evBox = evTable ? h('div', { class: 'evidence', hidden: true }, h('div', { class: 'evidence-inner' }, evTable)) : null;
    const toggle = evBox ? h('button', { class: 'ev-toggle', type: 'button', 'aria-expanded': 'false' }, chev(), `Evidence (${ev.length})`) : null;
    if (toggle) toggle.addEventListener('click', () => { const open = toggle.getAttribute('aria-expanded') !== 'true'; toggle.setAttribute('aria-expanded', String(open)); expand(evBox, open); });
    return h('article', { class: 'finding ' + f.severity },
      h('div', { class: 'finding-head' }, h('div', { class: 'finding-bar' }),
        h('div', { style: { 'min-width': '0' } }, h('div', { class: 'finding-title' }, sevTag(f.severity), h('h3', { text: f.title }), basisTag(f.basis)), h('p', { class: 'finding-summary' }, rich(f.summary))),
        impact ? h('div', { class: 'finding-impact' }, h('div', { class: 'v', text: impact.value + '%' }), h('div', { class: 'l', text: 'of prompt tokens' }))
          : f.tokensInvolved ? h('div', { class: 'finding-impact' }, h('div', { class: 'v', text: '~' + fmtTok(f.tokensInvolved) }), h('div', { class: 'l', text: 'tokens involved' })) : null),
      h('div', { class: 'finding-body' },
        h('div', null, h('h4', { text: 'Why it matters' }), h('p', null, rich(f.detail))),
        h('div', null, h('h4', { text: 'What to try' }), h('ul', null, f.recommendation.map((r) => h('li', null, h('span', null, rich(r))))))),
      whatIf ? h('div', { class: 'whatif' }, h('div', { class: 'v', text: '−' + whatIf.value + '%' }), h('p', null, h('b', { text: whatIf.label.replace(/^What-if: /, 'What-if: ') + '. ' }), whatIf.note)) : null,
      toggle, evBox);
  }
  function scopeText() {
    const parts = Object.entries(R.scope.bySource).map(([k, v]) => `${v} ${(SOURCE[k] || {}).label || k}`);
    const range = R.scope.firstTs ? `${fmtDate(R.scope.firstTs)} – ${fmtDate(R.scope.lastTs)}` : '';
    return `${R.totals.sessions} session${R.totals.sessions === 1 ? '' : 's'} (${parts.join(', ')})${range ? ', ' + range : ''}.`;
  }
  function pageHead(eyebrow, title, sub, side, live) {
    return h('div', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow' }, live ? h('span', { class: 'live' }) : null, eyebrow), h('h1', { text: title }), sub ? h('p', { class: 'sub', text: sub }) : null), side || null);
  }

  // ------------------------------------------------------------ pages
  function masthead() {
    const range = R.scope.firstTs ? `${fmtShort(R.scope.firstTs)} – ${fmtDate(R.scope.lastTs)}` : 'No sessions';
    return h('div', { class: 'masthead' }, h('span', null, R.demo ? h('span', { class: 'sig', text: 'Demo · synthetic data' }) : 'Diagnostic report', ` · ${R.totals.sessions} sessions`),
      h('span', { text: range }), h('span', { text: R.privacy === 'share' ? 'Share-safe export' : 'Local · offline · no telemetry' }));
  }
  const vitals = (cells) => h('div', { class: 'vitals', style: { '--cols': String(cells.length) } }, cells);

  function pageOverview() {
    const T = R.totals;
    const affected = R.sessions.filter((x) => x.findings.some((f) => f.severity !== 'low'));
    const low = sum(R.sessions, (x) => x.findings.filter((f) => f.severity === 'low').length);
    const worstPeak = [...R.sessions].filter((x) => x.metrics.context.peakPct != null).sort((a, b) => b.metrics.context.peakPct - a.metrics.context.peakPct)[0];

    const headline = affected.length ? [`${affected.length} of ${T.sessions} sessions show patterns `, h('em', { text: 'worth fixing' }), '.']
      : T.findings ? ['Only ', h('em', { text: 'minor' }), ' findings.'] : ['No issues against ', h('em', { text: 'current thresholds' }), '.'];
    const allBands = T.bands || [];
    const bandTok = sum(allBands, (b) => b.tokens), bigBands = allBands.filter((b) => b.min >= LARGE);
    const bigTok = sum(bigBands, (b) => b.tokens), bigReq = sum(bigBands, (b) => b.requests);
    const sigValue = h('div', { class: 'sig-value num' });
    countUp(sigValue, bandTok ? bigTok / bandTok : 0, (v) => fmtPct(v));
    const signature = h('aside', { class: 'signature' },
      h('div', { class: 'label', text: `Tokens at ≥${fmtTok(LARGE)} context` }), sigValue,
      h('p', null, bandTok ? `${fmtTok(bigTok)} of ${fmtTok(bandTok)} tokens were processed in ${fmtInt(bigReq)} requests that each carried more than ${fmtTok(LARGE)} of context.` : 'No token usage recorded.'),
      h('a', { class: 'hint', href: '#/sessions', text: 'See the session map →' }));
    const cover = h('section', { class: 'cover' },
      h('div', { class: 'cover-main' },
        h('p', { class: 'eyebrow' }, h('span', { class: 'live' }), 'Diagnosis'),
        revealWords(h('h1', { class: 'display' }, headline)),
        insightLine(T.bands || [], T.tokens, T.costParts || {})),
      signature,
      heroTrace());

    const rx = h('section', { class: 'rx span-5' },
      h('div', { class: 'label', text: 'Look at first' }),
      h('div', { class: 'pills' }, h('span', { class: 'pill' }, sevTag('high', `${T.high} high`)), h('span', { class: 'pill' }, sevTag('medium', `${T.medium} medium`)), h('span', { class: 'pill' }, sevTag('low', `${low} low`))),
      R.rules.length ? h('ul', { class: 'toplist' }, R.rules.slice(0, 6).map((r) => {
        const sev = r.high ? 'high' : r.medium ? 'medium' : 'low';
        return h('li', null, h('a', { href: '#/findings/' + r.rule }, h('span', { class: 'sev ' + sev, title: SEV_LABEL[sev] }, sevIcon(sev)), h('span', { class: 't', text: r.title }),
          h('span', { class: 'meta', text: `${r.sessions} session${r.sessions === 1 ? '' : 's'}${r.tokensInvolved ? ' · ~' + fmtTok(r.tokensInvolved) : ''}` }), chev()));
      })) : h('div', { class: 'empty', text: 'Nothing flagged.' }));

    const lever = [...R.rules].sort((a, b) => (b.tokensInvolved || 0) - (a.tokensInvolved || 0) || b.high - a.high)[0];
    const composition = h('section', { class: 'card fig span-6' }, h('div', { class: 'card-head' }, h('h2', { text: 'Volume vs. estimate' }), h('span', { class: 'hint', text: 'By token class' })),
      tokensVsCost(T.tokens, T.costParts || {}),
      h('p', { class: 'note', text: 'Estimate at API list prices. Not your bill, and not subscription quota.' }),
      lever ? h('a', { class: 'lever', href: '#/findings/' + lever.rule },
        h('div', { class: 'label', text: 'Biggest lever' }),
        h('div', { class: 'lever-title' }, h('span', { text: lever.title }), lever.tokensInvolved ? h('span', { class: 'lever-v', text: '~' + fmtTok(lever.tokensInvolved) + ' tok' }) : null),
        h('p', null, rich(lever.recommendation[0] || '')),
        h('span', { class: 'hint', text: `${lever.sessions} session${lever.sessions === 1 ? '' : 's'} · ${lever.basis} · open findings →` })) : null);

    const kpis = [
      kpi('Tokens processed', T.tokens.total, fmtTok, `${fmtInt(T.requests)} model requests`),
      kpi('Avg context', T.avgContext || 0, fmtTok, 'per main-thread request'),
      kpi('Cache reuse', T.cacheHitRate == null ? '–' : T.cacheHitRate, (v) => fmtPct(v), 'prompt tokens from cache'),
      kpi('API list-price est.', T.cost, fmtUsd, T.unpricedTokens ? `+${fmtTok(T.unpricedTokens)} unpriced tokens` : 'not a bill or quota'),
      kpi('Highest peak', worstPeak ? worstPeak.metrics.context.peakPct : '–', (v) => fmtPct(v), worstPeak ? `${worstPeak.projectName} · ${fmtTok(worstPeak.metrics.context.peak)}` : 'no token data'),
      kpi('Tool failures', T.toolCalls ? T.failures / T.toolCalls : '–', (v) => fmtPct(v, 1), `${fmtInt(T.failures)} of ${fmtInt(T.toolCalls)} · rejections excluded`),
    ];

    const bands = h('section', { class: 'card fig span-7' }, h('div', { class: 'card-head' }, h('h2', { text: 'Where the tokens went, by context size' }), h('span', { class: 'hint', text: 'Share of all tokens processed' })),
      (T.bands || []).some((b) => b.requests) ? bandsChart(T.bands) : h('div', { class: 'empty', text: 'No token usage recorded.' }),
      (T.bands || []).length ? tableView(['Context per request', 'Requests', 'Tokens', 'Est. cost'], T.bands.map((b) => [b.label, fmtInt(b.requests), fmtInt(b.tokens), fmtUsd(b.cost)])) : null);
    const daily = h('section', { class: 'card fig span-6' }, h('div', { class: 'card-head' }, h('h2', { text: 'Daily token volume' }), h('span', { class: 'hint', text: 'Stacked by token class · local dates' })),
      legend(TOKEN_CLASSES), R.daily.length ? dailyChart(R.daily) : h('div', { class: 'empty', text: 'No token usage recorded.' }),
      R.daily.length ? tableView(['Day', 'Cache read', 'Cache write', 'Input', 'Output', 'Est. cost'], R.daily.map((d) => [d.day, fmtInt(d.cacheRead), fmtInt(d.cacheWrite), fmtInt(d.input), fmtInt(d.output), fmtUsd(d.cost)])) : null);

    const score = (x) => sum(x.findings, (f) => (f.severity === 'high' ? 9 : f.severity === 'medium' ? 3 : 1));
    const worst = [...R.sessions].filter((x) => x.findings.length).sort((a, b) => score(b) - score(a)).slice(0, 6);
    const maxTok = Math.max(1, ...R.byModel.map((m) => m.tokens));
    const attention = h('section', { class: 'card span-6' }, h('div', { class: 'card-head' }, h('h2', { text: 'Sessions needing attention' }), h('a', { class: 'hint', href: '#/sessions', text: 'All sessions →' })),
      worst.length ? h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, worst.map((x) => h('tr', { class: 'link', onclick: () => go('#/session/' + sessionIndex(x)) },
        h('td', null, h('div', { class: 'cell-main', text: x.projectName }), h('div', { class: 'cell-sub' }, `${(SOURCE[x.source] || {}).label} · ${fmtDateTime(x.startedAt)}`)),
        h('td', { class: 'n' }, sevDots(x.findings)), h('td', { class: 'n num hide-sm', text: 'avg ' + fmtTok(x.metrics.avgContext) }), h('td', { class: 'n num', text: fmtTok(x.metrics.tokens.total) })))))) : h('div', { class: 'empty', text: 'Nothing flagged.' }));
    const models = h('section', { class: 'card span-6' }, h('div', { class: 'card-head' }, h('h2', { text: 'Models' }), h('a', { class: 'hint', href: '#/compare', text: 'Compare →' })),
      h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { text: 'Model' }), h('th', { class: 'n', text: 'Tokens' }), h('th', { class: 'n hide-sm', text: 'Avg context' }), h('th', { class: 'n', text: 'Est. cost' }))),
        h('tbody', null, R.byModel.slice(0, 7).map((m) => h('tr', null, h('td', null, h('span', { class: 'mono', text: m.key })), h('td', { class: 'n' }, barCell(m.tokens, maxTok, fmtTok(m.tokens))), h('td', { class: 'n num hide-sm', text: fmtTok(m.avgContext) }), h('td', { class: 'n num', text: m.priced ? fmtUsd(m.cost) : 'unpriced' })))))));

    return [
      cover,
      R.demo ? h('div', { class: 'notice' }, 'Synthetic example sessions bundled with the tool. Run ', h('code', { text: 'npx ai-session-doctor' }), ' to analyse your own logs.') : null,
      vitals(kpis),
      h('div', { class: 'bento' }, bands, rx, composition, daily, attention, models),
    ];
  }

  const sessState = { q: '', source: 'all', only: false, sort: 'startedAt', dir: -1 };
  function pageSessions() {
    const body = h('tbody'), head = h('tr'), count = h('span', { class: 'hint' });
    const cols = [
      { key: 'startedAt', label: 'Started', get: (x) => x.startedAt ?? 0 },
      { key: 'project', label: 'Project', get: (x) => x.projectName.toLowerCase() },
      { key: 'activeMs', label: 'Active', n: true, get: (x) => x.activeMs ?? 0, cls: 'hide-sm hide-md' },
      { key: 'requests', label: 'Requests', n: true, get: (x) => x.metrics.requests, cls: 'hide-sm' },
      { key: 'tokens', label: 'Tokens', n: true, get: (x) => x.metrics.tokens.total },
      { key: 'avg', label: 'Avg context', n: true, get: (x) => x.metrics.avgContext ?? -1, cls: 'hide-sm' },
      { key: 'peak', label: 'Peak', n: true, get: (x) => x.metrics.context.peakPct ?? -1 },
      { key: 'cost', label: 'Est. cost', n: true, get: (x) => x.metrics.cost, cls: 'hide-sm' },
      { key: 'findings', label: 'Findings', n: true, get: (x) => sum(x.findings, (f) => (f.severity === 'high' ? 100 : f.severity === 'medium' ? 10 : 1)) },
    ];
    const maxTok = Math.max(1, ...R.sessions.map((x) => x.metrics.tokens.total));
    const draw = () => {
      const q = sessState.q.toLowerCase();
      const col = cols.find((c) => c.key === sessState.sort) || cols[0];
      const rows = R.sessions.filter((x) => (sessState.source === 'all' || x.source === sessState.source) && (!sessState.only || x.findings.length) &&
        (!q || [x.projectName, x.project, x.branch || '', ...x.models.map((m) => m.model)].join(' ').toLowerCase().includes(q)))
        .sort((a, b) => { const va = col.get(a), vb = col.get(b); return (va < vb ? -1 : va > vb ? 1 : 0) * sessState.dir; });
      count.textContent = `${rows.length} of ${R.sessions.length}`;
      head.replaceChildren(...cols.map((c) => h('th', { class: (c.n ? 'n ' : '') + (c.cls || '') }, h('button', { type: 'button', 'aria-sort': sessState.sort === c.key ? (sessState.dir > 0 ? 'ascending' : 'descending') : null, text: c.label, onclick: () => { if (sessState.sort === c.key) sessState.dir *= -1; else { sessState.sort = c.key; sessState.dir = c.n || c.key === 'startedAt' ? -1 : 1; } draw(); } }))));
      body.replaceChildren(...(rows.length ? rows.map((x) => {
        const open = () => go('#/session/' + sessionIndex(x));
        return h('tr', { class: 'link', tabindex: '0', onclick: open, onkeydown: (e) => { if (e.key === 'Enter') open(); } },
          h('td', null, h('div', { class: 'num nowrap', text: fmtDateTime(x.startedAt) }), h('div', { class: 'cell-sub' }, sourceChip(x.source), ' ', roleChip(x))),
          h('td', null, h('div', { class: 'cell-main', text: x.projectName }), h('div', { class: 'cell-sub mono trunc', text: x.models.map((m) => m.model).join(', ') || 'no token data' })),
          h('td', { class: 'n num hide-sm hide-md', text: fmtDur(x.activeMs) }), h('td', { class: 'n num hide-sm', text: fmtInt(x.metrics.requests) }),
          h('td', { class: 'n' }, barCell(x.metrics.tokens.total, maxTok, fmtTok(x.metrics.tokens.total))),
          h('td', { class: 'n num hide-sm', text: fmtTok(x.metrics.avgContext) }), h('td', { class: 'n' }, meter(x.metrics.context.peakPct)),
          h('td', { class: 'n num hide-sm', text: !x.metrics.requests ? '–' : x.metrics.unpricedTokens && !x.metrics.cost ? 'unpriced' : fmtUsd(x.metrics.cost) + (x.metrics.unpricedTokens ? '*' : '') }), h('td', { class: 'n' }, sevDots(x.findings)));
      }) : [h('tr', null, h('td', { colspan: cols.length, class: 'empty', text: 'No sessions match the filters.' }))]));
    };
    const search = h('input', { class: 'input', id: 'session-search', type: 'search', placeholder: 'Filter by project, branch or model', value: sessState.q, 'aria-label': 'Filter sessions' });
    search.addEventListener('input', () => { sessState.q = search.value; draw(); });
    const srcSel = h('select', { class: 'select', 'aria-label': 'Tool' }, h('option', { value: 'all', text: 'All tools' }), h('option', { value: 'claude-code', text: 'Claude Code' }), h('option', { value: 'codex', text: 'Codex' }));
    srcSel.value = sessState.source;
    srcSel.addEventListener('change', () => { sessState.source = srcSel.value; draw(); });
    const only = h('input', { type: 'checkbox' });
    only.checked = sessState.only;
    only.addEventListener('change', () => { sessState.only = only.checked; draw(); });
    draw();
    const mapped = R.sessions.filter((x) => x.metrics.avgContext > 0);
    return [
      pageHead('Sessions', 'All sessions', scopeText()),
      h('div', { class: 'bento' },
        mapped.length > 1 ? h('section', { class: 'card span-12' }, h('div', { class: 'card-head' }, h('h2', { text: 'Session map' }), h('span', { class: 'hint', text: 'Bubble size = requests · red ring = high-severity finding · click to open' })),
          legend([...Object.keys(R.scope.bySource).map((k) => ({ label: (SOURCE[k] || {}).label || k, color: (SOURCE[k] || {}).color })), { label: `Average context ≥${fmtTok(LARGE)}`, shape: 'zone' }]), sessionMap(mapped)) : null,
        h('section', { class: 'card span-12' },
          h('div', { class: 'filters' }, search, srcSel, h('label', { class: 'check' }, only, 'Only with findings'), h('span', { style: { 'margin-left': 'auto', display: 'flex', gap: '10px', 'align-items': 'center' } }, h('span', { class: 'kbd hide-sm', text: '/' }), count)),
          h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, head), body)),
          R.sessions.some((x) => x.metrics.unpricedTokens) ? h('p', { class: 'note', text: '* Partly unpriced: the session used a model without a known price. Add it with --pricing.' }) : null)),
    ];
  }

  function pageSession(idx) {
    const x = R.sessions[Number(idx)];
    if (!x) return [h('div', { class: 'empty', text: 'Session not found.' })];
    const M = x.metrics, d = x.detail;
    const vit = [
      kpi('Tokens', M.tokens.total, fmtTok, `${fmtInt(M.requests)} requests${M.mainRequests !== M.requests ? ` · ${fmtInt(M.requests - M.mainRequests)} subagent` : ''}`),
      kpi('Avg context', M.avgContext || 0, fmtTok, 'per main request'),
      kpi('Peak context', M.context.peak || 0, fmtTok, M.context.window ? `${fmtPct(M.context.peakPct)} of ${fmtTok(M.context.window)} (${M.context.windowSource})` : 'window unknown'),
      kpi('Cache reuse', M.cacheHitRate == null ? '–' : M.cacheHitRate, (v) => fmtPct(v), 'prompt tokens from cache'),
      kpi('Tool calls', M.tools.calls, fmtInt, `${fmtInt(M.tools.failures)} failed · ${fmtInt(M.tools.rejected)} rejected`),
      kpi('Est. cost', M.requests ? M.cost : '–', fmtUsd, M.unpricedTokens ? `+${fmtTok(M.unpricedTokens)} unpriced tokens` : 'API list price'),
    ];
    const charts = d ? [
      h('section', { class: 'card fig span-12' },
        h('div', { class: 'card-head' }, h('h2', { text: 'Context trace' }), h('span', { class: 'hint', text: 'Prompt size of every main-thread request: what each request re-sends' })),
        legend([{ label: 'Context', color: 'var(--trace)', shape: 'line' }, { label: `Large-context zone ≥${fmtTok(LARGE)}`, shape: 'zone' }, ...(M.context.window && M.context.peakPct >= 0.55 ? [{ label: 'Context window', shape: 'dash' }] : []), { label: 'Your prompts', color: 'var(--text-2)' }, ...(d.requests.some((r) => r[9]) ? [{ label: 'Bookkeeping / waiting turn', shape: 'ring' }] : [])]),
        d.requests.length ? contextChart(x) : h('div', { class: 'empty', text: 'This log records no token usage, so context size is unavailable.' }),
        M.context.window && M.context.peakPct < 0.55 ? h('p', { class: 'note', text: `The context window (${fmtTok(M.context.window)}, ${M.context.windowSource}) is far above the peak and is not drawn.` }) : null,
        d.requests.length ? tableView(['Time', 'Context', 'Cache read', 'Cache write', 'Input', 'Output'], d.requests.filter((r) => !r[7]).map((r) => [fmtTime(d.t0 + r[0]), fmtInt(r[1]), fmtInt(r[3]), fmtInt(r[4]), fmtInt(r[2]), fmtInt(r[5])])) : null),
      h('section', { class: 'card fig span-12' },
        h('div', { class: 'card-head' }, h('h2', { text: 'Tool timeline' }), h('span', { class: 'hint', text: 'Same time axis · dot size = result size' })),
        legend([...d.kinds.filter((k, i) => d.tools.some((t) => t[1] === i)).map((k) => ({ label: KIND_STYLE[k].label, color: KIND_STYLE[k].color })), { label: 'Failed', shape: 'x' }, { label: 'Rejected', shape: 'ring' }]),
        d.tools.length ? timelineChart(x) : h('div', { class: 'empty', text: 'No tool calls.' }),
        d.truncated ? h('p', { class: 'note', text: 'Long session: the timeline shows a sample of requests and the first 4,000 tool calls.' }) : null),
    ] : [h('div', { class: 'notice span-12', text: 'Timelines are included for the most recent sessions only (see --max-detail). Metrics and findings below are complete.' })];

    const mixCard = h('section', { class: 'card fig span-5' }, h('div', { class: 'card-head' }, h('h2', { text: 'Tokens vs. estimate' })), tokensVsCost(M.tokens, M.costParts || {}, true));
    const bandCard = h('section', { class: 'card fig span-7' }, h('div', { class: 'card-head' }, h('h2', { text: 'Token load by context size' }), h('span', { class: 'hint', text: 'This session' })), (M.bands || []).some((b) => b.requests) ? bandsChart(M.bands) : h('div', { class: 'empty', text: 'No token data.' }));
    const maxCalls = Math.max(1, ...M.tools.byName.map((t) => t.calls));
    const toolsCard = h('section', { class: 'card span-7' }, h('div', { class: 'card-head' }, h('h2', { text: 'Tools used' }), h('span', { class: 'hint', text: 'Result size estimated (characters ÷ 4)' })),
      M.tools.byName.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { text: 'Tool' }), h('th', { class: 'n', text: 'Calls' }), h('th', { class: 'n', text: 'Failed' }), h('th', { class: 'n', text: 'Result tokens' }))),
        h('tbody', null, M.tools.byName.map((t) => h('tr', null, h('td', null, h('span', { class: 'chip mono' }, h('span', { class: 'sw', style: { background: (KIND_STYLE[t.kind] || KIND_STYLE.other).color } }), t.name)),
          h('td', { class: 'n' }, barCell(t.calls, maxCalls, fmtInt(t.calls), (KIND_STYLE[t.kind] || KIND_STYLE.other).color)), h('td', { class: 'n num', text: t.errors ? fmtInt(t.errors) : '–' }), h('td', { class: 'n num', text: '~' + fmtTok(t.resultTokens) }))))))
        : h('div', { class: 'empty', text: 'No tool calls.' }));
    const facts = [['Tool', (SOURCE[x.source] || {}).label + (x.cliVersion ? ' ' + x.cliVersion : '') + (x.role === 'auto-review' ? ' · auto-review thread' : '')], ['Project', x.project], ['Branch', x.branch || '–'], ['Session id', x.id],
      ['Started', fmtDateTime(x.startedAt)], ['Duration', `${fmtDur(x.durationMs)} wall · ${fmtDur(x.activeMs)} active`], ['Prompts', `${fmtInt(M.userTurns)}${M.commands ? ` + ${M.commands} slash commands` : ''}`],
      ['Background notifications', fmtInt(M.notifications || 0)], ['Interruptions', fmtInt(M.interruptions)], ['API errors', fmtInt(M.apiErrors)],
      ['Subagents', M.subagents && M.subagents.count ? `${M.subagents.count} · ${fmtPct(M.subagentShare)} of tokens · start at ~${fmtTok(M.subagents.avgStartContext)}` : '–'],
      ['Models', x.models.map((m) => m.model).join(', ') || '–'], ...(x.files.length ? [['Log file', x.files.join('\n')]] : [])];
    const infoCard = h('section', { class: 'card span-5' }, h('div', { class: 'card-head' }, h('h2', { text: 'Session facts' })),
      h('dl', { class: 'facts' }, facts.map(([k, v]) => [h('dt', { text: k }), h('dd', { class: /id|file|Project/i.test(k) ? 'mono' : '', style: { 'white-space': 'pre-wrap' }, text: v })])),
      x.warnings.length ? h('div', { class: 'notice', style: { 'margin-top': '14px', 'margin-bottom': 0 } }, x.warnings.join(' · ')) : null);

    return [
      h('a', { class: 'back', href: '#/sessions' }, icon('back'), 'All sessions'),
      h('div', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow' }, h('span', { class: 'live' }), `Case file · ${(SOURCE[x.source] || {}).label || x.source}`),
        h('div', { class: 'session-title' }, h('h1', { text: x.projectName }), sourceChip(x.source), roleChip(x), x.branch ? h('span', { class: 'chip mono', text: x.branch }) : null),
        h('div', { class: 'kv' }, h('span', null, 'Started ', h('b', { text: fmtDateTime(x.startedAt) })), h('span', null, 'Active ', h('b', { text: fmtDur(x.activeMs) })), h('span', null, 'Prompts ', h('b', { text: fmtInt(M.userTurns) })), h('span', null, 'Findings ', h('b', { text: String(x.findings.length) })))),
        h('a', { class: 'btn', href: '#/compare/' + idx }, icon('vs'), 'Compare with…')),
      vitals(vit),
      h('div', { class: 'bento' }, ...charts),
      h('div', { class: 'section-head' }, h('h2', { text: x.findings.length ? `Findings (${x.findings.length})` : 'Findings' }), h('span', { class: 'hint', text: 'Ordered by severity · evidence below each note' })),
      x.findings.length ? h('div', { class: 'stack' }, x.findings.map((f) => findingCard(f))) : h('div', { class: 'card empty', text: 'No findings for this session.' }),
      h('div', { class: 'bento gap-top' }, mixCard, bandCard, toolsCard, infoCard),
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
      wrap.replaceChildren(...(groups.length ? groups.map(({ r, items }) => h('section', { class: 'card', id: 'rule-' + r.rule },
        h('div', { class: 'card-head' }, h('div', { class: 'finding-title' }, sevTag(items[0].f.severity), h('h2', { text: r.title }), basisTag(r.basis)),
          h('span', { class: 'hint', text: `${items.length} session${items.length === 1 ? '' : 's'}${r.tokensInvolved ? ' · ~' + fmtTok(r.tokensInvolved) + ' tokens involved' : ''}` })),
        h('p', { class: 'sub', style: { margin: '-6px 0 12px' } }, rich(items[0].f.detail)),
        h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, items.map(({ x, f }) => h('tr', { class: 'link', onclick: () => go('#/session/' + sessionIndex(x)) },
          h('td', { style: { width: '92px' } }, sevTag(f.severity)), h('td', { style: { width: '230px' } }, h('div', { class: 'cell-main', text: x.projectName }), h('div', { class: 'cell-sub', text: `${(SOURCE[x.source] || {}).label} · ${fmtDateTime(x.startedAt)}` })), h('td', null, rich(f.summary))))))),
        h('div', { style: { 'margin-top': '14px' } }, h('div', { class: 'label', text: 'What to try' }), h('ul', { style: { margin: 0, 'padding-left': '18px', display: 'grid', gap: '4px' } }, items[0].f.recommendation.map((t) => h('li', null, rich(t)))))))
        : [h('div', { class: 'card empty', text: 'No findings at this severity.' })]));
      enter(wrap.children);
    };
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Severity filter' }, ['all', 'high', 'medium', 'low'].map((k) => {
      const b = h('button', { type: 'button', 'aria-pressed': String(findState.sev === k), text: k === 'all' ? 'All' : SEV_LABEL[k] });
      b.addEventListener('click', () => { findState.sev = k; seg.querySelectorAll('button').forEach((bb) => bb.setAttribute('aria-pressed', String(bb === b))); draw(); });
      return b;
    }));
    draw();
    if (focus) setTimeout(() => { const el = document.getElementById('rule-' + focus); if (el) el.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' }); }, 60);
    return [pageHead('Findings', 'Patterns across sessions', 'Each finding states whether it is measured, heuristic or mixed. Hover the tag for the definition.', seg), wrap];
  }

  const cmpState = { by: 'sessions', picked: null };
  const CMP_COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)'];
  function pageCompare(arg) {
    if (cmpState.picked == null) cmpState.picked = [...R.sessions].filter((x) => x.detail).sort((a, b) => b.metrics.tokens.total - a.metrics.tokens.total).slice(0, 2).map(sessionIndex);
    if (arg != null && R.sessions[Number(arg)]) { cmpState.by = 'sessions'; const i = Number(arg); if (!cmpState.picked.includes(i)) cmpState.picked = [i, ...cmpState.picked].slice(0, 3); }
    const wrap = h('div');
    const drawSessions = () => {
      const picked = cmpState.picked.map((i) => R.sessions[i]).filter(Boolean);
      const pick = h('div', { class: 'pick' }, R.sessions.filter((x) => x.metrics.requests).map((x) => {
        const i = sessionIndex(x), on = cmpState.picked.includes(i);
        const b = h('button', { type: 'button', 'aria-pressed': String(on) }, on ? h('span', { class: 'sw', style: { background: CMP_COLORS[cmpState.picked.indexOf(i)] } }) : null, `${x.projectName} · ${fmtShort(x.startedAt)}`);
        b.addEventListener('click', () => { cmpState.picked = on ? cmpState.picked.filter((j) => j !== i) : [...cmpState.picked, i].slice(-3); draw(); });
        return b;
      }));
      const metrics = [
        ['Tool', (x) => (SOURCE[x.source] || {}).label], ['Started', (x) => fmtDateTime(x.startedAt)], ['Requests', (x) => x.metrics.requests, fmtInt],
        ['Tokens', (x) => x.metrics.tokens.total, fmtTok, true], ['Avg context / request', (x) => x.metrics.avgContext, fmtTok, true], ['Peak context', (x) => x.metrics.context.peak, fmtTok, true],
        ['Cache reuse', (x) => x.metrics.cacheHitRate, (v) => fmtPct(v)], ['Est. cost', (x) => (x.metrics.priced ? x.metrics.cost : null), fmtUsd, true],
        ['Output tokens', (x) => x.metrics.tokens.output, fmtTok], ['Tool calls / failed', (x) => `${fmtInt(x.metrics.tools.calls)} / ${fmtInt(x.metrics.tools.failures)}`],
        ['Compactions', (x) => x.metrics.compactions.total, fmtInt], ['Findings', (x) => x.findings.length, fmtInt],
      ];
      const n = Math.max(1, picked.length);
      const vs = h('div', { class: 'vs', style: { '--n': n } },
        h('div', { class: 'vs-row head', style: { '--n': n } }, h('span', { text: '' }), picked.map((x, k) => h('span', { style: { display: 'flex', gap: '8px', 'align-items': 'center' } }, h('span', { class: 'chip' }, h('span', { class: 'sw', style: { background: CMP_COLORS[k] } }), `${x.projectName} · ${fmtShort(x.startedAt)}`)))),
        metrics.map(([label, get, fmt, lowerIsLighter]) => {
          const vals = picked.map(get);
          const nums = vals.filter((v) => typeof v === 'number');
          const min = lowerIsLighter && nums.length > 1 ? Math.min(...nums) : null;
          return h('div', { class: 'vs-row', style: { '--n': n } }, h('span', { text: label }), vals.map((v) => h('span', { class: 'num' + (min != null && v === min ? ' low' : ''), text: fmt && typeof v === 'number' ? fmt(v) : v == null ? '–' : String(v) })));
        }));
      wrap.replaceChildren(
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Pick up to three sessions' }), h('span', { class: 'hint', text: `${picked.length} selected` })), pick),
        picked.length ? h('div', { class: 'bento gap-top' },
          h('section', { class: 'card fig span-7' }, h('div', { class: 'card-head' }, h('h2', { text: 'Context per request' }), h('span', { class: 'hint', text: 'Aligned by request number' })), legend(picked.map((x, k) => ({ label: `${x.projectName} · ${fmtShort(x.startedAt)}`, color: CMP_COLORS[k], shape: 'line' }))), overlayChart(picked, CMP_COLORS)),
          h('section', { class: 'card span-5' }, h('div', { class: 'card-head' }, h('h2', { text: 'Side by side' }), h('span', { class: 'hint', text: 'Lowest volume highlighted' })), vs),
          h('p', { class: 'note span-12', text: 'Lower totals are not proof of better efficiency: compare sessions that did similar work. Claude and OpenAI tokenizers differ.' })) : h('div', { class: 'card empty gap-top', text: 'Select sessions above.' }));
      enter(wrap.children);
    };
    const drawTable = () => {
      let rows, headers;
      if (cmpState.by === 'model') {
        const max = Math.max(1, ...R.byModel.map((m) => m.tokens));
        headers = ['Model', 'Sessions', 'Requests', 'Tokens', 'Avg context', 'Cache reuse', 'Output', 'Est. cost'];
        rows = R.byModel.map((m) => [h('span', { class: 'mono', text: m.key }), fmtInt(m.sessions), fmtInt(m.requests), barCell(m.tokens, max, fmtTok(m.tokens)), fmtTok(m.avgContext), fmtPct(m.cacheHitRate), fmtTok(m.output), m.priced ? fmtUsd(m.cost) : 'unpriced']);
      } else {
        const list = cmpState.by === 'project' ? R.byProject : R.bySource;
        const max = Math.max(1, ...list.map((m) => m.tokens));
        headers = [cmpState.by === 'project' ? 'Project' : 'Tool', 'Sessions', 'Tokens', 'Avg context', 'Cache reuse', 'Avg peak', 'Failure rate', 'Findings / session', 'Est. cost'];
        rows = list.map((p) => [cmpState.by === 'project' ? h('div', null, h('div', { class: 'cell-main', text: p.name }), h('div', { class: 'cell-sub mono trunc', text: p.key })) : sourceChip(p.key),
          fmtInt(p.sessions), barCell(p.tokens, max, fmtTok(p.tokens)), fmtTok(p.avgContext), fmtPct(p.cacheHitRate), meter(p.avgPeakPct), fmtPct(p.failureRate, 1), p.findingsPerSession.toFixed(1), fmtUsd(p.cost)]);
      }
      wrap.replaceChildren(h('section', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, headers.map((x, i) => h('th', { class: i ? 'n' : '', text: x })))),
        h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i ? 'n num' : '' }, c)))))))));
      enter(wrap.children);
    };
    const draw = () => (cmpState.by === 'sessions' ? drawSessions() : drawTable());
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Compare' }, [['sessions', 'Sessions'], ['model', 'Models'], ['project', 'Projects'], ['source', 'Tools']].map(([k, l]) => {
      const b = h('button', { type: 'button', 'aria-pressed': String(cmpState.by === k), text: l });
      b.addEventListener('click', () => { cmpState.by = k; seg.querySelectorAll('button').forEach((bb) => bb.setAttribute('aria-pressed', String(bb === b))); draw(); });
      return b;
    }));
    draw();
    return [pageHead('Compare', 'Compare sessions, models and projects', 'Raw token totals are not subscription quota, and an API list-price estimate is not a bill.', seg), wrap];
  }

  function pageMethod() {
    const th = R.methodology.thresholds;
    const thr = [
      ['Large-context load', `requests at ≥ ${fmtTok(th.largeContextTokens)} context process ≥ ${fmtPct(th.largeContextShare)} of prompt tokens (≥ ${th.largeContextMinRequests} requests); what-if replays compaction at ${fmtTok(th.replayWindow)}`],
      ['Bookkeeping turns', `≥ ${th.bookkeepingMin} turns and ≥ ${fmtPct(th.bookkeepingShare)} of main requests only polled, updated plans or answered a notification`],
      ['Context pressure', `peak ≥ ${fmtPct(th.contextPressurePct)} of window (high at ${fmtPct(th.contextCriticalPct)})`],
      ['Sudden context growth', `one step adds ≥ ${fmtTok(th.contextJumpTokens)} tokens`],
      ['Large tool output', `≥ ${fmtTok(th.largeOutputTokens)} est. tokens in one result`],
      ['Redundant reads', `≥ ${th.redundantReadsMin} re-reads, or a file read 3+ times, with no edit, outside change or compaction in between`],
      ['Duplicate calls', `≥ ${th.duplicateCallsMin} repeats of an identical successful call with no file changes in between`],
      ['Retry loops', `≥ ${th.blindRetryMin} identical retries after failure, or ${th.stuckFailuresMin}+ failures of the same operation`],
      ['High failure rate', `≥ ${fmtPct(th.failureRateMin)} of ≥ ${th.failureRateMinCalls} calls failed`],
      ['Cache rebuild', `gap > ${th.cacheTtlMs / 60000} min (60 min if 1-hour cache writes are seen) and most of the context re-cached`],
      ['Low cache reuse', `< ${fmtPct(th.lowCacheReuse)} cache reads over ≥ ${th.lowCacheReuseMinRequests} requests`],
      ['Inferred compaction', `context drops by > ${fmtPct(th.inferredCompactionDrop)} from ≥ ${fmtTok(th.inferredCompactionMinContext)} with no recorded compaction`],
    ];
    const src = R.sources;
    const list = (v) => (Array.isArray(v) ? v : []);
    const download = h('button', { class: 'btn primary', type: 'button' }, icon('download'), 'Download report JSON');
    download.addEventListener('click', () => { const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(R, null, 2)], { type: 'application/json' })), download: `session-doctor-${R.privacy}.json` }); document.body.append(a); a.click(); a.remove(); });
    const print = h('button', { class: 'btn', type: 'button', onclick: () => window.print() }, icon('print'), 'Print / save as PDF');
    return [
      pageHead('Method', 'How this report is made', 'Deterministic analysis of local log files. No AI model is called and nothing leaves your machine.', h('div', { class: 'filters', style: { margin: 0 } }, download, print)),
      h('div', { class: 'bento' },
        h('section', { class: 'card span-6' }, h('div', { class: 'card-head' }, h('h2', { text: 'Reading a finding' })),
          h('div', { class: 'stack', style: { gap: '12px' } }, ['measured', 'heuristic', 'mixed'].map((b) => h('div', { style: { display: 'flex', gap: '12px', 'align-items': 'baseline' } }, basisTag(b), h('span', { text: BASIS_HELP[b].split(': ')[1] })))),
          h('p', { class: 'note', text: 'Severity reflects likely impact on context and volume, not certainty. What-if numbers are simulations, never promised savings.' })),
        h('section', { class: 'card span-6' }, h('div', { class: 'card-head' }, h('h2', { text: 'Three different things' })),
          h('div', { class: 'stack', style: { gap: '10px' } },
            h('div', null, h('b', { text: 'Tokens' }), ' — measured from the logs. Volume of work the model processed.'),
            h('div', null, h('b', { text: 'API list-price estimate' }), ` — tokens × a dated price table (${R.pricing.asOf}). What the same traffic would cost on the API.`),
            h('div', null, h('b', { text: 'Subscription quota' }), ' — what Claude Pro/Max or ChatGPT plans meter. Not in these logs, so not shown.'))),
        h('section', { class: 'card span-12' }, h('div', { class: 'card-head' }, h('h2', { text: 'What is estimated' })),
          h('ul', { style: { margin: 0, 'padding-left': '18px', display: 'grid', gap: '6px' } },
            h('li', { text: R.methodology.tokenEstimate }),
            h('li', { text: 'Claude Code: context = input + cache read + cache write of each request. Codex: input tokens of each request (cached and cache-written included).' }),
            h('li', { text: 'Claude context windows come from the model table unless a larger context is observed; Codex reports its window in the log.' }),
            h('li', { text: 'Cache lifetimes are assumed (5 min default, 60 min when 1-hour cache writes appear).' }),
            h('li', { text: 'Bookkeeping turns are classified from the tools a request called (only wait/status/plan tools) or the input it answered (a background notification).' }))),
        h('section', { class: 'card span-12' }, h('div', { class: 'card-head' }, h('h2', { text: 'Thresholds' }), h('span', { class: 'hint', text: 'Defaults in src/analyze.js' })),
          h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, thr.map(([k, v]) => h('tr', null, h('td', { class: 'cell-main', style: { width: '220px' }, text: k }), h('td', { text: v }))))))),
        h('section', { class: 'card span-12' }, h('div', { class: 'card-head' }, h('h2', { text: 'Prices used' }), h('span', { class: 'hint', text: `USD per 1M tokens · table as of ${R.pricing.asOf} · override with --pricing` })),
          h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['Model in logs', 'Matched', 'Input', 'Cache read', 'Cache write 5m', 'Cache write 1h', 'Output', 'Window'].map((x, i) => h('th', { class: i > 1 ? 'n' : '', text: x })))),
            h('tbody', null, R.pricing.rows.map((p) => h('tr', null, h('td', null, h('span', { class: 'mono', text: p.model })), h('td', null, p.matched ? h('span', { class: 'mono cell-sub', text: p.matched + (p.custom ? ' (custom)' : '') }) : h('span', { class: 'sev medium', text: 'no price' })),
              ...[p.input, p.cacheRead, p.cacheWrite5m, p.cacheWrite1h, p.output].map((v) => h('td', { class: 'n num', text: v == null ? '–' : '$' + v })), h('td', { class: 'n num', text: p.window ? fmtTok(p.window) : '–' }))))))),
        h('section', { class: 'card span-6' }, h('div', { class: 'card-head' }, h('h2', { text: 'Sources' })),
          h('dl', { class: 'facts' }, [['Files scanned', src.scanned], ['Claude Code files parsed', src.parsed['claude-code']], ['Codex files parsed', src.parsed.codex], ['Lines read', src.lines], ['Malformed lines skipped', src.malformed],
            ['Unsupported files', Array.isArray(src.unsupported) ? src.unsupported.length : src.unsupported], ['Empty files', src.empty], ['Older than --since', src.skippedOld]].map(([k, v]) => [h('dt', { text: k }), h('dd', { class: 'num', text: fmtInt(v) })])),
          list(src.unsupported).length ? h('details', { class: 'table-view' }, h('summary', { text: 'Unsupported files' }), h('div', { class: 'mono cell-sub', style: { 'white-space': 'pre-wrap', 'word-break': 'break-all', 'margin-top': '8px' }, text: list(src.unsupported).join('\n') })) : null),
        h('section', { class: 'card span-6' }, h('div', { class: 'card-head' }, h('h2', { text: 'Privacy' }), h('span', { class: 'badge' + (R.privacy === 'share' ? ' share' : ''), text: R.privacy === 'share' ? 'share-safe' : 'local' })),
          h('ul', { style: { margin: 0, 'padding-left': '18px', display: 'grid', gap: '6px' } },
            h('li', { text: 'Never included: prompts, responses, thinking, tool output, file contents, patch bodies.' }),
            R.privacy === 'share' ? h('li', { text: 'Share-safe mode: file paths, projects, branches, session ids and MCP server names are replaced by random per-report pseudonyms; commands are reduced to the program name.' })
              : h('li', { text: 'Local mode: file paths (home folder shown as ~) and shell commands are shown after secret scrubbing. Re-run with --share before sending this report to anyone.' }),
            h('li', { text: 'This page makes no network requests (enforced by its Content-Security-Policy) and has no telemetry.' })))),
    ];
  }

  // ------------------------------------------------------------ chrome, router
  const PAGES = [['overview', 'Overview'], ['sessions', 'Sessions'], ['findings', 'Findings'], ['compare', 'Compare'], ['method', 'Method']];
  function buildNav() {
    const counts = { sessions: { v: R.sessions.length }, findings: { v: R.totals.findings, alert: R.totals.high > 0 } };
    const items = (withCounts) => PAGES.map(([k, l], i) => h('a', { href: '#/' + k, 'data-route': k }, h('span', { class: 'ix', text: String(i + 1).padStart(2, '0') }), icon(k), h('span', { text: l }), withCounts && counts[k] ? h('span', { class: 'count' + (counts[k].alert ? ' alert' : ''), text: String(counts[k].v) }) : h('span')));
    document.querySelector('.nav').replaceChildren(...items(true));
    document.querySelector('.bottomnav').replaceChildren(...items(false));
    const sc = document.getElementById('scope');
    sc.replaceChildren(h('div', { class: 'row' }, h('span', { text: 'Sessions' }), h('b', { text: String(R.totals.sessions) })),
      ...Object.entries(R.scope.bySource).map(([k, v]) => h('div', { class: 'row' }, h('span', { text: (SOURCE[k] || {}).label || k }), h('b', { text: String(v) }))),
      R.scope.firstTs ? h('div', { style: { 'margin-top': '4px' }, text: `${fmtShort(R.scope.firstTs)} – ${fmtDate(R.scope.lastTs)}` }) : null);
  }
  let rendered = false;
  function render() {
    const swap = () => {
      observers.forEach((o) => o.disconnect());
      observers = [];
      hideTip();
      const parts = location.hash.replace(/^#\/?/, '').split('/');
      const name = parts[0] || 'overview';
      const fns = { overview: pageOverview, sessions: pageSessions, session: pageSession, findings: pageFindings, compare: pageCompare, method: pageMethod };
      const fn = fns[name] || pageOverview;
      const nodes = [masthead(), ...[].concat(fn(parts[1])).filter(Boolean)];
      main.replaceChildren(...nodes);
      const active = name === 'session' ? 'sessions' : fns[name] ? name : 'overview';
      document.querySelectorAll('[data-route]').forEach((a) => (a.dataset.route === active ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
      if (!(name === 'findings' && parts[1])) window.scrollTo(0, 0);
      const sess = name === 'session' && R.sessions[Number(parts[1])];
      document.title = (sess ? sess.projectName + ' · ' : '') + 'Session Doctor';
      enter([...main.querySelectorAll(':scope > *:not(.masthead), .bento > *, .vitals > *')]);
    };
    // Page changes cross-fade through the View Transitions API where available.
    if (rendered && !reduced && document.startViewTransition) {
      const root = document.documentElement;
      root.classList.add('vt-page');
      const vt = document.startViewTransition(swap);
      vt.finished.finally(() => root.classList.remove('vt-page'));
    } else swap();
    rendered = true;
  }
  function initTheme() {
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    let stored = null;
    try { stored = localStorage.getItem('sd-theme'); } catch { /* storage can be blocked on file:// */ }
    const forced = new URLSearchParams(location.search).get('theme');
    if (forced === 'dark' || forced === 'light') stored = forced;
    const buttons = [document.getElementById('theme-toggle'), document.getElementById('theme-toggle-m')];
    const apply = (t) => {
      root.dataset.theme = t; root.classList.toggle('prefers-dark', mq.matches);
      const dark = t === 'dark' || (t === 'auto' && mq.matches);
      buttons.forEach((b) => { b.replaceChildren(icon(dark ? 'sun' : 'moon')); b.title = dark ? 'Switch to paper (light) theme' : 'Switch to ink (dark) theme'; });
    };
    apply(stored || 'auto');
    mq.addEventListener('change', () => apply(root.dataset.theme));
    const toggle = (e) => {
      const dark = root.dataset.theme === 'dark' || (root.dataset.theme === 'auto' && mq.matches);
      const next = dark ? 'light' : 'dark';
      const doIt = () => { apply(next); try { localStorage.setItem('sd-theme', next); } catch { /* ignore */ } };
      if (!document.startViewTransition || reduced) return doIt();
      const x = e.clientX || window.innerWidth - 40, y = e.clientY || 40;
      const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      document.startViewTransition(doIt).ready.then(() => {
        document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] }, { duration: 520, easing: EASE, pseudoElement: '::view-transition-new(root)' });
      }).catch(() => {});
    };
    document.getElementById('theme-toggle').addEventListener('click', toggle);
    document.getElementById('theme-toggle-m').addEventListener('click', toggle);
  }

  const badge = document.getElementById('privacy-badge');
  badge.textContent = R.privacy === 'share' ? 'Share-safe' : R.demo ? 'Demo' : 'Local';
  badge.className = 'badge' + (R.privacy === 'share' ? ' share' : '') + (R.demo ? ' demo' : '');
  badge.title = R.privacy === 'share' ? 'Paths, projects and commands are pseudonymised.' : 'Contains file paths and scrubbed commands. Use --share for a report you send to others.';
  document.getElementById('version').textContent = 'v' + R.tool.version;
  document.getElementById('generated').textContent = 'Generated ' + new Date(R.generatedAt).toLocaleString('en-US');
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) {
      if (!location.hash.startsWith('#/sessions')) go('#/sessions');
      setTimeout(() => { const el = document.getElementById('session-search'); if (el) el.focus(); }, 30);
      e.preventDefault();
    }
  });
  initTheme();
  buildNav();
  window.addEventListener('hashchange', render);
  render();
})();
