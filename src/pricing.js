// Static, offline price table used for API list-price *estimates*.
// Prices are USD per 1M tokens. They are not a bill: subscription plans
// (Claude Pro/Max, ChatGPT Plus/Pro) are not charged per token.
// Users can override or extend this table with --pricing <file.json>.

// Claude prices checked on this date against the official pricing page; OpenAI prices on 2026-11-03.
export const PRICING_AS_OF = '2026-12-23 (OpenAI: 2026-11-03)';

// cacheRead / cacheWrite5m / cacheWrite1h are explicit where the vendor
// publishes them; otherwise they default to 0.1x / 1.25x / 2x of input
// (Anthropic's long-standing multipliers). `window` is the context window
// in tokens. `tiers` model long-prompt surcharges (applied per request when
// the prompt size exceeds `above`).
const RAW = [
  // --- Anthropic (Claude Code) ---
  { match: 'claude-fable-5-2', input: 8, output: 40, cacheRead: 0.2, cacheWrite5m: 10, cacheWrite1h: 16, window: 1_000_000, fast: 2 },
  { match: 'claude-mythos-5-2', input: 8, output: 40, cacheRead: 0.2, cacheWrite5m: 10, cacheWrite1h: 16, window: 1_000_000, fast: 2 },
  { match: 'claude-fable-5-1', input: 10, output: 50, cacheRead: 0.25, window: 1_000_000 },
  { match: 'claude-mythos-5-1', input: 10, output: 50, cacheRead: 0.25, window: 1_000_000 },
  { match: 'claude-fable-5', input: 10, output: 50, cacheRead: 1, window: 1_000_000 },
  { match: 'claude-mythos-5', input: 10, output: 50, cacheRead: 1, window: 1_000_000 },
  { match: 'claude-opus-5-6', input: 4, output: 20, cacheRead: 0.2, window: 1_000_000, fast: 2 },
  { match: 'claude-opus-5-5', input: 4, output: 20, cacheRead: 0.2, window: 1_000_000, fast: 2 },
  { match: 'claude-opus-5', input: 5, output: 25, window: 1_000_000, fast: 2 },
  { match: 'claude-opus-4-8', input: 5, output: 25, window: 1_000_000, fast: 2 },
  { match: 'claude-opus-4-7', input: 5, output: 25, window: 1_000_000 },
  { match: 'claude-opus-4-6', input: 5, output: 25, window: 1_000_000 },
  { match: 'claude-opus-4-5', input: 5, output: 25, window: 200_000 },
  { match: 'claude-opus-4-1', input: 15, output: 75, window: 200_000 },
  { match: 'claude-opus-4', input: 15, output: 75, window: 200_000 },
  { match: 'claude-sonnet-5-6', input: 2, output: 10, cacheRead: 0.1, window: 1_000_000 },
  { match: 'claude-sonnet-5-5', input: 2, output: 10, cacheRead: 0.1, window: 1_000_000 },
  { match: 'claude-sonnet-5', input: 2, output: 10, window: 1_000_000 },
  { match: 'claude-sonnet-4-6', input: 3, output: 15, window: 1_000_000 },
  { match: 'claude-sonnet-4-5', input: 3, output: 15, window: 200_000, tiers: [{ above: 200_000, input: 6, output: 22.5 }] },
  { match: 'claude-sonnet-4', input: 3, output: 15, window: 200_000, tiers: [{ above: 200_000, input: 6, output: 22.5 }] },
  { match: 'claude-3-7-sonnet', input: 3, output: 15, window: 200_000 },
  { match: 'claude-haiku-5-5', input: 0.1, output: 0.5, window: 1_000_000, tiers: [{ above: 100_000, input: 0.5, output: 2.5 }] },
  { match: 'claude-haiku-4-5', input: 1, output: 5, window: 200_000 },
  { match: 'claude-3-5-haiku', input: 0.8, output: 4, window: 200_000 },
  { match: 'claude-3-5-sonnet', input: 3, output: 15, window: 200_000 },
  { match: 'claude-3-opus', input: 15, output: 75, window: 200_000 },
  { match: 'claude-3-haiku', input: 0.25, output: 1.25, window: 200_000 },
  // --- OpenAI (Codex). Cached input is billed separately; no cache-write fee. ---
  { match: 'gpt-5.1-codex-mini', input: 0.25, output: 2, cacheRead: 0.025, cacheWrite5m: 0, cacheWrite1h: 0, window: 272_000 },
  { match: 'gpt-5-codex-mini', input: 0.25, output: 2, cacheRead: 0.025, cacheWrite5m: 0, cacheWrite1h: 0, window: 272_000 },
  { match: 'gpt-5.1-codex', input: 1.25, output: 10, cacheRead: 0.125, cacheWrite5m: 0, cacheWrite1h: 0, window: 272_000 },
  { match: 'gpt-5-codex', input: 1.25, output: 10, cacheRead: 0.125, cacheWrite5m: 0, cacheWrite1h: 0, window: 272_000 },
  { match: 'gpt-5-mini', input: 0.25, output: 2, cacheRead: 0.025, cacheWrite5m: 0, cacheWrite1h: 0, window: 272_000 },
  { match: 'gpt-5-nano', input: 0.05, output: 0.4, cacheRead: 0.005, cacheWrite5m: 0, cacheWrite1h: 0, window: 272_000 },
  { match: 'gpt-5.1', input: 1.25, output: 10, cacheRead: 0.125, cacheWrite5m: 0, cacheWrite1h: 0, window: 272_000 },
  { match: 'gpt-5', input: 1.25, output: 10, cacheRead: 0.125, cacheWrite5m: 0, cacheWrite1h: 0, window: 272_000, exact: true },
];

function complete(entry) {
  const e = { ...entry };
  if (e.cacheRead == null) e.cacheRead = +(e.input * 0.1).toFixed(6);
  if (e.cacheWrite5m == null) e.cacheWrite5m = +(e.input * 1.25).toFixed(6);
  if (e.cacheWrite1h == null) e.cacheWrite1h = +(e.input * 2).toFixed(6);
  return e;
}

/** Normalise a model id as written by the CLIs into a comparable key. */
export function normalizeModel(model) {
  if (!model || typeof model !== 'string') return 'unknown';
  let m = model.trim().toLowerCase();
  m = m.replace(/^(anthropic|openai)[./]/, '').replace(/^(us|eu|apac|global)\.anthropic\./, '');
  m = m.replace(/\[1m\]$/, '');
  m = m.replace(/-v\d+(:\d+)?$/, '').replace(/@\d{8}$/, '').replace(/-\d{8}$/, '').replace(/-\d{4}-\d{2}-\d{2}$/, '');
  return m;
}

const NEWER_MINOR = /^-[1-9]\d?(-|$)/;

export class PriceBook {
  constructor(overrides = []) {
    // Overrides first so they win the prefix match.
    this.entries = [...overrides, ...RAW].map(complete);
    // Longest match string first so `claude-opus-4-1` beats `claude-opus-4`.
    this.entries.sort((a, b) => b.match.length - a.match.length);
    this.cache = new Map();
  }

  static fromJSON(json) {
    const list = Array.isArray(json) ? json : Object.entries(json).map(([match, v]) => ({ match, ...v }));
    for (const e of list) {
      if (typeof e.match !== 'string' || typeof e.input !== 'number' || typeof e.output !== 'number') {
        throw new Error('Invalid pricing entry: each entry needs "match" (string), "input" and "output" (USD per 1M tokens).');
      }
    }
    return new PriceBook(list.map((e) => ({ ...e, match: e.match.toLowerCase(), custom: true })));
  }

  lookup(model) {
    const key = normalizeModel(model);
    if (this.cache.has(key)) return this.cache.get(key);
    let found = null;
    for (const e of this.entries) {
      // A later minor version (claude-opus-5-9) is a different model: leave it unpriced, do not guess.
      if (!e.custom && NEWER_MINOR.test(key.slice(e.match.length)) && key.startsWith(`${e.match}-`)) continue;
      if (e.exact ? key === e.match : key === e.match || key.startsWith(e.match + '-') || key.startsWith(e.match + '.')) {
        found = e;
        break;
      }
    }
    this.cache.set(key, found);
    return found;
  }

  /**
   * Estimate the API list-price cost of one request.
   * @returns {number|null} USD, or null when the model has no known price.
   */
  cost(model, r) {
    const parts = this.costParts(model, r);
    return parts ? parts.input + parts.cacheRead + parts.cacheWrite + parts.output : null;
  }

  /** Cost split by token class (USD), or null when unpriced. Fast mode uses the model's multiplier. */
  costParts(model, r) {
    const p = this.lookup(model);
    if (!p) return null;
    const prompt = (r.input || 0) + (r.cacheRead || 0) + (r.cacheWrite || 0);
    let rates = p;
    if (p.tiers) {
      for (const t of p.tiers) {
        if (prompt > t.above) {
          const f = t.input / p.input;
          rates = { ...p, input: t.input, output: t.output, cacheRead: p.cacheRead * f, cacheWrite5m: p.cacheWrite5m * f, cacheWrite1h: p.cacheWrite1h * f };
        }
      }
    }
    const w1h = r.cacheWrite1h || 0;
    const w5m = Math.max(0, (r.cacheWrite || 0) - w1h);
    const f = (r.fast && p.fast ? p.fast : 1) / 1_000_000;
    return {
      input: (r.input || 0) * rates.input * f,
      cacheRead: (r.cacheRead || 0) * rates.cacheRead * f,
      cacheWrite: (w5m * rates.cacheWrite5m + w1h * rates.cacheWrite1h) * f,
      output: (r.output || 0) * rates.output * f,
    };
  }

  window(model) {
    return this.lookup(model)?.window ?? null;
  }

  table() {
    return this.entries.map(({ match, input, output, cacheRead, cacheWrite5m, cacheWrite1h, window, custom }) => ({
      match, input, output, cacheRead, cacheWrite5m, cacheWrite1h, window, custom: !!custom,
    }));
  }
}
