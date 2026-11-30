# HANDOVER

_Last updated: 2026-11-30 (sprint 2: design and quality upgrade)_

## State
0.1.0 complete, not published. Local git repository only (no remote).

- Parsers: Claude Code 2.1 (sidechains, compaction boundaries, de-dup of split/resumed lines, background notifications, `edited_text_file` external edits, fast mode) and Codex (legacy, current, 0.17x: `exec` + `CommandExecution` exit codes, wait/poll calls, `compaction` items, auto-review threads). Own LF line splitter (readline split on U+2028 and broke lines).
- 17 detectors in `src/analyze.js` (THRESHOLDS at top). New in sprint 2: `long-context-load` (measured, with a what-if compaction replay labelled as simulation) and `bookkeeping-turns` (heuristic). Context bands per session and in totals.
- Dashboard redesigned ("clinical monitor" identity: navy, electric blue and cyan, bento layout): Overview (diagnosis, biggest lever, token vs estimate composition, context bands, daily), Sessions (map + table), Session (context trace, tool timeline, findings with evidence), Findings, Compare (`#/compare/<idx>`: sessions/models/projects/tools), Method. Dark/light, mobile bottom nav at ≤900px, native motion (WAAPI/CSS, View Transitions theme reveal), reduced-motion and `?motion=off` / `?theme=` switches.
- Tests: `npm test`: 52 passing (Node 24.22, Windows 11), incl. `test/realworld.test.js` with synthetic reproductions of the real-log defects.
- Screenshots in `docs/screenshots/` (headless Edge via `npm run screenshots`; uses `?motion=off`). Mobile is not screenshotted (headless minimum width ~500px); verified in the browser pane at 375px.

## Real-log check (sprint 2, read-only, aggregates only)
22 files (14 Claude, 8 Codex, ~59 MB) parsed, 0 malformed lines after fixes. Fixed: line splitting on U+2028, Codex 0.17x exit codes (0 → 40 failures detected), wait/sleep classified as polling, seeded compactions in auto-review threads ignored. Newer OpenAI model ids stay unpriced by design.

## Not yet verified
- Node 18/20 and macOS/Linux: CI matrix in `.github/workflows/ci.yml`, not run (no remote).
- Git identity for publication: see the report of sprint 2; the existing commits use the global git identity.

## Next steps (proposed)
1. Decide the public git identity (e.g. GitHub noreply) before creating the remote.
2. Create the GitHub repo, push, let CI run; then `npm publish` (name `ai-session-doctor` was free on 2026-11-30).
3. Price table (`src/pricing.js`, as of 2026-11-03) needs periodic review.
