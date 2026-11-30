#!/usr/bin/env node
// Renders README screenshots of the demo report with a locally installed
// Chromium-based browser in headless mode. Dev-only; no dependencies.
//   node scripts/screenshots.js [path-to-browser]

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs', 'screenshots');
const REPORT = join(ROOT, 'session-doctor-demo.html');

const candidates = [
  process.argv[2],
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const browser = candidates.find((p) => existsSync(p));
if (!browser) { console.error('No Chromium-based browser found. Pass its path as an argument.'); process.exit(1); }

execFileSync(process.execPath, [join(ROOT, 'bin', 'cli.js'), '--demo', '--quiet', '--out', REPORT], { stdio: 'inherit' });
mkdirSync(OUT, { recursive: true });

const shots = [
  ['overview-dark', '?theme=dark#/overview', 1440, 1480],
  ['overview-light', '?theme=light#/overview', 1440, 1480],
  ['session-dark', '?theme=dark#/session/SESSION', 1440, 2350],
  ['findings-dark', '?theme=dark#/findings', 1440, 1500],
  ['compare-light', '?theme=light#/compare', 1440, 760],
];
// The richest demo session is the long acme-web one; find its index.
import(pathToFileURL(join(ROOT, 'src', 'index.js'))).then(async ({ analyze }) => {
  const { report } = await analyze({ demo: true });
  const idx = report.sessions.findIndex((x) => x.findings.length === Math.max(...report.sessions.map((s) => s.findings.length)));
  for (const [name, suffix, w, h] of shots) {
    const url = pathToFileURL(REPORT).href + suffix.replace('SESSION', String(idx));
    const file = join(OUT, name + '.png');
    execFileSync(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${w},${h}`, `--screenshot=${file}`, '--virtual-time-budget=3000', url], { stdio: 'ignore' });
    console.log('wrote', file);
  }
});
