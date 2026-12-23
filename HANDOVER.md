# HANDOVER

_Last updated: 2026-12-23 (v0.1.2 on GitHub; npm publish pending, check with `npm view ai-session-doctor version`)_

**2026-12-23, v0.1.2:** Claude Opus 5.6 and Sonnet 5.6 were priced as Opus 5 and Sonnet 5; both are in the table now, and an unknown newer minor version stays unpriced. Claude prices checked against the official page, OpenAI prices not rechecked. npm still serves 0.1.0, so publishing 0.1.2 also ships the 0.1.1 scrubber fixes. Known risk: the Claude Code docs call the transcript format internal and subject to change in any release.

**Status: Maintenance / frozen.** Reason: the tool set is complete for this batch; no new features, only security and correctness fixes. 2026-12-07: the scrubber now also redacts `mysql -pSECRET` (also quoted), `sshpass -p`, `redis-cli -a` and short `Authorization: Bearer` values. Version 0.1.1 (CHANGELOG), tag `v0.1.1` pushed to GitHub; tests 54/54. npm still serves 0.1.0 until the owner runs `npm publish` (needs the owner's npm login); create the GitHub release v0.1.1 after that.

## State
0.1.0 released: GitHub https://github.com/egemenozen1/ai-session-doctor, npm https://www.npmjs.com/package/ai-session-doctor.

- Parsers: Claude Code 2.1 (sidechains, compaction boundaries, de-dup of split/resumed lines, background notifications, `edited_text_file` external edits, fast mode) and Codex (legacy, current, 0.17x: `exec` + `CommandExecution` exit codes, wait/poll calls, `compaction` items, auto-review threads). Own LF line splitter (readline split on U+2028 and broke lines).
- 17 detectors in `src/analyze.js` (THRESHOLDS at top). New in sprint 2: `long-context-load` (measured, with a what-if compaction replay labelled as simulation) and `bookkeeping-turns` (heuristic). Context bands per session and in totals.
- Dashboard identity "Chart" (sprint 3, chosen from three concepts: A Chart / B Aura glass / C Instrument olive+lime; prototypes kept locally in gitignored `design-concepts/`): diagnostic-report layout, Instrument Serif + Geist + Geist Mono, paper (light) and ink (dark) themes, one signal red, numbered figures, ECG-paper context trace, Rx list, case-note findings, frosted mobile bar/bottom nav. Motion (word reveal, count-up, scroll-triggered draw-ins), View Transitions between pages, reduced-motion and `?motion=off` / `?theme=` switches.
- Build: `npm run build:ui` (esbuild) bundles `src/ui/app.js` with Motion + Lucide into the committed `src/ui/dist/` (app.js ~134 KB, fonts.css ~167 KB base64 woff2, NOTICES.txt). Report ~450 KB. CSP adds `font-src data:`. React Bits not used (MIT + Commons Clause), GSAP not used (non-OSI license, Motion covers the need). CI job `ui-bundle` fails if dist is stale.
- Tests: `npm test`: 54 passing (Node 24.22, Windows 11), incl. `test/realworld.test.js` with synthetic reproductions of the real-log defects.
- Screenshots in `docs/screenshots/` (headless Edge via `npm run screenshots`; uses `?motion=off`). Mobile is not screenshotted (headless minimum width ~500px); verified in the browser pane at 375px.

## Real-log check (sprint 2, read-only, aggregates only)
22 files (14 Claude, 8 Codex, ~59 MB) parsed, 0 malformed lines after fixes. Fixed: line splitting on U+2028, Codex 0.17x exit codes (0 → 40 failures detected), wait/sleep classified as polling, seeded compactions in auto-review threads ignored. Newer OpenAI model ids stay unpriced by design.

## Release v0.1.0 (2026-11-30)
- GitHub: https://github.com/egemenozen1/ai-session-doctor (public, 12 topics, private vulnerability reporting on). Release: https://github.com/egemenozen1/ai-session-doctor/releases/tag/v0.1.0 (tag v0.1.0 = 64b0f2d).
- npm: https://www.npmjs.com/package/ai-session-doctor, `latest` = 0.1.0, integrity matches the local tarball. Publishing needs the owner's npm web 2FA approval (run `npm.cmd publish` in an interactive terminal; `npm.ps1` is blocked by the PowerShell execution policy).
- The registry also lists a `0.0.0-stage` version created during npm's processing of the first publish; it is not `latest`. Leave it, or the owner can deprecate it.
- CI on 64b0f2d: 13/13 green (ubuntu/windows/macos × Node 18–24 + ui-bundle). The macOS jobs needed one re-run because GitHub runners lacked capacity.
- Clean install from npm (`npm install ai-session-doctor@0.1.0`, 1 package) plus `--demo`: 12 sessions, 25 findings, CSP and notices present, no planted markers.

## Not yet verified
- Animations are verified in code and headless rendering only (the browser pane was hidden); smoothness on a real screen needs a look.

## Next steps (proposed)
Done with the release: repo-local GitHub noreply identity, public repository, CI, npm publication. No next version is planned.
1. Price table (`src/pricing.js`, dates at the top of the file) needs periodic review.
