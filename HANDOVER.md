# HANDOVER

_Last updated: 2026-11-30_

## State
MVP 0.1.0 complete, not published. Local git repository only (no remote).

- Parsers: Claude Code (incl. sidechains, compaction boundaries, de-dup of split/resumed lines), Codex (current + legacy rollouts).
- 15 detectors in `src/analyze.js`; dashboard with Overview, Sessions, Session detail (context chart + tool timeline), Findings, Compare, Method.
- Privacy: local mode (scrubbed) and `--share` (pseudonymised). Tests plant markers/fake keys and assert they never reach HTML/JSON.
- Tests: `npm test`: 44 passing (Node 24.22, Windows 11).
- Screenshots in `docs/screenshots/` (generated with headless Edge via `npm run screenshots`).

## Not yet verified
- Compatibility against real local Claude Code / Codex logs (only synthetic fixtures used so far; needs user permission).
- Node 18/20 and macOS/Linux: CI matrix defined in `.github/workflows/ci.yml` but not run (no remote).

## Next steps (proposed)
1. With permission, run against real logs and adjust parsers for any format drift.
2. Create the GitHub repo, push, let CI run; then `npm publish` (name `ai-session-doctor` was free on 2026-11-30).
3. Price table (`src/pricing.js`, as of 2026-11-03) needs periodic review; newer OpenAI models are intentionally unpriced until verified.
