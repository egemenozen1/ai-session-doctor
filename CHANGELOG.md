# Changelog

## 0.1.0 (unreleased)

First release.

- Claude Code and Codex CLI log parsing (current and legacy Codex rollouts), with de-duplication of split responses, resumed sessions and repeated token events.
- Metrics: tokens by class, cache reuse, API list-price estimate, context peak against the window, compactions, tool usage and failures, subagent share.
- 15 diagnostics with measured/heuristic/mixed labels, evidence and recommendations.
- Single-file HTML dashboard (overview, sessions, session timelines, findings, comparisons, method), dark and light themes, responsive.
- JSON export, share-safe mode, secret scrubbing, custom price tables.
- Synthetic example sessions and a test-suite covering parsing, diagnostics, privacy and the CLI.
