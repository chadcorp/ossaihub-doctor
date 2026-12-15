# Changelog

## 0.1.1 (2026-12-15)

**New name:** the tool is now called **OSSAIHub - Repo Doctor**. The npm package and command (`npx ossaihub-doctor`), the GitHub Action (`chadcorp/ossaihub-doctor@v0`), the pre-commit hook id and the `.ossaihub-doctor.json` config file keep their names, so nothing you've set up changes. The new name shows in the terminal header, `--help`, Markdown and SARIF reports, and the README badge.

An audit release: the tool was run on the source of 40 popular AI packages and on a content site, and every kind of false alarm found there was fixed.

**Fewer false alarms**

- A model name is now reported only where it is used as a model setting (`model="..."`, `--model ...`, `OPENAI_MODEL=...`, a `models:` list, `"openai/gpt-4o"`), not where it is only mentioned: URLs, page slugs, file names, sentences, docstrings and text stored in JSON are left alone. On the 40 packages this cut model findings from 23,425 to 9,006.
- Models reached through Amazon Bedrock, Google Cloud Vertex AI, Azure OpenAI or GitHub Models are a note, not an error, because those platforms keep their own end dates.
- Comment lines, comments after code on the same line and Python docstrings are skipped by every rule except the key scanner. Shell lines that start with `--model` are no longer mistaken for comments.
- 27 rules were tightened to match the call, keyword argument or import instead of any mention of a name. The two GPT-6 parameter rules now need the parameter and a `gpt-6...` model in the same call (322 findings on the 40 packages became 4).
- Import rules only read code and dependency rules only read dependency files. Dependency lines in `pyproject.toml` lists and `environment.yml` are now recognised; an extras group that shares a package's name is not.
- Recorded HTTP traffic (`cassettes/`) and `__snapshots__/` folders are not scanned.
- The same model named twice on one line (`id: 'gpt-4o-mini', api_id: 'gpt-4o-mini'`) is one finding.

**Safer fixes**

- `--fix` rewrites a model ID only where it is the value of a model setting. Lists, price tables, comparisons, type definitions, tests, fixtures, gateway-prefixed IDs and cloud-platform IDs are reported but never rewritten.
- Symlinks are never read or written.
- `--fix --dry-run` hides API keys that sit on a changed line.

**Corrections**

- `anthropic-sampling-params-removed` named the wrong SDK version. The Python SDK dropped the arguments in anthropic 1.0 and sends API version 2026-10-21 from 2.0; the TypeScript SDK sends it from 1.0. The rule is skipped for projects pinned below those versions.
- `anthropic-budget-tokens` now says which models reject `budget_tokens` (Opus 4.7 and later, all Claude 5 models) and which still need it (Haiku 4.5).
- Fix text said a model was the provider's "listed replacement" even where the table had followed a chain of replacements. It now says so.
- Six retired Gemini Flash-Lite models pointed at `gemini-3.1-flash-lite`, which itself ends on 2027-05-07. They now point at `gemini-3.5-flash-lite`, and the rule checker rejects any replacement that has an end date.
- A finding from a pattern that begins at the start of a line pointed at the blank line above it.
- A very long line with many matches (a minified or one-line data file) made the scan slow: 10 seconds for a 100 kB line. The cost of a match no longer grows with the line, and every rule pattern now has bounded repeats. Scanning 186 hostile 1 MB files takes under a minute in total.
- OpenAI findings now carry the note that Azure OpenAI sets its own retirement dates.

**Project**

- SECURITY.md, issue forms (new shutdown or breaking change, false alarm, bug) and a pull request template.
- CI and the README examples use the current major versions of `actions/checkout`, `actions/setup-node` and `github/codeql-action`.

## 0.1.0 (2026-12-15)

First release.

- 91 rules: 23 model-shutdown tables (OpenAI, Anthropic, Google, Mistral; 260 model IDs) and 68 API, library, security, testing and privacy rules, each with a source and a checked date (2026-12-14).
- Safe and unsafe autofixes (`--fix`, `--unsafe`, `--dry-run`).
- Time machine (`--as-of`), health score and README badge.
- Terminal, JSON, SARIF 2.1.0 and Markdown reports.
- GitHub Action and pre-commit hook.
- `--telemetry-env` prints opt-out lines for the libraries found.
