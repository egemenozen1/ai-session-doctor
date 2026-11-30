// Renders the self-contained HTML dashboard: one file, no network requests,
// strict Content-Security-Policy, data embedded as inert JSON.
// The script and fonts come pre-built from src/ui/dist (npm run build:ui).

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
  const read = (...p) => readFileSync(join(UI, ...p), 'utf8');
  const template = read('template.html');
  const css = read('dist', 'fonts.css') + read('app.css');
  const js = read('dist', 'app.js');
  // License texts of the bundled code and fonts travel with every report, inside an HTML comment.
  const notices = read('dist', 'NOTICES.txt').replace(/--+>/g, '- ->').replace(/<!--/g, '< !--');
  const parts = {
    '/*__CSS__*/': css.replace(/<\/style/gi, '<\\/style'),
    '/*__JS__*/': js.replace(/<\/script/gi, '<\\/script'),
    '__DATA__': safeJson(report),
    '__TITLE__': report.demo ? 'Session Doctor — demo report' : 'Session Doctor report',
    '__NOTICES__': notices,
  };
  return template.replace(/\/\*__CSS__\*\/|\/\*__JS__\*\/|__DATA__|__TITLE__|__NOTICES__/g, (m) => parts[m]);
}
