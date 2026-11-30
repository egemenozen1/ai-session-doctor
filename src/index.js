// Programmatic API: analyse logs and build a sanitised report object.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeAll } from './analyze.js';
import { defaultLocations, loadSessions } from './load.js';
import { PriceBook } from './pricing.js';
import { Redactor } from './privacy.js';
import { buildReport } from './report.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
export const DEMO_DIR = join(ROOT, 'examples');

/**
 * @param {object} o
 * @param {string[]} [o.paths]   explicit files/directories; default: local Claude Code + Codex log folders
 * @param {boolean} [o.demo]     analyse the bundled synthetic sessions
 * @param {number|null} [o.since]
 * @param {string|null} [o.project]
 * @param {'local'|'share'} [o.privacy]
 * @param {object|null} [o.pricing]  parsed pricing override JSON
 */
export async function analyze(o = {}) {
  const paths = o.demo ? [DEMO_DIR] : o.paths && o.paths.length ? o.paths : defaultLocations().map((l) => l.dir);
  const prices = o.pricing ? PriceBook.fromJSON(o.pricing) : new PriceBook();
  const { sessions, sources } = await loadSessions({ paths, since: o.since ?? null, project: o.project ?? null });
  const result = analyzeAll(sessions, prices);
  const redactor = new Redactor({ mode: o.privacy || 'local', ...(o.home !== undefined ? { home: o.home } : {}), ...(o.salt ? { salt: o.salt } : {}) });
  const report = buildReport(result, {
    redactor, prices, sources, version: VERSION, now: o.now,
    options: { demo: !!o.demo, since: o.sinceLabel ?? null, project: o.project ?? null, maxDetail: o.maxDetail },
  });
  return { report, result, sources };
}

export { analyzeAll, loadSessions, PriceBook, Redactor, buildReport };
