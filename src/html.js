// Renders the self-contained HTML dashboard: one file, no network requests,
// strict Content-Security-Policy, data embedded as inert JSON.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = join(dirname(fileURLToPath(import.meta.url)), 'ui');

export function safeJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
  // The payload sits in a <script type="application/json"> block and is read
  // with JSON.parse, so escaping <, > and & is sufficient to keep it inert.
}

export function renderHtml(report) {
  const template = readFileSync(join(UI, 'template.html'), 'utf8');
  const css = readFileSync(join(UI, 'app.css'), 'utf8');
  const js = readFileSync(join(UI, 'app.js'), 'utf8');
  const parts = {
    '/*__CSS__*/': css,
    '/*__JS__*/': js.replace(/<\/script/gi, '<\\/script'),
    '__DATA__': safeJson(report),
    '__TITLE__': report.demo ? 'Session Doctor — demo report' : 'Session Doctor report',
  };
  return template.replace(/\/\*__CSS__\*\/|\/\*__JS__\*\/|__DATA__|__TITLE__/g, (m) => parts[m]);
}
