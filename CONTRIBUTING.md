# Contributing

Thanks for helping. This is a small, focused tool; contributions that make its diagnostics more accurate or its log support more robust are the most valuable.

## Ground rules

- **No real session logs in issues, PRs or fixtures.** They contain prompts, code and sometimes credentials. Reproduce the shape with a synthetic snippet instead: keep the keys, replace every value (text, paths, ids) with placeholders.
- **No runtime dependencies** and **no network access** from the CLI or the report.
- **Never export content.** Parsers may measure text (length, error class) but must not keep it. Anything log-derived that reaches a report goes through `src/privacy.js`.
- **Label honestly.** A new detector declares its basis (`measured`, `heuristic`, `mixed`), explains in its card what could make it wrong, and does not promise savings.

## Workflow

```sh
npm test            # must pass
npm run fixtures    # if you changed the example generator
npm run demo        # look at the result in a browser
```

1. For a format change: add a minimal synthetic case to `test/parsers.test.js` using the builders in `test/helpers.js`.
2. For a detector: add a positive case **and** the legitimate look-alike it must not flag to `test/diagnostics.test.js`. If it should appear in the demo, plant it in `scripts/generate-examples.js` and extend the "every planted issue" test.
3. For anything touching output: the privacy tests in `test/privacy.test.js` must keep passing.
4. Keep PRs small and describe the user-visible effect.

## Reporting a format problem

Open an issue with the CLI name and version (`claude --version`, `codex --version`), what the report showed, what you expected, and a sanitised snippet of the relevant lines.
