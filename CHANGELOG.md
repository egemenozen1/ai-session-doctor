# Changelog

## 0.1.2 (2026-12-23)

- Fixed wrong cost estimates for Claude Opus 5.6 and Sonnet 5.6: they were priced as Opus 5 and Sonnet 5 (cache reads 2 to 2.5 times too high). Both are in the price table now.
- A Claude model with an unknown newer minor version is reported as unpriced instead of silently using the price of an older model.

## 0.1.1 (2026-12-07)

Maintenance release; the tool is frozen (security and correctness fixes only).

- Secret scrubbing also redacts short positional secrets that carry no key name: `mysql -pSECRET` (also quoted, and the other MySQL/MariaDB clients), `sshpass -p SECRET`, `redis-cli -a SECRET`, and short `Authorization` header values such as `Authorization: Bearer abc`.

## 0.1.0 (2026-11-30)

First release.

- Claude Code and Codex CLI log parsing (current and legacy Codex rollouts), with de-duplication of split responses, resumed sessions and repeated token events.
- Metrics: tokens by class, cache reuse, API list-price estimate, context peak against the window, compactions, tool usage and failures, subagent share.
- 17 diagnostics, including long-context load (with a labelled what-if compaction replay) and bookkeeping turns, with measured/heuristic/mixed labels, evidence and recommendations.
- Single-file HTML dashboard: overview with token and estimate composition and context bands, sessions map, per-session context trace and tool timeline, findings, compare mode (sessions, models, projects, tools), method. Dark and light themes, responsive with mobile navigation, motion that respects reduced-motion.
- "Chart" visual identity: diagnostic-report layout with serif display type (Instrument Serif), Geist and Geist Mono, paper and ink themes, one signal colour, numbered figures, ECG-paper context trace, case-note findings, frosted mobile navigation. Motion-based word reveals, count-ups, scroll-triggered chart draw-ins and View Transitions between pages; all off under reduced motion.
- Fonts, Lucide icons and Motion are bundled into each report at build time (`npm run build:ui`); license notices travel with the report. Still zero runtime dependencies and no network access.
- Compatibility with Claude Code 2.1 and Codex CLI 0.17x logs (exec/CommandExecution exit codes, wait/poll calls, compaction items, auto-review threads, background notifications, external file edits, fast mode).
- JSON export, share-safe mode, secret scrubbing, custom price tables.
- Synthetic example sessions and a test-suite covering parsing, diagnostics, privacy and the CLI.
