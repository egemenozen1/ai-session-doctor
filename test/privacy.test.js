// Privacy behaviour of exported reports (HTML and JSON), in both modes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/index.js';
import { renderHtml } from '../src/html.js';
import { Redactor, scrubSecrets } from '../src/privacy.js';
import { loadSessions } from '../src/load.js';
import { claude, claudeCall, tmpDir, writeJsonl } from './helpers.js';

const NEVER = ['PRIVATE-PROMPT-MARKER', 'TOOL-OUTPUT-MARKER', 'sk-test-FAKE', 'Assistant reasoning text', 'PRIVATE file body', 'PRIVATE old', 'gAAAA-synthetic', 'PRIVATE diff snippet', 'background agent finished'];

for (const mode of ['local', 'share']) {
  test(`${mode} report never contains prompts, outputs, thinking or secrets`, async () => {
    const { report } = await analyze({ demo: true, privacy: mode });
    const json = JSON.stringify(report);
    const html = renderHtml(report);
    for (const needle of NEVER) {
      assert.ok(!json.includes(needle), `JSON leaks ${needle}`);
      assert.ok(!html.includes(needle), `HTML leaks ${needle}`);
    }
  });
}

test('local report shows useful paths with the home folder collapsed', async () => {
  const { report } = await analyze({ demo: true, privacy: 'local', home: '/home/dev' });
  const json = JSON.stringify(report);
  assert.ok(json.includes('src/components/Checkout.tsx'), 'project-relative paths are kept locally');
  assert.ok(json.includes('~/projects/acme-web'));
  assert.ok(!json.includes('/home/dev/'), 'home folder is collapsed to ~');
  assert.ok(!json.includes('Users/dev'), 'Windows home folder is collapsed too');
  assert.ok(json.includes('[REDACTED]'), 'the fake bearer token is visibly redacted');
});

test('share report pseudonymises paths, projects, branches, ids and commands', async () => {
  const { report } = await analyze({ demo: true, privacy: 'share' });
  const json = JSON.stringify(report);
  for (const needle of ['acme-web', 'billing-api', 'docs-site', 'data-pipeline', 'Checkout.tsx', 'package-lock', 'feature/checkout', 'fix/invoices', '/home/dev', 'Users', 'a1f0c2d4', 'docs.example.test', 'npm test --', 'rollout-', '.jsonl', 'createInvoice', 'useCart']) {
    assert.ok(!json.includes(needle), `share report leaks ${needle}`);
  }
  assert.match(json, /project-[0-9a-f]{6}/);
  assert.match(json, /file-[0-9a-f]{6}\.tsx/);
  assert.equal(report.privacy, 'share');
  assert.ok(report.sessions.every((s) => s.files.length === 0 && s.branch === null));
});

test('share pseudonyms are not stable across reports (random salt)', async () => {
  const a = new Redactor({ mode: 'share' }).path('/x/secret-project/a.ts');
  const b = new Redactor({ mode: 'share' }).path('/x/secret-project/a.ts');
  assert.notEqual(a, b);
  const r = new Redactor({ mode: 'share', salt: 's' });
  assert.equal(r.path('/x/a.ts'), r.path('/X/A.ts'), 'consistent within one report');
});

test('scrubSecrets removes short positional and header secrets', () => {
  const cases = [
    ['mysql -u root -pS3cr3t mydb', 'S3cr3t'],
    ["mysqldump -h db -p'hunter 2' mydb", 'hunter'],
    ['mariadb -u app -p"pa ss" -e "select 1"', 'pa ss'],
    ['mysqladmin -uroot -pXYZ status', 'XYZ'],
    ['sshpass -p hunter2 ssh me@host', 'hunter2'],
    ['PGPASSWORD=x1y2 psql -h db', 'x1y2'],
    ['curl --password=abc123 https://example.test', 'abc123'],
    ['curl -H "Authorization: Bearer abc" https://example.test', 'abc'],
    ['redis-cli -h cache -a hunter3 ping', 'hunter3'],
  ];
  for (const [input, secret] of cases) assert.ok(!scrubSecrets(input).includes(secret), `${input} -> ${scrubSecrets(input)}`);
  for (const ok of ['mysql -u root mydb', 'mysql --protocol=tcp -h db', 'mkdir -p /tmp/x', 'ls -p src', 'sshpass -e ssh me@host']) assert.equal(scrubSecrets(ok), ok);
});

test('scrubSecrets removes common credential shapes', () => {
  const cases = [
    ['curl -H "Authorization: Bearer abcdefghijklmnop1234"', 'abcdefghijklmnop1234'],
    ['export OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuv', 'sk-proj-abcdefghijklmnopqrstuv'],
    ['ANTHROPIC_API_KEY=sk-ant-api03-xyzxyzxyzxyz claude', 'sk-ant-api03-xyzxyzxyzxyz'],
    ['git clone https://user:hunter2@github.com/a/b', 'hunter2'],
    ['gh auth login --with-token ghp_abcdefghijklmnopqrstuvwxyz0123', 'ghp_abcdefghijklmnopqrstuvwxyz0123'],
    ['aws configure set aws_access_key_id AKIAABCDEFGHIJKLMNOP', 'AKIAABCDEFGHIJKLMNOP'],
    ['mysql --password=s3cr3t -u root', 's3cr3t'],
    ['git config user.email jane.doe@example.com', 'jane.doe@example.com'],
    ['PGPASSWORD=topsecret psql', 'topsecret'],
    ['echo eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'eyJhbGciOiJIUzI1NiJ9'],
  ];
  for (const [input, secret] of cases) assert.ok(!scrubSecrets(input).includes(secret), `${input} -> ${scrubSecrets(input)}`);
  assert.equal(scrubSecrets('npm run build --workspace web'), 'npm run build --workspace web', 'ordinary commands are untouched');
  assert.equal(scrubSecrets('mkdir -p src/components'), 'mkdir -p src/components');
});

test('HTML is inert: CSP, no remote resources, log text cannot inject markup', async () => {
  const dir = tmpDir();
  const evil = '/home/u/proj/</script><img src=x onerror=alert(1)>.ts';
  const c = claude('evil', '/home/u/proj"><svg onload=alert(1)>');
  writeJsonl(dir, 'p/evil.jsonl', [c.prompt(0), ...claudeCall(c, 1, 'a', 'Read', { file_path: evil }), ...claudeCall(c, 3, 'b', 'Read', { file_path: evil }), ...claudeCall(c, 5, 'c', 'Read', { file_path: evil })]);
  const { report } = await analyze({ paths: [dir], privacy: 'local' });
  const html = renderHtml(report);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.ok(!/<script[^>]+src=/i.test(html), 'no external scripts');
  assert.ok(!/<link[^>]+rel="stylesheet"/i.test(html), 'no external styles');
  // License texts of bundled code/fonts sit in one trailing HTML comment; they may name URLs but load nothing.
  const notices = html.match(/<!--\n([\s\S]*?)\n-->\n<\/body>/);
  assert.ok(notices && /Motion/.test(notices[1]) && /Open Font License/.test(notices[1]), 'third-party notices are included');
  const code = html.replace(/<script id="report-data"[\s\S]*?<\/script>/, '').replace(notices[0], '</body>');
  assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(code), 'no URLs outside the data block and the license notices');
  for (const api of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'EventSource', 'import(', 'new Worker', 'serviceWorker']) assert.ok(!code.includes(api), `bundle uses no network API: ${api}`);
  assert.match(html, /font-src data:;/, 'fonts only from embedded data URIs');
  assert.ok(!/url\((?!data:|#)/.test(html.match(/<style>([\s\S]*?)<\/style>/)[1]), 'CSS loads nothing external');
  assert.ok(!html.includes('<img src=x'), 'markup from logs is escaped');
  assert.ok(!html.includes('<svg onload'), 'markup from logs is escaped');
  assert.equal(html.match(/<\/script>/g).length, 2, 'only the two real script blocks close');
});

test('bundled UI assets are present (rebuild with npm run build:ui; CI checks they are current)', async () => {
  const { readFileSync, statSync } = await import('node:fs');
  const ui = new URL('../src/ui/', import.meta.url);
  for (const f of ['dist/app.js', 'dist/fonts.css', 'dist/NOTICES.txt']) assert.ok(statSync(new URL(f, ui)).size > 1000, f);
  assert.ok(!/\.innerHTML\s*=/.test(readFileSync(new URL('dist/app.js', ui), 'utf8')), 'no innerHTML assignments in the bundle');
});

test('parsers do not keep content even before redaction', async () => {
  const { DEMO_DIR } = await import('../src/index.js');
  const { sessions } = await loadSessions({ paths: [DEMO_DIR] });
  const raw = JSON.stringify(sessions);
  for (const needle of ['PRIVATE-PROMPT-MARKER', 'TOOL-OUTPUT-MARKER', 'Assistant reasoning text', 'PRIVATE file body', 'PRIVATE old']) assert.ok(!raw.includes(needle), needle);
});
