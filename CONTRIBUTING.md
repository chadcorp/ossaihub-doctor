# Contributing

The most useful contribution is a **new or corrected rule**: a model that's being switched off, a library API that was removed, a default that leaks data. Rules are plain JSON, so you don't need to touch the engine.

## The one hard requirement: a source

Every rule links to the page that proves it: a vendor deprecation page, a changelog, a release note, a security advisory. No source, no rule. Blog posts and social media threads are fine as extra context but not as the only source.

## Add a model shutdown

Edit [`rules/models.json`](rules/models.json). Find the provider's group for that date, or add a group:

```json
{
  "id": "openai-gpt-4o-gpt-4-1",
  "provider": "openai",
  "title": "GPT-4o, GPT-4o mini, GPT-4.1 and GPT-4.1 mini shut down on 2027-01-14",
  "shutdown": "2027-01-14",
  "learn": ["/glossary/gpt-4o/"],
  "models": {
    "gpt-4o": "gpt-6-luna",
    "gpt-4o-2024-08-06": "gpt-6-luna",
    "gpt-4o-legacy-snapshot": { "to": "gpt-6-luna", "shutdown": "2026-10-23" },
    "some-model-with-no-replacement": null
  }
}
```

- `models` maps each ID (and each dated snapshot) to the replacement the **provider** names. Use `null` if they name none. Don't pick a replacement yourself.
- If the named replacement has itself shut down, or has a shutdown date, follow the provider's chain to the next one. `scripts/check-rules.js` fails if a replacement is anywhere in the shutdown tables.
- The group's `source` defaults to the provider's deprecation page in `providers`. Set `source` on the group when it comes from somewhere else.
- The tests check that every ID is detected as exactly itself (so `gpt-4o-mini` never matches `gpt-4o`).
- You only list IDs. Deciding whether a hit is a model setting or just a mention (a URL, a slug, a sentence) is the engine's job, in [`src/context.js`](src/context.js), with its cases in [`test/context.test.js`](test/context.test.js).

## Add an API, library, security or privacy rule

Edit [`rules/rules.json`](rules/rules.json):

```json
{
  "id": "qdrant-search-removed",
  "title": "qdrant-client search() was removed",
  "category": "library",
  "severity": "error",
  "files": ["python"],
  "requires": "qdrant_client",
  "pattern": ["\\.search\\s*\\(\\s*collection_name\\s*="],
  "message": "Current qdrant-client releases have no search(): calls raise AttributeError.",
  "fix": "Use client.query_points(collection_name, query=vector, limit=k).points.",
  "learn": ["/code/qdrant-hybrid-search-rrf/"],
  "source": "https://github.com/qdrant/qdrant-client/releases",
  "checked": "2026-12-14",
  "examples": {
    "bad": ["from qdrant_client import QdrantClient\nhits = client.search(collection_name=\"docs\", query_vector=v)"],
    "good": ["from qdrant_client import QdrantClient\nhits = client.query_points(collection_name=\"docs\", query=v).points"]
  }
}
```

| Field | Meaning |
| --- | --- |
| `id` | kebab-case, unique. Becomes the page `ossaihub.com/doctor/<id>/`. |
| `category` | `security`, `api`, `library`, `testing` or `privacy`. |
| `severity` | `critical`, `error` (broken now), `warn` (breaks soon or risky), `info`. Leave it out and set `date` for a shutdown: severity then follows the date (past = error, within 90 days = warn, later = info). |
| `files` | Which files to scan: `python`, `js`, `othercode`, `code` (all three), `config`, `docker`, `deps`, `shell`, `notebook`, or `any`. |
| `pattern` | A regex or a list of regexes. `flags` adds regex flags (`i`, `m`). A list entry can be `{ "files": ["deps"], "pattern": "..." }` to run that regex only on some file kinds, for example an import line in code and a `name>=1.0` line in dependency files. A line is reported once per rule. |
| `inComments` | `true` to also scan comment lines and docstrings, which are skipped by default. Used for secrets. |
| `requires` | Regex that must also appear in the same file (for example the library's import). |
| `unless` | Regex that turns the rule off for the file if found anywhere in it. |
| `unlessLine` | Regex that turns the rule off for a matching line. |
| `unlessProject` | Regex that turns the rule off if found anywhere in the project (including root `.env` files). Used for telemetry opt-outs. |
| `whenDep` | `{ "openai": ">=3.0.0" }`. Only fires when the project's pinned version matches. An unknown version counts as a match. |
| `path` | Regex: only scan files whose path matches. |
| `pathPattern` | Regex: the file's existence is itself the finding (for example `promptfooconfig.yaml`). |
| `once` | Report only the first hit in the project. |
| `pointAt` | `"end"` points the finding at the end of the match instead of the start. |
| `redact` | Mask the matched text in every output (for secrets). |
| `autofix` | `{ "find": "regex", "replace": "text", "safe": true, "note": "..." }`. `safe: true` only if the fix can't break code that works today. |
| `optOut` | For telemetry rules: the env line that turns it off (used by `--telemetry-env`). |
| `learn` | At least one page on ossaihub.com (`/glossary/...`, `/code/...`, `/tool/...`). |
| `examples` | At least one `bad` example the rule must catch and one `good` example it must ignore. Use `{ "file": "docker-compose.yml", "text": "..." }` to test a specific file type. |

Keep `message` to what breaks and when, and `fix` to what to do. Plain sentences, no marketing.

Fake API keys in examples must never be real keys. If a fake key still matches a provider's exact format (Google's `AIza...` keys, for example), write its first letter as a JSON escape (`\u0041Iza...`) so secret scanners don't flag the rule file. Tools that rewrite the JSON can undo the escape, so check `git diff` before committing.

## Check your change

```bash
npm test                      # every rule against its own examples
node scripts/check-rules.js   # schema, dates, replacement chains
node scripts/gen-docs.js      # refresh the README tables
node bin/ossaihub-doctor.js --explain your-rule-id
```

Please run the doctor on a real project that uses the library before opening a pull request, and mention any false positives you saw. A good habit: download the library's own source (`pip download --no-deps --no-binary :all: <package>`) and scan that. If the rule fires on the library's internals, type hints or docstrings, tighten the pattern until it only fires on calls a user would write.

A rule that fires on any mention of a name is a bug. Match the call, the keyword argument or the import, and add the false alarm you fixed as a `good` example so it stays fixed.

## Engine changes

The engine is plain Node.js with no dependencies, and it should stay that way so `npx ossaihub-doctor` starts instantly and can't pull in a compromised package. Supported Node versions are in `package.json` `engines` and tested in CI.

## Reporting a false positive

[Open an issue](https://github.com/chadcorp/ossaihub-doctor/issues/new/choose) with the rule ID and the smallest snippet that triggers it. Until it's fixed, silence the line with `# doctor-ignore: rule-id`.
