# Security

AI Session Doctor reads local log files that can contain sensitive data. Its guarantees:

- it makes no network requests (the CLI uses no network APIs; the HTML report ships a `default-src 'none'` Content-Security-Policy);
- prompts, responses, thinking and tool output are not stored in memory structures that reach a report, and are never written to disk;
- log-derived strings in reports pass through secret scrubbing, and `--share` pseudonymises paths, projects, branches, ids and commands.

If you find a way that sensitive content can reach a report, or that a report can execute code or load remote content, please report it privately through the repository's security advisory feature ("Report a vulnerability") rather than a public issue. Include a synthetic reproduction, never a real log.
