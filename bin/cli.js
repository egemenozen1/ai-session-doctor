#!/usr/bin/env node
// ai-session-doctor CLI. Local-only: reads log files, writes report files.
// It makes no network requests.

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { renderHtml } from '../src/html.js';
import { VERSION, analyze } from '../src/index.js';
import { defaultLocations, parseSince } from '../src/load.js';
import { printSummary } from '../src/terminal.js';

const HELP = `ai-session-doctor ${VERSION}
Local diagnostics for Claude Code and Codex sessions.

Usage
  ai-session-doctor [options] [path ...]

  With no path, reads the default log folders:
${defaultLocations().map((l) => `    ${l.tool.padEnd(12)} ${l.dir}`).join('\n')}

Options
  --demo               Analyse the bundled synthetic example sessions
  --since <when>       Only sessions active since 7d, 12h, 2w or a date (2026-11-01)
  --project <text>     Only sessions whose project path contains <text>
  --out <file>         HTML report path (default: session-doctor-report.html)
  --json <file>        Also write the report as JSON
  --no-html            Do not write the HTML report
  --share              Share-safe report: pseudonymise paths, projects, branches,
                       session ids and commands
  --pricing <file>     Price table override (JSON, USD per 1M tokens)
  --max-detail <n>     Sessions with full timelines in the HTML (default 150)
  --open               Open the HTML report in your browser
  --quiet              No terminal summary
  -h, --help           Show help
  -v, --version        Show version

Privacy: prompts, responses and tool output are never written to reports.
Costs are API list-price estimates, not your bill or subscription quota.`;

function fail(msg, code = 1) {
  console.error(`ai-session-doctor: ${msg}`);
  process.exit(code);
}

function openFile(file) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', file] : [file];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).unref(); } catch { /* best effort */ }
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        demo: { type: 'boolean' },
        since: { type: 'string' },
        project: { type: 'string' },
        out: { type: 'string' },
        json: { type: 'string' },
        'no-html': { type: 'boolean' },
        share: { type: 'boolean' },
        pricing: { type: 'string' },
        'max-detail': { type: 'string' },
        open: { type: 'boolean' },
        quiet: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (err) {
    fail(`${err.message}\nRun with --help for usage.`);
  }
  const v = parsed.values;
  if (v.help) { console.log(HELP); return; }
  if (v.version) { console.log(VERSION); return; }

  let since = null;
  try { since = parseSince(v.since); } catch (err) { fail(err.message); }
  let pricing = null;
  if (v.pricing) {
    try { pricing = JSON.parse(readFileSync(resolve(v.pricing), 'utf8')); } catch (err) { fail(`Cannot read pricing file: ${err.message}`); }
  }
  const maxDetail = v['max-detail'] != null ? Number(v['max-detail']) : undefined;
  if (maxDetail != null && !(maxDetail >= 0)) fail('--max-detail must be a non-negative number');

  let res;
  try {
    res = await analyze({ paths: parsed.positionals, demo: !!v.demo, since, sinceLabel: v.since ?? null, project: v.project ?? null, privacy: v.share ? 'share' : 'local', pricing, maxDetail });
  } catch (err) {
    fail(err.message);
  }
  const { report } = res;

  if (!report.sessions.length) {
    const s = report.sources;
    console.error('No sessions found.');
    console.error(`Scanned ${s.scanned} file(s); ${Array.isArray(s.unsupported) ? s.unsupported.length : s.unsupported} unsupported, ${s.empty} empty${s.skippedOld ? `, ${s.skippedOld} older than --since` : ''}.`);
    if (!parsed.positionals.length && !v.demo) console.error('Pass a log file or folder, or try --demo.');
    process.exit(2);
  }

  const outputs = [];
  if (!v['no-html']) {
    const file = resolve(v.out || (v.demo ? 'session-doctor-demo.html' : 'session-doctor-report.html'));
    writeFileSync(file, renderHtml(report), 'utf8');
    outputs.push(`HTML report: ${file}`);
    if (v.open) openFile(file);
  }
  if (v.json) {
    const file = resolve(v.json);
    writeFileSync(file, JSON.stringify(report, null, 2), 'utf8');
    outputs.push(`JSON report: ${file}`);
  }
  if (!v.quiet) printSummary(report, { outputs });
}

main();
