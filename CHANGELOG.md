# Changelog

## 0.1.0 (unreleased)

First release.

- 91 rules: 23 model-shutdown tables (OpenAI, Anthropic, Google, Mistral; 260 model IDs) and 68 API, library, security, testing and privacy rules, each with a source and a checked date (2026-12-14).
- Safe and unsafe autofixes (`--fix`, `--unsafe`, `--dry-run`).
- Time machine (`--as-of`), health score and README badge.
- Terminal, JSON, SARIF 2.1.0 and Markdown reports.
- GitHub Action and pre-commit hook.
- `--telemetry-env` prints opt-out lines for the libraries found.
