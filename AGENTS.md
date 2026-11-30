# AGENTS.md

Shared instructions for coding agents (Claude, Codex) working in this repository.

## Product
Local-first CLI that analyses Claude Code and Codex session logs and writes a single-file HTML dashboard of evidence-based diagnostics. Focused developer tool, not an observability platform.

## Hard rules
- Zero runtime dependencies; Node >= 18.17; ESM. UI libraries and fonts (Motion, Lucide, Geist, Instrument Serif) are devDependencies, bundled by `scripts/build-ui.js` into the committed `src/ui/dist/`; add one only for a concrete need and keep its license compatible with MIT (no Commons Clause, no non-OSI licenses).
- No network access from the CLI or the report (report CSP is `default-src 'none'`; fonts only as `data:`).
- Never keep or export prompt/response/thinking/tool-output text. Parsers measure and discard. All log-derived strings in reports go through `src/privacy.js` (`Redactor`).
- Every finding declares `basis` (measured | heuristic | mixed). No promised savings. Cost = API list-price estimate, never "quota" or "bill".
- Use synthetic fixtures only (`scripts/generate-examples.js`, `test/helpers.js`). Never commit or read real user logs without explicit permission.
- UI: build DOM with `h()`/`s()` and `textContent`; never `innerHTML` with data.

## Layout
- `src/parsers/{claude,codex}.js` format readers -> `src/model.js` SessionBuilder
- `src/load.js` discovery and format detection
- `src/analyze.js` metrics + detectors (THRESHOLDS at top)
- `src/report.js` sanitised report model; `src/html.js` + `src/ui/` dashboard
- `bin/cli.js` CLI; `src/index.js` programmatic API

## Verify
`npm test` (node:test). After UI changes: `npm run build:ui`, then `npm run demo` and look at it (light and dark, desktop and 375px); `npm run screenshots` refreshes README images. CI fails if `src/ui/dist` is stale.
