# Changelog

## 0.2.1 (2026-12-21)

- Anthropic released Claude Opus 5.6 and Sonnet 5.6 and changed two of its replacement notices. Claude Sonnet 4.5 now points to `claude-sonnet-5-6`, and Claude Opus 4.5 (retires 2027-01-22) points to `claude-opus-5-6`. The advice for Opus 4.5 also names `claude-opus-5-5` for organizations that can't meet the 30-day data retention Opus 5.6 needs. Every other Claude replacement was compared with Anthropic's deprecations page and is unchanged.

## 0.2.0 (2026-12-19)

First release on npm. The tool was run on the source of 32 popular AI packages (LangChain, LiteLLM, CrewAI, aider, DSPy, Pydantic AI and others) the way a first-time user would run it, and the result was read line by line.

**An error now means "this call fails"**

- A model name in a list, a price or context table, a comparison, a type definition or a lookup (`PRICES = {"gpt-4": 0.03}`, `MODELS = [...]`, `if model == "gpt-4"`, `type Model = 'gpt-4' | 'gpt-4o'`) is a note, not an error: nothing on that line calls the model. Names from one provider table are grouped into a single note ("7 OpenAI model names with a shutdown date are listed here") and count once in the score.
- A name that gets sent keeps its severity: a model setting, a call argument (`ChatOpenAI("gpt-4")`), a return value, a `fallbacks` list, a `models:` list in a config file.
- A model setting shown in a docstring, in `help="..."` text or in an error message is a note as well. `--fix` no longer rewrites docstring examples.
- A model used in a test (a test folder or file, an `assert` line, a Rust `#[case]`) is a note: only a test that calls the real API fails.
- On the 32 packages, error-level findings went from 3,282 to 525 and the median health score from 22 to 81. What is left is mostly hard-coded defaults and example scripts that name a retired model.

**Fewer false alarms**

- Not reported any more: checks for a family of names (`"gpt-4" in name`, `name.startswith("gpt-4")`, `strings.HasPrefix(name, "gpt-4")`), lists of prefixes (`("gpt-", "o1", "o3")`), an example inside a message (`"e.g. ChatOpenAI('gpt-4o')"`), and fields that hold an example (`placeholder`, `examples=[...]`).
- `"o1"` and `"o3"` outside a model setting need a word such as `model`, `llm` or `openai` on the same line, so an ID like `org_id = "o1"` is left alone.
- Database migrations (`migrations/`, `alembic/versions/`) are not scanned for model names.
- `replacement="..."` in a table of retired models is a listed name, not a setting.

**Corrections**

- `openai-fine-tuning-api-shutdown` now reads in the past tense: OpenAI shut the self-serve fine-tuning API down on 2026-12-15.

**Reports**

- JSON: each model finding carries `model.role` (`"listed"`, `"example"`, `"test"` or `null`) and `model.provider`.
- SARIF and Markdown group the same way as the terminal: listed, example and test names are one result per rule, with the other places as related locations, so a price table is one alert in GitHub code scanning.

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
