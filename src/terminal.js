// Concise terminal summary printed after a run.

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const dim = c('2');
const bold = c('1');
const red = c('31');
const yellow = c('33');
const green = c('32');
const cyan = c('36');

export const fmtTokens = (n) => (n == null ? '–' : n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n)));
export const fmtUsd = (n) => (n == null ? '–' : n >= 100 ? '$' + Math.round(n).toLocaleString('en-US') : '$' + n.toFixed(2));
const pct = (x) => (x == null ? '–' : Math.round(x * 100) + '%');

export function printSummary(report, { out = console.log, outputs = [] } = {}) {
  const t = report.totals;
  out('');
  out(bold('Session Doctor') + dim(`  ${report.privacy === 'share' ? 'share-safe report' : 'local report'}${report.demo ? ' · synthetic demo data' : ''}`));
  const src = Object.entries(report.scope.bySource).map(([k, v]) => `${v} ${k}`).join(', ');
  out(dim(`${t.sessions} session(s) (${src || 'none'}), ${report.sources.parsed['claude-code'] + report.sources.parsed.codex} log file(s) parsed`));
  out('');
  out(`  Tokens        ${bold(fmtTokens(t.tokens.total))}  ${dim(`input ${fmtTokens(t.tokens.input)} · cache read ${fmtTokens(t.tokens.cacheRead)} · cache write ${fmtTokens(t.tokens.cacheWrite)} · output ${fmtTokens(t.tokens.output)}`)}`);
  out(`  Cache reuse   ${bold(pct(t.cacheHitRate))}  ${dim('of prompt tokens served from cache')}`);
  out(`  API list-price estimate ${bold(fmtUsd(t.cost))}${t.unpricedTokens ? dim(`  (+${fmtTokens(t.unpricedTokens)} tokens on unpriced models)`) : ''}`);
  out(dim('  Estimate only: not your bill and not subscription quota.'));
  out('');

  const sev = (s) => (s === 'high' ? red('● high  ') : s === 'medium' ? yellow('● medium') : cyan('● low   '));
  if (report.rules.length) {
    out(bold('Findings across sessions'));
    for (const r of report.rules.slice(0, 8)) {
      const worst = r.high ? 'high' : r.medium ? 'medium' : 'low';
      out(`  ${sev(worst)}  ${r.title}  ${dim(`${r.sessions} session(s) · ${r.basis}`)}`);
    }
  } else {
    out(green('No findings. Sessions look healthy against the current thresholds.'));
  }
  out('');
  const top = [...report.sessions].sort((a, b) => b.metrics.tokens.total - a.metrics.tokens.total).slice(0, 5);
  if (top.length) {
    out(bold('Largest sessions'));
    for (const s of top) {
      const d = s.startedAt ? new Date(s.startedAt).toISOString().slice(0, 16).replace('T', ' ') : '–';
      out(`  ${dim(d)}  ${s.projectName.padEnd(22).slice(0, 22)} ${fmtTokens(s.metrics.tokens.total).padStart(7)}  peak ctx ${pct(s.metrics.context.peakPct).padStart(4)}  ${s.findings.length} finding(s)`);
    }
    out('');
  }
  if (report.sources.unsupported.length || report.sources.malformed) {
    const n = Array.isArray(report.sources.unsupported) ? report.sources.unsupported.length : report.sources.unsupported;
    out(yellow(`  ${n} file(s) in an unsupported format, ${report.sources.malformed} malformed line(s) skipped.`));
  }
  for (const o of outputs) out(`  ${green('→')} ${o}`);
  out('');
}
