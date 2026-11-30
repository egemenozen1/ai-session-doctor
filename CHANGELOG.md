# Changelog

## 0.1.0 (unreleased)

First release.

- Claude Code and Codex CLI log parsing (current and legacy Codex rollouts), with de-duplication of split responses, resumed sessions and repeated token events.
- Metrics: tokens by class, cache reuse, API list-price estimate, context peak against the window, compactions, tool usage and failures, subagent share.
- 17 diagnostics, including long-context load (with a labelled what-if compaction replay) and bookkeeping turns, with measured/heuristic/mixed labels, evidence and recommendations.
- Single-file HTML dashboard: overview with token and estimate composition and context bands, sessions map, per-session context trace and tool timeline, findings, compare mode (sessions, models, projects, tools), method. Dark and light themes, responsive with mobile navigation, motion that respects reduced-motion.
- Compatibility with Claude Code 2.1 and Codex CLI 0.17x logs (exec/CommandExecution exit codes, wait/poll calls, compaction items, auto-review threads, background notifications, external file edits, fast mode).
- JSON export, share-safe mode, secret scrubbing, custom price tables.
- Synthetic example sessions and a test-suite covering parsing, diagnostics, privacy and the CLI.
