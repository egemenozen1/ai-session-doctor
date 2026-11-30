// Tool-call classification shared by the Claude Code and Codex parsers.
// Everything here is deterministic string analysis; nothing is executed.

export const KINDS = ['read', 'edit', 'shell', 'search', 'agent', 'web', 'mcp', 'meta', 'other'];

// ---------------------------------------------------------------- paths

export function normalizePath(p, cwd) {
  if (!p || typeof p !== 'string') return null;
  let s = p.trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/');
  if (!s) return null;
  const isAbs = /^[a-zA-Z]:\//.test(s) || s.startsWith('/') || s.startsWith('~/');
  if (!isAbs && cwd) s = cwd.replace(/\\/g, '/').replace(/\/+$/, '') + '/' + s;
  const drive = /^[a-zA-Z]:/.test(s) ? s.slice(0, 2).toLowerCase() : '';
  const rest = drive ? s.slice(2) : s;
  const out = [];
  for (const part of rest.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  const lead = rest.startsWith('~/') ? '' : '/';
  return drive + lead + out.join('/');
}

// ---------------------------------------------------------------- errors

/** Classify a failed tool result from its text. Only the class is kept. */
export function classifyError(text) {
  const t = String(text || '').toLowerCase().slice(0, 4000);
  if (/doesn't want to proceed|tool use was rejected|user rejected|user denied|permission to use .* (was|has been) denied/.test(t)) return 'rejected';
  if (/request interrupted by user|interrupted by user/.test(t)) return 'interrupted';
  if (/string to replace not found|old_string .*not found|failed to find expected lines|found \d+ matches of the string to replace|no changes to make: old_string and new_string are exactly the same|invalid patch|patch does not apply|hunk .* failed/.test(t)) return 'edit-mismatch';
  if (/file has not been read yet|must read .* before (editing|writing)/.test(t)) return 'not-read';
  if (/command not found|is not recognized as (an internal|the name)|no such command/.test(t)) return 'command-not-found';
  if (/no such file|does not exist|file not found|enoent|cannot find (the )?path|path not found/.test(t)) return 'not-found';
  if (/timed out|timeout|deadline exceeded/.test(t)) return 'timeout';
  if (/permission denied|eacces|eperm|access is denied|operation not permitted/.test(t)) return 'permission';
  return 'error';
}

export const ERROR_LABELS = {
  rejected: 'Rejected by user',
  interrupted: 'Interrupted',
  'edit-mismatch': 'Edit did not match file',
  'not-read': 'Edit before read',
  'command-not-found': 'Command not found',
  'not-found': 'File or path not found',
  timeout: 'Timed out',
  permission: 'Permission denied',
  error: 'Failed',
};

// ---------------------------------------------------------------- shell

function tokenize(segment) {
  const out = [];
  const re = /"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(segment))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Turn a Codex/Claude shell invocation (string or argv) into one command string. */
export function unwrapCommand(cmd) {
  if (Array.isArray(cmd)) {
    const a = cmd.map(String);
    const shells = /^(bash|sh|zsh|dash|fish|pwsh|powershell|powershell\.exe|cmd|cmd\.exe)$/i;
    if (a.length >= 3 && shells.test(a[0].split(/[\\/]/).pop())) {
      const i = a.findIndex((x) => /^(-l?c|-Command|\/c)$/i.test(x));
      if (i >= 0 && a[i + 1] != null) return a.slice(i + 1).join(' ');
    }
    return a.join(' ');
  }
  return typeof cmd === 'string' ? cmd : '';
}

const READ_PROGS = new Set(['cat', 'head', 'tail', 'sed', 'nl', 'less', 'more', 'bat', 'batcat', 'type', 'get-content', 'gc']);
const SEARCH_PROGS = new Set(['rg', 'grep', 'egrep', 'fgrep', 'find', 'fd', 'ls', 'dir', 'tree', 'ag', 'ack', 'select-string', 'get-childitem', 'gci', 'locate', 'wc']);
const WRITE_PROGS = new Set(['tee', 'touch', 'mv', 'cp', 'rm', 'mkdir', 'rmdir', 'set-content', 'add-content', 'out-file', 'new-item', 'remove-item', 'move-item', 'copy-item']);
const FORMATTERS = /^(prettier|eslint|black|ruff|gofmt|goimports|rustfmt|cargo|biome|dprint|clang-format|isort|autopep8)$/;

function programOf(tokens) {
  let i = 0;
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i++;
  if (tokens[i] === 'sudo' || tokens[i] === 'env' || tokens[i] === 'time' || tokens[i] === 'command') i++;
  const t = tokens[i];
  return { prog: t ? t.split(/[\\/]/).pop().toLowerCase() : '', args: tokens.slice(i + 1) };
}

function patchPaths(text) {
  const out = [];
  const re = /\*\*\* (?:Update|Add|Delete) File: (.+)/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1].trim());
  const mv = /\*\*\* Move to: (.+)/g;
  while ((m = mv.exec(text))) out.push(m[1].trim());
  return out;
}

/**
 * Analyse a shell command. Returns what it reads/writes so that redundant-read
 * detection can reason about it. Heuristic by design.
 */
export function analyzeShell(rawCmd, cwd) {
  let cmd = unwrapCommand(rawCmd).trim();
  const result = { kind: 'shell', reads: [], writes: [], mutates: false, program: '', command: cmd };
  if (!cmd) return result;

  if (/\bapply_patch\b/.test(cmd) || cmd.includes('*** Begin Patch')) {
    result.kind = 'edit';
    result.program = 'apply_patch';
    result.writes = patchPaths(cmd).map((p) => normalizePath(p, cwd)).filter(Boolean);
    if (!result.writes.length) result.mutates = true;
    return result;
  }

  let dir = cwd;
  const cdm = cmd.match(/^cd\s+("[^"]+"|'[^']+'|\S+)\s*(&&|;)\s*/);
  if (cdm) {
    dir = normalizePath(cdm[1], cwd) || cwd;
    cmd = cmd.slice(cdm[0].length);
  }

  // Strip heredoc bodies so their content is not mistaken for arguments.
  const body = cmd.replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\1\b/g, '<<HEREDOC');
  const segments = body.split(/&&|\|\||;|\n/).map((s) => s.trim()).filter(Boolean);
  let allRead = segments.length > 0;
  let anySearch = false;

  for (const seg of segments) {
    const pipeline = seg.split(/\|(?!\|)/).map((s) => s.trim());
    const tokens = tokenize(pipeline[0]);
    const { prog, args } = programOf(tokens);
    if (!result.program) result.program = prog;

    // Output redirection writes a file.
    const redir = seg.match(/(?:^|[^0-9&])>>?\s*("[^"]+"|'[^']+'|[^\s;&|]+)/g) || [];
    for (const r of redir) {
      const target = r.replace(/^[^>]*>>?\s*/, '');
      if (target && !/^(\/dev\/null|nul|\$null|&\d)$/i.test(target)) result.writes.push(normalizePath(target, dir));
    }
    for (const p of pipeline.slice(1)) {
      const t = tokenize(p);
      const pp = programOf(t);
      if (pp.prog === 'tee') pp.args.filter((a) => !a.startsWith('-')).forEach((a) => result.writes.push(normalizePath(a, dir)));
    }

    if (prog === 'sed' && args.some((a) => /^-i/.test(a) || a === '--in-place')) {
      args.filter((a) => !a.startsWith('-')).slice(1).forEach((a) => result.writes.push(normalizePath(a, dir)));
      allRead = false;
      continue;
    }
    if (prog === 'perl' && args.some((a) => /^-p?i/.test(a))) { result.mutates = true; allRead = false; continue; }
    if (WRITE_PROGS.has(prog)) {
      const targets = args.filter((a) => !a.startsWith('-'));
      (prog === 'cp' || prog === 'copy-item' ? targets.slice(-1) : targets).forEach((a) => result.writes.push(normalizePath(a, dir)));
      allRead = false;
      continue;
    }
    if (prog === 'git' && /^(checkout|restore|reset|stash|apply|am|merge|rebase|pull|switch|cherry-pick|revert|clean|mv|rm)$/.test(args[0] || '')) {
      result.mutates = true; allRead = false; continue;
    }
    if (FORMATTERS.test(prog) && args.some((a) => /^(--write|-w|--fix|fmt|format|-i)$/.test(a))) { result.mutates = true; allRead = false; continue; }
    if (/^(npm|pnpm|yarn|bun|pip|pip3|uv|poetry)$/.test(prog) && /^(install|add|remove|uninstall|i|update|upgrade|sync)$/.test(args[0] || '')) {
      result.mutates = true; allRead = false; continue;
    }

    if (READ_PROGS.has(prog)) {
      const read = readTargets(prog, args, dir);
      if (read.length) { result.reads.push(...read); continue; }
    }
    if (SEARCH_PROGS.has(prog) || (prog === 'git' && /^(grep|ls-files|log|show|diff|status|blame)$/.test(args[0] || ''))) anySearch = true;
    allRead = false;
  }

  result.writes = [...new Set(result.writes.filter(Boolean))];
  if (result.writes.length || result.mutates) result.kind = 'edit';
  else if (allRead && result.reads.length) result.kind = 'read';
  else if (anySearch && segments.length === 1) result.kind = 'search';
  return result;
}

function readTargets(prog, args, dir) {
  const flags = [];
  const files = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '<<HEREDOC') return [];
    if (a.startsWith('-')) {
      flags.push(a);
      if (prog !== 'sed' && /^(-n|-c|--lines|--bytes|-TotalCount|-Tail|-Head|-First|-Last)$/i.test(a) && args[i + 1] != null) flags.push(args[++i]);
      continue;
    }
    if (prog === 'sed' && !files.length && !flags.includes('__script')) {
      flags.push(a); // sed script, e.g. 1,200p
      flags.push('__script');
      continue;
    }
    if (/^-?\d+$/.test(a) && (prog === 'head' || prog === 'tail')) { flags.push(a); continue; }
    files.push(a);
  }
  if (prog === 'sed' && !flags.includes('-n')) return [];
  const range = flags.filter((f) => f !== '__script').join(' ');
  const full = (prog === 'cat' || prog === 'type' || prog === 'bat' || prog === 'batcat' || prog === 'nl' || prog === 'less' || prog === 'more' || ((prog === 'get-content' || prog === 'gc') && !/-(totalcount|tail|head|first|last)/i.test(range)));
  return files
    .filter((f) => !/[*?]/.test(f))
    .map((f) => ({ path: normalizePath(f, dir), range: full ? '' : `${prog} ${range}`.trim() }))
    .filter((r) => r.path);
}

// ---------------------------------------------------------------- Claude Code tools

/** @returns {{kind:string, target:object, shell?:object}} */
export function classifyClaudeTool(name, input, cwd) {
  const i = input && typeof input === 'object' ? input : {};
  switch (name) {
    case 'Read':
    case 'NotebookRead': {
      const path = normalizePath(i.file_path || i.notebook_path || i.path, cwd);
      const range = i.offset != null || i.limit != null ? `lines ${i.offset ?? 1}+${i.limit ?? ''}` : i.pages ? `pages ${i.pages}` : '';
      return { kind: 'read', target: { path, range } };
    }
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { kind: 'edit', target: { path: normalizePath(i.file_path || i.notebook_path, cwd) }, writes: [normalizePath(i.file_path || i.notebook_path, cwd)].filter(Boolean) };
    case 'Bash':
    case 'PowerShell': {
      const sh = analyzeShell(i.command || '', cwd);
      if (/^\s*(sleep|start-sleep)\s+[\d.]+\s*\w*\s*$/i.test(sh.command)) return { kind: 'meta', polling: true, target: { command: sh.command, program: sh.program } };
      return { kind: sh.kind, target: { command: sh.command, program: sh.program, path: sh.reads[0]?.path, range: sh.reads[0]?.range }, shell: sh };
    }
    case 'BashOutput':
    case 'TaskOutput':
    case 'ReadNotifications':
    case 'Monitor':
      return { kind: 'meta', polling: true, target: {} };
    case 'TaskStop':
    case 'SendUserFile':
    case 'SendMessage':
    case 'SubagentHandback':
    case 'ScheduleWakeup':
    case 'KillShell':
    case 'KillBash':
    case 'TodoWrite':
    case 'TodoRead':
    case 'ExitPlanMode':
    case 'EnterPlanMode':
    case 'AskUserQuestion':
    case 'Skill':
    case 'ToolSearch':
      return { kind: 'meta', target: {} };
    case 'Grep':
      return { kind: 'search', target: { pattern: i.pattern, path: normalizePath(i.path, cwd), mode: i.output_mode } };
    case 'Glob':
    case 'LS':
      return { kind: 'search', target: { pattern: i.pattern, path: normalizePath(i.path, cwd) } };
    case 'WebFetch':
      return { kind: 'web', target: { url: i.url } };
    case 'WebSearch':
      return { kind: 'web', target: { query: i.query } };
    case 'Task':
    case 'Agent':
      return { kind: 'agent', target: { agent: i.subagent_type } };
    default:
      if (name && name.startsWith('mcp__')) return { kind: 'mcp', target: {} };
      return { kind: 'other', target: {} };
  }
}

// ---------------------------------------------------------------- Codex tools

export function parseArgs(args) {
  if (args && typeof args === 'object') return args;
  if (typeof args !== 'string') return {};
  try { return JSON.parse(args); } catch { return { _raw: args }; }
}

export function classifyCodexTool(name, args, cwd) {
  const a = parseArgs(args);
  const n = String(name || '');
  if (/^(shell|container\.exec|shell_command|exec_command|local_shell|exec|run_command|unified_exec)$/.test(n)) {
    const dir = normalizePath(a.workdir || a.cwd, cwd) || cwd;
    const sh = analyzeShell(a.command ?? a.cmd ?? a._raw ?? '', dir);
    return { kind: sh.kind, target: { command: sh.command, program: sh.program, path: sh.reads[0]?.path, range: sh.reads[0]?.range }, shell: sh };
  }
  if (n === 'apply_patch') {
    const text = typeof args === 'string' ? args : a.input || a.patch || a._raw || '';
    const writes = patchPaths(String(text)).map((p) => normalizePath(p, cwd)).filter(Boolean);
    return { kind: 'edit', target: { path: writes[0], program: 'apply_patch' }, writes, mutates: !writes.length };
  }
  if (n === 'wait' || n === 'sleep' || n === 'wait_for_output') return { kind: 'meta', polling: true, target: {} };
  if (n === 'update_plan' || n === 'request_user_input' || n === 'send_message_to_user_async' || n === 'send_message_to_user') return { kind: 'meta', target: {} };
  if (n === 'view_image') return { kind: 'read', target: { path: normalizePath(a.path, cwd), range: 'image' } };
  if (n === 'web_search' || n === 'web_search_call') return { kind: 'web', target: { query: a.query } };
  if (n.includes('__') || n.includes('/')) return { kind: 'mcp', target: {} };
  return { kind: 'other', target: {} };
}
