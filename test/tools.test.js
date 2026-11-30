import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeShell, classifyError, classifyClaudeTool, classifyCodexTool, normalizePath, unwrapCommand } from '../src/tools.js';

test('normalizePath resolves relative paths, dots and Windows separators', () => {
  assert.equal(normalizePath('src/../lib/a.ts', '/home/u/p'), '/home/u/p/lib/a.ts');
  assert.equal(normalizePath('C:\\Users\\u\\p\\a.ts'), 'c:/Users/u/p/a.ts');
  assert.equal(normalizePath('./x.py', 'C:\\w'), 'c:/w/x.py');
});

test('unwrapCommand handles bash -lc and plain argv', () => {
  assert.equal(unwrapCommand(['bash', '-lc', 'ls -la']), 'ls -la');
  assert.equal(unwrapCommand(['powershell.exe', '-Command', 'Get-ChildItem']), 'Get-ChildItem');
  assert.equal(unwrapCommand(['git', 'status']), 'git status');
});

test('shell reads keep their range so sequential chunks are not duplicates', () => {
  const a = analyzeShell("sed -n '1,200p' src/etl.py", '/w');
  const b = analyzeShell("sed -n '200,400p' src/etl.py", '/w');
  assert.equal(a.kind, 'read');
  assert.deepEqual(a.reads, [{ path: '/w/src/etl.py', range: 'sed -n 1,200p' }]);
  assert.notEqual(a.reads[0].range, b.reads[0].range);
  assert.deepEqual(analyzeShell('cat README.md', '/w').reads, [{ path: '/w/README.md', range: '' }]);
  assert.equal(analyzeShell('head -n 50 a.txt', '/w').reads[0].range, 'head -n 50');
  assert.equal(analyzeShell('cd sub && cat a.txt', '/w').reads[0].path, '/w/sub/a.txt');
  assert.equal(analyzeShell('Get-Content notes.md', 'C:/w').reads[0].path, 'c:/w/notes.md');
});

test('shell writes and mutations are detected', () => {
  assert.deepEqual(analyzeShell("sed -i 's/a/b/' src/x.py", '/w').writes, ['/w/src/x.py']);
  assert.deepEqual(analyzeShell('echo hi > out.txt', '/w').writes, ['/w/out.txt']);
  assert.equal(analyzeShell('npm test 2>&1 > /dev/null', '/w').writes.length, 0);
  assert.equal(analyzeShell('git checkout -- .', '/w').mutates, true);
  assert.equal(analyzeShell('prettier --write src', '/w').mutates, true);
  const p = analyzeShell("apply_patch <<'EOF'\n*** Begin Patch\n*** Update File: a.py\n*** Add File: b.py\n*** End Patch\nEOF", '/w');
  assert.equal(p.kind, 'edit');
  assert.deepEqual(p.writes, ['/w/a.py', '/w/b.py']);
});

test('search and generic commands', () => {
  assert.equal(analyzeShell('rg -n "def load" src', '/w').kind, 'search');
  assert.equal(analyzeShell('npm test', '/w').kind, 'shell');
  assert.equal(analyzeShell('cat a.txt | grep foo', '/w').kind, 'read');
  assert.equal(analyzeShell('cat a.txt && npm test', '/w').kind, 'shell');
});

test('classifyError recognises the common classes', () => {
  assert.equal(classifyError("The user doesn't want to proceed with this tool use."), 'rejected');
  assert.equal(classifyError('<tool_use_error>String to replace not found in file.</tool_use_error>'), 'edit-mismatch');
  assert.equal(classifyError('apply_patch verification failed: Failed to find expected lines'), 'edit-mismatch');
  assert.equal(classifyError('File has not been read yet. Read it first before writing to it.'), 'not-read');
  assert.equal(classifyError("'pnpm' is not recognized as an internal or external command"), 'command-not-found');
  assert.equal(classifyError('ENOENT: no such file or directory'), 'not-found');
  assert.equal(classifyError('Command timed out after 2m'), 'timeout');
  assert.equal(classifyError('Exit code 1'), 'error');
});

test('Claude and Codex tool classification', () => {
  assert.equal(classifyClaudeTool('Read', { file_path: '/a/b.ts', offset: 10, limit: 20 }).target.range, 'lines 10+20');
  assert.equal(classifyClaudeTool('MultiEdit', { file_path: '/a/b.ts' }).kind, 'edit');
  assert.equal(classifyClaudeTool('mcp__github__get_issue', {}).kind, 'mcp');
  assert.equal(classifyClaudeTool('TodoWrite', {}).kind, 'meta');
  assert.equal(classifyCodexTool('shell', JSON.stringify({ command: ['bash', '-lc', "sed -n '1,9p' a.py"], workdir: '/w' })).kind, 'read');
  assert.equal(classifyCodexTool('shell_command', { command: 'cat a.py', workdir: '/w' }).target.path, '/w/a.py');
  assert.deepEqual(classifyCodexTool('apply_patch', '*** Begin Patch\n*** Update File: x.py\n*** End Patch', '/w').writes, ['/w/x.py']);
});
