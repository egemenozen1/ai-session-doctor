// Redaction applied to everything that leaves the analyser.
//
// Never exported in any mode: prompt text, assistant text, tool output, file
// contents, patch bodies, thinking. Parsers do not keep them in the first place.
//
// mode "local" (default): file paths shown relative to the project (home -> ~),
//   shell commands shown after secret scrubbing and truncation.
// mode "share": paths, project names, branches, session ids and MCP server
//   names are replaced by per-report pseudonyms; commands are reduced to the
//   program name. Pseudonyms use a random per-report salt, so they cannot be
//   matched across reports or reversed with a dictionary.

import { createHash, randomBytes } from 'node:crypto';
import { homedir } from 'node:os';

const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED:private-key]'],
  [/\b(sk-ant-[A-Za-z0-9_-]{8,}|sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,})/g, '[REDACTED:key]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,})/g, '[REDACTED:token]'],
  [/\b(xox[abposr]-[A-Za-z0-9-]{10,})/g, '[REDACTED:token]'],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED:aws-key]'],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, '[REDACTED:key]'],
  [/\b(npm_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{30,}|hf_[A-Za-z0-9]{30,}|r8_[A-Za-z0-9]{30,})/g, '[REDACTED:token]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED:jwt]'],
  [/(\bauthorization["']?\s*[:=]\s*(?:(?:bearer|basic|token)\s+)?)([^\s"']+)/gi, '$1[REDACTED]'],
  [/(\b(?:bearer|basic|token)\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, '$1[REDACTED]@'],
  [/((?:^|[\s"'`;&|(])-{0,2}[A-Za-z0-9_.-]*(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|auth|credential|private[_-]?key|client[_-]?secret|session[_-]?key)[A-Za-z0-9_.-]*\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"'`;&|)]+)/gi, '$1[REDACTED]'],
  [/((?:--password|--passwd|--token|--api-key|--apikey|--secret|--auth)[\s=]+)("[^"]*"|'[^']*'|\S+)/g, '$1[REDACTED]'],
  [/((?:^|\s)(?:-u|--user)\s+)[^\s:]+:\S+/g, '$1[REDACTED]'],
  // Short positional secrets that carry no key name: `mysql -pSECRET`, `sshpass -p SECRET`, `redis-cli -a SECRET`, `Authorization: Bearer SECRET`.
  [/(\b(?:mysql\w*|mariadb[\w-]*)\b[^|;&\n]*?\s-p)("[^"]*"|'[^']*'|[^\s"'])\S*/g, '$1[REDACTED]'],
  [/(\bsshpass\b[^|;&\n]*?\s-p\s+)("[^"]*"|'[^']*'|\S+)/g, '$1[REDACTED]'],
  [/(\bredis-cli\b[^|;&\n]*?\s-a\s+)("[^"]*"|'[^']*'|\S+)/g, '$1[REDACTED]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED:email]'],
  [/\b[0-9a-f]{40,}\b/gi, '[REDACTED:hex]'],
  [/(?=[A-Za-z0-9+_-]*\d)(?=[A-Za-z0-9+_-]*[A-Z])(?=[A-Za-z0-9+_-]*[a-z])\b[A-Za-z0-9+_-]{32,}={0,2}/g, '[REDACTED:blob]'],
];

export function scrubSecrets(input) {
  let s = String(input ?? '');
  for (const [re, rep] of SECRET_PATTERNS) s = s.replace(re, rep);
  return s;
}

function truncate(s, n) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export class Redactor {
  constructor({ mode = 'local', home = homedir(), salt = randomBytes(16).toString('hex') } = {}) {
    if (mode !== 'local' && mode !== 'share') throw new Error('privacy mode must be "local" or "share"');
    this.mode = mode;
    this.home = home ? home.replace(/\\/g, '/').replace(/\/+$/, '') : '';
    this.homeLc = this.home.toLowerCase().replace(/^([a-z]):/, '$1:');
    this.salt = salt;
    this.pseudo = new Map();
  }

  get share() { return this.mode === 'share'; }

  alias(kind, value) {
    const key = kind + ':' + value;
    if (!this.pseudo.has(key)) {
      const h = createHash('sha256').update(this.salt + key).digest('hex').slice(0, 6);
      this.pseudo.set(key, `${kind}-${h}`);
    }
    return this.pseudo.get(key);
  }

  homeRelative(p) {
    const n = String(p).replace(/\\/g, '/');
    if (this.home && n.toLowerCase().startsWith(this.homeLc)) return '~' + n.slice(this.home.length);
    // Generic user-directory fallback (other machines / fixtures).
    return n.replace(/^([a-zA-Z]:)?\/(Users|home)\/[^/]+/i, '~');
  }

  path(p, cwd) {
    if (!p) return null;
    const n = String(p).replace(/\\/g, '/');
    if (this.share) {
      const base = n.split('/').pop() || '';
      const ext = /\.[A-Za-z0-9]{1,8}$/.test(base) ? base.slice(base.lastIndexOf('.')) : '';
      return this.alias('file', n.toLowerCase()) + ext;
    }
    let out = n;
    const c = cwd ? String(cwd).replace(/\\/g, '/').replace(/\/+$/, '') : '';
    if (c && n.toLowerCase().startsWith(c.toLowerCase() + '/')) out = n.slice(c.length + 1);
    else out = this.homeRelative(n);
    return truncate(scrubSecrets(out), 120);
  }

  project(cwd) {
    if (!cwd || cwd === '(unknown project)') return '(unknown project)';
    const n = String(cwd).replace(/\\/g, '/').replace(/\/+$/, '');
    if (this.share) return this.alias('project', n.toLowerCase());
    return truncate(scrubSecrets(this.homeRelative(n)), 120);
  }

  projectName(cwd) {
    if (!cwd || cwd === '(unknown project)') return '(unknown)';
    if (this.share) return this.project(cwd);
    return scrubSecrets(String(cwd).replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || cwd);
  }

  branch(b) {
    if (!b) return null;
    return this.share ? null : truncate(scrubSecrets(b), 60);
  }

  sessionId(id) {
    return this.share ? this.alias('session', String(id)) : String(id);
  }

  logFile(f) {
    return this.share ? null : this.homeRelative(f);
  }

  toolName(name) {
    const n = String(name || 'unknown');
    if (n.startsWith('mcp__')) {
      const [, server, ...rest] = n.split('__');
      return this.share ? `mcp__${this.alias('server', server)}__${rest.join('__') ? this.alias('tool', rest.join('__')) : ''}` : truncate(n, 80);
    }
    return truncate(n.replace(/[^\w.:/-]/g, ''), 60);
  }

  command(cmd, program) {
    if (!cmd) return null;
    if (this.share) {
      const prog = (program || String(cmd).trim().split(/\s+/)[0] || '').split(/[\\/]/).pop();
      return /^[\w.+-]{1,32}$/.test(prog) ? `${prog} …` : 'command …';
    }
    const one = String(cmd).replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\1\b/g, '<<…').replace(/\s+/g, ' ').trim();
    return truncate(this.homeRelative(scrubSecrets(one)), 140);
  }

  /** Human-readable label for a tool target. */
  target(t, cwd) {
    if (!t) return null;
    if (t.command) return this.command(t.command, t.program);
    if (t.path) return this.path(t.path, cwd) + (t.range && !this.share ? ` (${truncate(scrubSecrets(t.range), 40)})` : t.range ? ' (range)' : '');
    if (t.url) {
      if (this.share) return 'web page';
      try { const u = new URL(t.url); return truncate(u.host + u.pathname, 100); } catch { return 'web page'; }
    }
    if (t.query) return this.share ? 'web search' : truncate(scrubSecrets(t.query), 80);
    if (t.pattern) return this.share ? 'pattern search' : truncate(scrubSecrets(t.pattern), 80);
    if (t.agent) return this.share ? 'subagent' : truncate(scrubSecrets(t.agent), 40);
    return null;
  }
}
