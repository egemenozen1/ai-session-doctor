# AI Session Doctor

[![npm](https://img.shields.io/npm/v/ai-session-doctor)](https://www.npmjs.com/package/ai-session-doctor) [![CI](https://github.com/egemenozen1/ai-session-doctor/actions/workflows/ci.yml/badge.svg)](https://github.com/egemenozen1/ai-session-doctor/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Find out *why* your Claude Code and Codex sessions burn context, not only how many tokens they used.**

`ai-session-doctor` reads the session logs that Claude Code and the Codex CLI already write to your disk and turns them into a local dashboard of evidence-backed diagnostics: context growth and compaction, cache rebuilds after idle gaps, files re-read without changes, blind retry loops, huge tool outputs, and more. Every finding says whether it is **measured** or **heuristic**, shows the evidence, and suggests a concrete fix.

- **Local-first.** One static HTML file. No server, no database, no account, no API key, no telemetry. The report's Content-Security-Policy blocks all network requests.
- **Private by construction.** Prompts, responses, thinking and tool output are never stored or exported. A `--share` mode pseudonymises paths, projects, branches and commands.
- **Zero runtime dependencies.** Plain Node.js (18.17+). The dashboard's fonts, icons and animation library are bundled into the report at build time; nothing is fetched when you open it.

![Overview: the diagnosis, vitals and where the tokens went (paper theme)](docs/screenshots/overview-light.png)

## Quick start

```sh
npx ai-session-doctor --open
```

That reads `~/.claude/projects` and `~/.codex/sessions`, writes `session-doctor-report.html` in the current folder and opens it. To try it without touching your own logs:

```sh
npx ai-session-doctor --demo --open
```

From a clone:

```sh
git clone https://github.com/egemenozen1/ai-session-doctor.git && cd ai-session-doctor
node bin/cli.js --demo --open
```

### Common options

| Option | What it does |
|---|---|
| `[path ...]` | Analyse specific log files or folders instead of the defaults |
| `--since 7d` | Only sessions active in the last 7 days (`12h`, `2w`, or a date) |
| `--project <text>` | Only sessions whose project path contains `<text>` |
| `--share` | Share-safe report: pseudonymised paths, projects, branches, ids and commands |
| `--json <file>` | Also write the sanitised report as JSON |
| `--out <file>` | HTML output path |
| `--pricing <file>` | Override or extend the price table (see below) |
| `--open` | Open the report in your default browser |

`CLAUDE_CONFIG_DIR` and `CODEX_HOME` are honoured when set. Run `--help` for everything.

## What it diagnoses

| Finding | Basis | What it looks for |
|---|---|---|
| Context window nearly full | measured / mixed | Peak prompt size ≥ 85% of the window |
| Most tokens went into re-sending a very large context | measured | ≥ 50% of a session's prompt tokens were processed in requests carrying ≥ 200k context. Includes a clearly labelled *what-if* replay (compact at 250k, keep 30k), which is a simulation, not a promised saving |
| Turns spent waiting or on bookkeeping | heuristic | Many requests that only polled background work, updated plans/todos, or answered a background notification, each re-sending the full context |
| Context was compacted | measured | Automatic or manual compaction events, plus inferred ones (sudden context drops) |
| Sudden context growth | mixed | A single step adding ≥ 25k tokens, attributed to the tool results that arrived in between |
| Large tool outputs | measured | Single tool results ≥ 10k estimated tokens, with whole-file reads called out |
| Files re-read without changes | heuristic | Same file and range read again in the same context with no edit or compaction in between |
| Identical tool calls repeated | heuristic | Same successful search/command/fetch repeated with no file changes in between |
| Failing calls retried | mixed | Identical retries right after a failure, and operations failing 5+ times |
| Edits failed to match the file | measured | `old_string` not found, patch did not apply, edit before read |
| High tool failure rate | measured | ≥ 25% of tool calls failed (your rejections are counted separately) |
| Prompt cache rebuilt after idle gaps | mixed | Requests after a pause longer than the cache lifetime that re-cached most of the context |
| Low prompt-cache reuse | mixed | < 50% of prompt tokens served from cache |
| Model switches restarted the cache | measured | Mid-session model changes followed by a cold cache |
| Rejections, interruptions, API errors | measured | Counts and kinds, with constraints-up-front suggestions |

The detectors are deliberately conservative. A re-read after an edit, a compaction, or for a different line range is *not* flagged; re-running tests after changing code is *not* a retry loop; a failed edit does not count as a file change.

![A session: context trace on ECG paper, tool timeline and findings](docs/screenshots/session-light.png)

## The dashboard

The report reads like a diagnostic chart: a serif headline with the diagnosis, a strip of vitals, numbered figures, an "Rx" list of what to look at first, and findings written as case notes. One signal colour marks what needs attention. It has a light **paper** theme and a dark **ink** theme (each designed, not inverted), works on desktop and mobile, and has five views:

- **Overview**: the diagnosis, where the tokens and the estimate went (by token class), how much volume ran at each context size, daily activity, the findings to look at first, and models.
- **Sessions**: a map of every session (average context per request against total tokens) and a sortable, searchable table (`/` focuses search).
- **Session**: the context trace per request with the large-context zone, compactions, your prompts and bookkeeping turns; a tool timeline; findings with evidence; tokens vs. estimate; context bands; tool table.
- **Findings**: every pattern across sessions, with the sessions it affects.
- **Compare**: up to three sessions side by side with overlaid context traces, plus model, project and tool comparisons.

Charts have a table view, tooltips, and labels that do not rely on colour alone; the categorical palette is checked for colour-vision deficiency and contrast in both themes. Motion is there to explain, not decorate: headlines reveal word by word, figures draw in when they scroll into view, numbers count up, and pages cross-fade. All of it respects `prefers-reduced-motion`; `?motion=off` and `?theme=dark|light` in the URL turn motion off or pick a theme.

![The same overview in the ink (dark) theme](docs/screenshots/overview-dark.png)

![Sessions map and table, light theme](docs/screenshots/sessions-light.png)

![Comparing sessions, ink theme](docs/screenshots/compare-dark.png)

## Measured vs. heuristic

- **Measured**: read directly from the log: token counts, cache reads/writes, error flags, exit codes, timestamps, compaction records.
- **Heuristic**: an interpretation of logged events. It can be wrong, and the card says what could make it wrong (for example, files changed by your editor are invisible to the log).
- **Mixed**: the numbers are measured; the attribution or cause is inferred.

Severity reflects likely impact on context and cost, not certainty. Recommendations are suggestions. The tool never promises savings.

## What the numbers are (and are not)

- **Tokens processed is not quota.** Most of the volume in long sessions is cache reads: the same context re-sent on every request. Cache reads are cheap per token at API prices, so a session can show a huge token count and a modest estimate, or the reverse. The overview shows both splits side by side.
- **Tokens** come from the usage records in the logs. For Claude Code, context = input + cache read + cache write of each request. For Codex, context = the latest request's input tokens (cached included), and the window size is taken from the log.
- **Tool output sizes** are measured in characters and estimated at ~4 characters per token. They are always labelled *est.*
- **Cost** is an *API list-price estimate* from a built-in, dated price table. It is **not your bill**, and it is **not subscription quota** (Claude Pro/Max, ChatGPT plans meter usage differently and do not expose it in these logs). Models without a known price are reported as unpriced instead of guessed.
- **Cache lifetime** is assumed from vendor defaults (5 minutes; 60 minutes when Claude 1-hour cache writes are present).

### Custom prices

```json
{
  "gpt-5.2-codex": { "input": 1.75, "output": 14, "cacheRead": 0.175, "window": 400000 },
  "my-proxy-model": { "input": 1, "output": 4 }
}
```

Keys are model-id prefixes; prices are USD per 1M tokens. Optional fields: `cacheRead`, `cacheWrite5m`, `cacheWrite1h`, `window`. The values above are placeholders; use your provider's current prices.

## Privacy

| | Local report (default) | `--share` |
|---|---|---|
| Prompts, responses, thinking, tool output, file contents, patch bodies | never | never |
| File paths | project-relative, home shown as `~` | `file-3fa21c.ts` (random per-report pseudonyms) |
| Projects, branches, session ids, MCP server names | shown | pseudonymised or removed |
| Shell commands | shown after secret scrubbing and truncation | program name only (`npm …`) |
| Log file locations | shown | removed |

Secret scrubbing covers API keys (Anthropic, OpenAI, GitHub, GitLab, Slack, AWS, Google, npm, Hugging Face), bearer tokens, JWTs, private keys, URL credentials, `password=`/`token=`-style assignments and e-mail addresses. Parsers measure tool output and discard it. Classifying an error reads at most its first 4,000 characters, and only the resulting class is kept. The test suite plants marker strings and fake keys in the example logs and fails if any of them reaches a report.

The local report is meant for you. Use `--share` before you post a report anywhere.

## Supported log formats

| Tool | Location | Support |
|---|---|---|
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl`, including subagent files | Tokens, cache reads/writes (5m/1h), fast mode, tools and results, errors, rejections, interruptions, compaction boundaries, sidechains, API errors, background-task notifications, files changed outside the session. Split assistant lines and resumed-session copies are de-duplicated. |
| Codex CLI | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` (and `archived_sessions`) | Tokens with cached input, reported context window, shell/`exec`/`apply_patch`/custom tool calls with exit codes (including 0.17x `CommandExecution` items), wait/poll calls, compaction, aborted turns, errors, auto-review threads. Duplicate `token_count` events are ignored. |
| Codex CLI (legacy, pre-2025-09) | same | Tool calls only; the report says that token data is unavailable. |

Files in other formats are listed as unsupported instead of failing the run. Malformed lines are counted and skipped. Both CLIs change their formats over time; if something looks wrong, please open an issue with a **sanitised** snippet (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## How it compares

[ccusage](https://github.com/ryoppippi/ccusage), [tokscale](https://github.com/junhoyeo/tokscale) and similar tools are good at what they do: fast token and cost accounting across days, months and tools. [Sniffly](https://github.com/chiphuyen/sniffly) adds a Claude Code dashboard with error breakdowns. AI Session Doctor focuses on a different question, **what in this session caused the waste and what to do about it**:

- per-session context traces with compaction markers, bookkeeping turns and attribution of jumps to specific tool results;
- volume by context size, so it is visible when long contexts, not model choice, drive usage;
- detectors that reason about edits, compactions and line ranges instead of counting raw repeats;
- a measured/heuristic/mixed label and evidence table on every finding;
- Claude Code and Codex in one report, with honest handling of unpriced models and quota;
- a share-safe export mode.

Use it alongside a usage counter rather than instead of one.

![Findings across sessions](docs/screenshots/findings-dark.png)

## Development

```sh
npm test               # node:test, no dependencies
npm run fixtures       # regenerate the synthetic examples in ./examples
npm run demo           # build session-doctor-demo.html
npm run build:ui       # rebuild the bundled dashboard assets in src/ui/dist (needs npm install)
npm run screenshots    # README screenshots (needs a local Chrome or Edge)
```

Project layout: `src/parsers/` (format readers), `src/analyze.js` (metrics and detectors, thresholds at the top), `src/privacy.js` (redaction), `src/report.js` (sanitised report model), `src/ui/` (dashboard: hand-built DOM and SVG; `src/ui/dist/` holds the committed bundle that every report inlines). The examples in `examples/` are synthetic and generated by `scripts/generate-examples.js`.

## License

[MIT](LICENSE). Reports include, in an HTML comment, the license texts of the bundled third-party code and fonts: [Motion](https://motion.dev) (MIT), [Lucide](https://lucide.dev) icons (ISC), and the Geist, Geist Mono and Instrument Serif fonts (SIL Open Font License 1.1). See `src/ui/dist/NOTICES.txt`.
