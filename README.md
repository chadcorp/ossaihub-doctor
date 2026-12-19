<div align="center">

# 🩺 OSSAIHub - Repo Doctor

**Your AI code is rotting while it sits still. Find out what breaks before your users do.**

One command finds retired model IDs, removed AI library APIs, leaked keys, compromised packages and
telemetry you never opted into. Then it fixes what it safely can.
Offline. Zero dependencies. Nothing leaves your machine.

```bash
npx ossaihub-doctor
```

[What it checks](#what-it-checks) · [Fixes](#fixes) · [Time machine](#time-machine) · [CI](#use-it-in-ci) · [Every rule explained](https://ossaihub.com/doctor/)

</div>

![Repo Doctor output on a demo AI app: a compromised LiteLLM pin, a shut-down gpt-3.5-turbo call, gpt-4o-mini shutting down on 2027-01-14, and test mocks that silently hit the real API](docs/demo.svg)

<sub>Real output on [`examples/rotting-ai-app`](examples/rotting-ai-app) as of 2026-12-19, trimmed to fit. [Full output](docs/demo-full.svg).</sub>

## Why you need this

AI code breaks without anyone touching it. The code is fine. The world around it moved:

- **Models get switched off.** OpenAI shut down GPT-5, GPT-5 mini and o3 on 2026-12-11 and shuts down **GPT-4o, GPT-4o mini, GPT-4.1 and GPT-4.1 mini on 2027-01-14**. `whisper-1` goes on 2027-02-26. Anthropic has retired every Claude 3.x model and Claude Sonnet 4.5, and retires Opus 4.5 on 2027-01-22. After the date, every call returns an error.
- **Libraries remove the APIs every tutorial uses.** LangChain 1.0 removed `from langchain.chat_models import ChatOpenAI`. qdrant-client dropped `search()`. TRL removed `PPOTrainer`. Claude API version 2026-10-21 rejects `temperature`, `top_p` and `top_k`.
- **Packages get hijacked.** `litellm` 1.82.7, 1.82.8 and 1.107.0 shipped credential stealers. 1.107.0 runs on every Python start, even if you never import it.
- **Defaults leak.** `"11434:11434"` puts an unauthenticated Ollama on every interface. `NEXT_PUBLIC_OPENAI_API_KEY` ships your key to every visitor. `respx` mocks no longer intercept openai-python 3.x, so "offline" tests quietly spend real money.

Your tests won't catch most of this, because nothing in your repo changed. Repo Doctor reads your code the way a reviewer who follows every changelog would.

## Quick start

```bash
npx ossaihub-doctor                 # scan the current folder
npx ossaihub-doctor path/to/repo    # scan another folder
npx ossaihub-doctor --fix           # apply the safe fixes
npx ossaihub-doctor --as-of 2027-02-01   # what breaks by February?
```

Needs Node.js 18.17 or newer. To run the newest code straight from this repo, use `npx github:chadcorp/ossaihub-doctor`.

It scans Python, notebooks, JavaScript/TypeScript, Go, Rust, Java and more, plus `requirements.txt`, `pyproject.toml`, Python lock files (`uv.lock`, `poetry.lock`), `package.json`, Dockerfiles, Compose files, `.env` examples and MCP configs. It respects `.gitignore`.

## What it checks

<!-- counts:start -->
**91 rules** (23 model-shutdown tables covering **260 model IDs**, plus 68 API, library, security, testing and privacy rules). Last checked against vendor docs on **2026-12-14**.
<!-- counts:end -->

Every rule names the vendor page or advisory it comes from and the date it was last checked. Click any rule for what breaks, the fix with before/after code, and the source.

### Upcoming model shutdowns

<!-- calendar:start -->
| Date | Provider | Models (snapshots grouped) | Replacement on the provider's list |
| --- | --- | --- | --- |
| 2026-12-31 | Mistral AI | [`codestral-latest`, `codestral-2508`](https://ossaihub.com/doctor/mistral-codestral/) | none named |
| 2027-01-06 | OpenAI | [`tts-1`, `tts-1-hd`, `gpt-4o-mini-tts`](https://ossaihub.com/doctor/openai-tts-models/) | `gpt-realtime-2.1-mini` |
| 2027-01-14 | OpenAI | [`gpt-4o`, `gpt-4o-mini`, `gpt-4.1`, `gpt-4.1-mini`](https://ossaihub.com/doctor/openai-gpt-4o-gpt-4-1/) | `gpt-6-luna` |
| 2027-01-20 | OpenAI | [`gpt-4o-mini-transcribe-2025-03-20`](https://ossaihub.com/doctor/openai-whisper-1-and-transcribe/) | `gpt-transcribe` |
| 2027-01-20 | OpenAI | [`gpt-realtime`, `gpt-realtime-mini`, `gpt-audio`, `gpt-audio-mini`, `gpt-4o-audio`, `gpt-4o-realtime`, `gpt-4o-mini-realtime`, `gpt-4o-mini-audio`](https://ossaihub.com/doctor/openai-realtime-audio-models/) | `gpt-realtime-2.1`, `gpt-realtime-2.1-mini`, `gpt-audio-1.5` |
| 2027-01-22 | Anthropic | [`claude-opus-4-5`, `claude-opus-4-5-20251101`](https://ossaihub.com/doctor/anthropic-claude-opus-4-5/) | `claude-opus-5-5` |
| 2027-02-10 | OpenAI | [`gpt-image-2`, `gpt-image-2-2026-04-21`](https://ossaihub.com/doctor/openai-image-video-models/) | `gpt-image-2.6-sunburst` |
| 2027-02-26 | OpenAI | [`whisper-1`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe`, `gpt-4o-transcribe-diarize`](https://ossaihub.com/doctor/openai-whisper-1-and-transcribe/) | `gpt-transcribe` |
| 2027-03-15 | Google | [`gemini-2.5-flash-image`](https://ossaihub.com/doctor/google-image-video-models/) | `gemini-3.1-flash-lite-image` |
| 2027-04-01 | OpenAI | [`gpt-5.1`, `gpt-5.3-codex`, `gpt-5.4-nano`](https://ossaihub.com/doctor/openai-gpt-5-1-and-5-4-nano/) | `gpt-6.2-sol`, `gpt-6-luna` |
| 2027-04-30 | Mistral AI | [`mistral-large-2512`, `mistral-medium-3-5`](https://ossaihub.com/doctor/mistral-large-medium/) | none named |
| 2027-05-07 | Google | [`gemini-3.1-flash-lite`](https://ossaihub.com/doctor/google-gemini-preview-models/) | `gemini-3.5-flash-lite` |
| 2027-06-01 | OpenAI | [`gpt-realtime-2`, `gpt-live-1`](https://ossaihub.com/doctor/openai-realtime-audio-models/) | `gpt-realtime-2.1`, `gpt-live-1.1` |
| 2028-05-14 | Google | [`gemini-embedding-001`](https://ossaihub.com/doctor/google-embedding-models/) | `gemini-embedding-2` |
<!-- calendar:end -->

Already-retired models (Claude 1/2/3.x, GPT-3.5, GPT-4, o1, Gemini 1.x and 2.0, Mistral 7B/Mixtral API, and more) are in the tables too, and are reported as errors.

Where a provider's listed replacement has itself been retired or has an end date, the table follows the provider's list to the next model.

### Used, listed or only mentioned

A project is full of model names that are not model settings. The doctor sorts each one into four kinds, so an error always means "this call fails":

| | Examples | Reported as |
| --- | --- | --- |
| **Used**: the name is sent to the API | `model="gpt-4o"`, `"model": "gpt-4o"`, `model: gpt-4o`, `--model gpt-4o`, `OPENAI_MODEL=gpt-4o`, `ChatOpenAI("gpt-4o")`, `init_chat_model("openai:gpt-4o")`, `fallbacks = [...]`, a `models:` list in a config file | **error** once the model is shut down, **warning** in its last 90 days |
| **Listed**: the name sits in a table or a check | `PRICES = {"gpt-4o": 2.5}`, `MODELS = ["gpt-4o", "gpt-4o-mini"]`, `if model == "gpt-4o"`, `type Model = 'gpt-4o' \| 'gpt-4o-mini'`, a row in a catalog of models | one **note** per provider, however many names the tables hold |
| **Shown as an example**: a setting written for people to read | `model="gpt-4o"` in a docstring, in `help="..."` text or in an error message | one **note** per provider |
| **Mentioned**: nothing reads it as a model | a link to `/glossary/gpt-4o/`, `{"slug": "gpt-4o"}`, `"gpt-4o.json"`, `print("We use gpt-4o")`, `name.startswith("gpt-4")`, `"gpt-4" in name`, comments, Markdown | not reported |

A model used in a test (a `tests/` folder, a `test_*.py` or `*.test.ts` file, an `assert` line) is a note too: a test that calls the real API fails, a test that mocks it keeps passing. Database migrations are skipped.

**Cloud platforms keep their own dates.** A model reached through Amazon Bedrock (`anthropic.claude-...-v1:0`), Google Cloud Vertex AI (`claude-...@20241022`), Azure OpenAI (a deployment) or GitHub Models can outlive the provider's own API, or end sooner. Those are reported as a **note** that tells you to look up the platform's date. They don't fail the run and are never auto-fixed.

### Rules

<!-- rules:start -->
**Security** (12)

- [`litellm-compromised-release`](https://ossaihub.com/doctor/litellm-compromised-release/) A compromised LiteLLM release is pinned
- [`hardcoded-ai-api-key`](https://ossaihub.com/doctor/hardcoded-ai-api-key/) An AI provider API key is written in the code
- [`ai-key-in-browser-bundle`](https://ossaihub.com/doctor/ai-key-in-browser-bundle/) An AI API key is exposed to the browser
- [`ollama-exposed-without-auth`](https://ossaihub.com/doctor/ollama-exposed-without-auth/) Ollama is reachable from other machines without authentication
- [`sql-agent-write-access`](https://ossaihub.com/doctor/sql-agent-write-access/) An LLM SQL agent may be able to change or delete data
- [`smolagents-local-executor`](https://ossaihub.com/doctor/smolagents-local-executor/) smolagents runs model-written code on this machine
- [`langchain-dangerous-code-execution`](https://ossaihub.com/doctor/langchain-dangerous-code-execution/) A LangChain tool is allowed to run model-written code
- [`mcp-server-unpinned-npx`](https://ossaihub.com/doctor/mcp-server-unpinned-npx/) An MCP server is launched with npx -y and no version
- [`gradio-public-share-link`](https://ossaihub.com/doctor/gradio-public-share-link/) A Gradio app opens a public share link
- [`torch-load-pickle`](https://ossaihub.com/doctor/torch-load-pickle/) torch.load is told to unpickle arbitrary objects
- [`letta-retired-python-server`](https://ossaihub.com/doctor/letta-retired-python-server/) Letta's Python server and V1 SDK are retired
- [`vllm-api-key-only`](https://ossaihub.com/doctor/vllm-api-key-only/) vLLM is protected only by --api-key

**Provider APIs** (12)

- [`openai-assistants-api-shutdown`](https://ossaihub.com/doctor/openai-assistants-api-shutdown/) OpenAI Assistants API was shut down on 2026-08-26
- [`openai-fine-tuning-api-shutdown`](https://ossaihub.com/doctor/openai-fine-tuning-api-shutdown/) OpenAI's self-serve fine-tuning API was shut down on 2026-12-15
- [`openai-saved-prompts-shutdown`](https://ossaihub.com/doctor/openai-saved-prompts-shutdown/) OpenAI reusable prompt objects were shut down on 2026-11-30
- [`openai-evals-api-shutdown`](https://ossaihub.com/doctor/openai-evals-api-shutdown/) OpenAI Evals API was shut down on 2026-11-30
- [`openai-realtime-beta-header`](https://ossaihub.com/doctor/openai-realtime-beta-header/) The OpenAI-Beta: realtime=v1 interface was shut down
- [`openai-python-v0-api`](https://ossaihub.com/doctor/openai-python-v0-api/) Code uses the openai v0 API removed in openai 1.0
- [`tiktoken-gpt-6-keyerror`](https://ossaihub.com/doctor/tiktoken-gpt-6-keyerror/) tiktoken has no tokenizer mapping for GPT-6
- [`gpt-6-temperature-without-effort-none`](https://ossaihub.com/doctor/gpt-6-temperature-without-effort-none/) temperature is sent to a GPT-6 model without reasoning effort "none"
- [`gpt-6-max-tokens`](https://ossaihub.com/doctor/gpt-6-max-tokens/) max_tokens is sent to a GPT-6 model
- [`anthropic-sampling-params-removed`](https://ossaihub.com/doctor/anthropic-sampling-params-removed/) temperature, top_p or top_k is sent to Claude
- [`anthropic-budget-tokens`](https://ossaihub.com/doctor/anthropic-budget-tokens/) Claude extended thinking uses budget_tokens
- [`anthropic-legacy-text-completions`](https://ossaihub.com/doctor/anthropic-legacy-text-completions/) Code uses Claude's legacy Text Completions API

**Libraries** (29)

- [`langchain-v1-removed-imports`](https://ossaihub.com/doctor/langchain-v1-removed-imports/) Imports that LangChain 1.0 removed from the langchain package
- [`langgraph-create-react-agent-moved`](https://ossaihub.com/doctor/langgraph-create-react-agent-moved/) langgraph.prebuilt.create_react_agent is deprecated
- [`langchain-community-sunset`](https://ossaihub.com/doctor/langchain-community-sunset/) langchain-community is being sunset
- [`qdrant-search-removed`](https://ossaihub.com/doctor/qdrant-search-removed/) qdrant-client search() was removed
- [`ollama-python-embeddings-deprecated`](https://ossaihub.com/doctor/ollama-python-embeddings-deprecated/) ollama.embeddings() is deprecated
- [`llamaparse-package-deprecated`](https://ossaihub.com/doctor/llamaparse-package-deprecated/) llama-parse / llama-cloud-services packages are deprecated
- [`llamaindex-legacy-imports`](https://ossaihub.com/doctor/llamaindex-legacy-imports/) Pre-0.10 LlamaIndex imports or ServiceContext
- [`pinecone-init-removed`](https://ossaihub.com/doctor/pinecone-init-removed/) pinecone.init() was removed
- [`weaviate-v3-client`](https://ossaihub.com/doctor/weaviate-v3-client/) Weaviate v3 client API
- [`chroma-legacy-settings`](https://ossaihub.com/doctor/chroma-legacy-settings/) Pre-0.4 Chroma client settings
- [`google-generativeai-legacy-sdk`](https://ossaihub.com/doctor/google-generativeai-legacy-sdk/) Google's legacy Gemini SDK is in use
- [`trl-ppo-trainer-removed`](https://ossaihub.com/doctor/trl-ppo-trainer-removed/) TRL's PPOTrainer and value-head models were removed
- [`trl-tokenizer-argument`](https://ossaihub.com/doctor/trl-tokenizer-argument/) A TRL trainer gets tokenizer= instead of processing_class=
- [`transformers-evaluation-strategy`](https://ossaihub.com/doctor/transformers-evaluation-strategy/) TrainingArguments uses evaluation_strategy
- [`transformers-torch-dtype`](https://ossaihub.com/doctor/transformers-torch-dtype/) from_pretrained uses torch_dtype
- [`semantic-kernel-planners-removed`](https://ossaihub.com/doctor/semantic-kernel-planners-removed/) Semantic Kernel planners were removed
- [`autogen-agentchat-archived`](https://ossaihub.com/doctor/autogen-agentchat-archived/) Microsoft AutoGen is archived
- [`autogen-classic-api`](https://ossaihub.com/doctor/autogen-classic-api/) AutoGen classic API (pyautogen / AG2 Classic) is in maintenance mode
- [`nemo-guardrails-llmrails-deprecated`](https://ossaihub.com/doctor/nemo-guardrails-llmrails-deprecated/) NeMo Guardrails LLMRails is deprecated
- [`mem0-default-config-dead-model`](https://ossaihub.com/doctor/mem0-default-config-dead-model/) mem0 Memory() with default settings calls a shut-down model
- [`argilla-v1-api`](https://ossaihub.com/doctor/argilla-v1-api/) Argilla 1.x API
- [`tgi-maintenance-mode`](https://ossaihub.com/doctor/tgi-maintenance-mode/) Text Generation Inference (TGI) is in maintenance mode
- [`helicone-proxy-maintenance`](https://ossaihub.com/doctor/helicone-proxy-maintenance/) Helicone's OpenAI proxy is no longer actively developed
- [`vercel-ai-sdk-max-tokens`](https://ossaihub.com/doctor/vercel-ai-sdk-max-tokens/) AI SDK option maxTokens was renamed
- [`vercel-ai-sdk-data-stream-response`](https://ossaihub.com/doctor/vercel-ai-sdk-data-stream-response/) AI SDK toDataStreamResponse() is gone
- [`vercel-ai-sdk-tool-parameters`](https://ossaihub.com/doctor/vercel-ai-sdk-tool-parameters/) AI SDK tool() uses parameters instead of inputSchema
- [`vercel-ai-sdk-step-count`](https://ossaihub.com/doctor/vercel-ai-sdk-step-count/) AI SDK maxSteps was replaced by stopWhen
- [`vercel-ai-sdk-step-count-renamed`](https://ossaihub.com/doctor/vercel-ai-sdk-step-count-renamed/) AI SDK 7 renamed stepCountIs to isStepCount
- [`copilotkit-v1-hooks`](https://ossaihub.com/doctor/copilotkit-v1-hooks/) CopilotKit v1 hooks are deprecated

**Testing** (1)

- [`respx-cannot-mock-openai-v3`](https://ossaihub.com/doctor/respx-cannot-mock-openai-v3/) respx mocks don't intercept openai-python 3.x

**Privacy and telemetry** (14)

- [`openai-responses-store-default`](https://ossaihub.com/doctor/openai-responses-store-default/) OpenAI keeps Responses API state for 30 days by default
- [`telemetry-unstructured`](https://ossaihub.com/doctor/telemetry-unstructured/) unstructured sends usage pings
- [`telemetry-ragas`](https://ossaihub.com/doctor/telemetry-ragas/) Ragas sends usage telemetry
- [`telemetry-deepeval`](https://ossaihub.com/doctor/telemetry-deepeval/) DeepEval sends telemetry
- [`telemetry-promptfoo`](https://ossaihub.com/doctor/telemetry-promptfoo/) promptfoo sends telemetry
- [`telemetry-mem0`](https://ossaihub.com/doctor/telemetry-mem0/) mem0 sends telemetry
- [`telemetry-gradio`](https://ossaihub.com/doctor/telemetry-gradio/) Gradio sends analytics
- [`telemetry-streamlit`](https://ossaihub.com/doctor/telemetry-streamlit/) Streamlit collects usage statistics
- [`telemetry-agno`](https://ossaihub.com/doctor/telemetry-agno/) Agno sends telemetry
- [`telemetry-pydantic-ai`](https://ossaihub.com/doctor/telemetry-pydantic-ai/) Pydantic AI checks for new versions online
- [`telemetry-openai-agents-tracing`](https://ossaihub.com/doctor/telemetry-openai-agents-tracing/) OpenAI Agents SDK uploads traces to OpenAI by default
- [`telemetry-copilotkit`](https://ossaihub.com/doctor/telemetry-copilotkit/) CopilotKit sends telemetry
- [`telemetry-crewai`](https://ossaihub.com/doctor/telemetry-crewai/) CrewAI sends telemetry
- [`telemetry-mlflow`](https://ossaihub.com/doctor/telemetry-mlflow/) MLflow 3 sends usage telemetry
<!-- rules:end -->

## Fixes

```bash
npx ossaihub-doctor --fix             # safe fixes only
npx ossaihub-doctor --fix --dry-run   # show the diff, write nothing
npx ossaihub-doctor --fix --unsafe    # also fixes that change working code
```

**Safe fixes** can't break code that works today. They swap a model ID that already returns errors for the replacement on the provider's list, and re-pin compromised packages to clean versions.

**Unsafe fixes** change code that still works: swapping a model that shuts down next month, binding Ollama to localhost, renaming a library argument that needs a newer version. Review them with `git diff` and run your tests.

A model ID is only rewritten where it is the value of a model setting: `model="..."`, `--model ...`, `OPENAI_MODEL=...`, `model: ...`. The fixer leaves these alone, and you get the fix steps and a link instead:

- lists, price tables, comparisons and type definitions (`MODELS = [...]`, `PRICES = {...}`, `if model == "..."`)
- examples in docstrings, help text and messages
- tests, fixtures and mocks, where another line may still expect the old name
- models served through Amazon Bedrock, Vertex AI or Azure OpenAI, and IDs with a gateway prefix such as `openrouter/`
- notebooks, symlinks, and anything that needs a human decision (moving off the Assistants API, picking a new Mistral model)

## Time machine

Deadlines are computed from today. Pass `--as-of` to see the future:

```bash
npx ossaihub-doctor --as-of 2027-01-15   # the day after GPT-4o shuts down
```

For a model your code uses, a shutdown already past is an **error**, one within 90 days is a **warning**, a later one is a **note**. A name that is only listed, shown in an example or used in tests stays a note.

## Health score and badge

Each distinct problem lowers the score: a critical one by 35%, an error by 12%, a warning by 5%, a note by 1% (notes count at most five times). The same problem in 40 files counts once, and a price table that lists thirty retired models is one note, not thirty errors. 90+ is healthy.

```bash
npx ossaihub-doctor --badge
```

prints a README badge like [![OSSAIHub - Repo Doctor: 100/100](https://img.shields.io/badge/OSSAIHub_--_Repo_Doctor-100%2F100-brightgreen)](https://ossaihub.com/doctor/). It's a snapshot, so re-run it (or use the GitHub Action) to keep it honest.

## Turn off telemetry in one paste

Many AI libraries phone home by default. Repo Doctor knows the opt-out switch for the ones it finds:

```bash
npx ossaihub-doctor --telemetry-env >> .env
```

## Use it in CI

**GitHub Action** (adds a summary to every run and fails on errors):

```yaml
# .github/workflows/ai-doctor.yml
name: AI doctor
on: [push, pull_request]
jobs:
  doctor:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write   # only needed for the SARIF upload
    steps:
      - uses: actions/checkout@v7
      - uses: chadcorp/ossaihub-doctor@v0
        with:
          fail-on: error        # critical | error | warn | info | none
      # Optional: show findings inline in pull requests (GitHub code scanning)
      - uses: github/codeql-action/upload-sarif@v4
        if: always()
        with:
          sarif_file: ossaihub-doctor.sarif
```

**Any CI**:

```bash
npx --yes ossaihub-doctor@0 --fail-on error
npx --yes ossaihub-doctor@0 --sarif --output doctor.sarif --fail-on none
npx --yes ossaihub-doctor@0 --markdown --output doctor.md   # for PR comments
```

**pre-commit**:

```yaml
repos:
  - repo: https://github.com/chadcorp/ossaihub-doctor
    rev: v0.2.0
    hooks:
      - id: ossaihub-doctor
```

Exit codes: `0` clean (below `--fail-on`), `1` findings at or above `--fail-on` (default `error`), `2` bad usage.

## Configure

Silence a single line with a comment:

```python
model = "gpt-4o"  # doctor-ignore: openai-gpt-4o-gpt-4-1
# doctor-ignore-next-line
LEGACY = "claude-2.1"
```

Or add `.ossaihub-doctor.json` to the repo root:

```json
{
  "ignore": ["vendor/", "examples/**"],
  "disable": ["telemetry-streamlit"],
  "failOn": "error"
}
```

Comments and docstrings are skipped (a key left in a comment is still reported, and a `model="..."` example in a docstring is a note). Markdown files, JavaScript and other non-Python lock files (`package-lock.json`, `yarn.lock`, `Cargo.lock` and the like), recorded HTTP traffic (`cassettes/`) and snapshot folders (`__snapshots__/`) are not scanned, and symlinks are never followed.

## All options

```
--fix                 Apply safe fixes
--unsafe              With --fix: also apply fixes that change working code
--dry-run             With --fix: show the changes without writing them
--as-of <date>        Pretend today is YYYY-MM-DD
--json | --sarif | --markdown
--output <file>       Write the report to a file
--fail-on <level>     critical, error (default), warn, info, none
--ignore <glob>       Skip paths (repeatable)
--disable <rule-id>   Turn a rule off (repeatable, comma-separated)
--only <rule-id>      Run only these rules
--badge               Print a README badge with your score
--telemetry-env       Print env lines that turn off telemetry
--rules               List every rule
--explain <rule-id>   Explain one rule, with before/after and source
--quiet               Summary only
--no-color            Plain output (NO_COLOR works too)
```

## Privacy

Repo Doctor makes **no network calls** and sends **no telemetry**. It reads files, runs `git ls-files` to respect `.gitignore`, and prints a report. API keys it finds are redacted in every output format.

## How rules work

Rules are data, not code: [`rules/models.json`](rules/models.json) (model shutdown tables) and [`rules/rules.json`](rules/rules.json) (everything else). Each rule has a pattern, a fix, a source URL, a checked date, and `bad`/`good` examples. The test suite fails if a rule misses its own bad example or fires on a good one, and checks that every model ID resolves to exactly itself (`gpt-4o-mini` is never read as `gpt-4o`). Before each release the rules are also run against the source of dozens of popular AI packages (LangChain, LiteLLM, CrewAI, aider, DSPy and others) to look for false alarms.

Rules are re-checked against vendor deprecation pages every month. Spotted a shutdown or a breaking change we don't cover, or a false alarm? [Open an issue](https://github.com/chadcorp/ossaihub-doctor/issues/new/choose) with the source link or the snippet, or see [CONTRIBUTING.md](CONTRIBUTING.md) to add the rule yourself. To report a security problem in the tool itself, see [SECURITY.md](SECURITY.md).

## Programmatic use

```js
import { loadRules, scanProject, score } from 'ossaihub-doctor';

const { rules } = loadRules();
const result = scanProject('/path/to/repo', { rules });
console.log(score(result.findings).value, result.findings.length);
```

## Made by OSS AI Hub

Repo Doctor is built and maintained by [OSS AI Hub](https://ossaihub.com), a directory of 2,400+ open-source AI tools with tested [code starters](https://ossaihub.com/code/), a [glossary](https://ossaihub.com/glossary/), a [VRAM calculator](https://ossaihub.com/vram-calculator/) and ["What can I run?"](https://ossaihub.com/what-can-i-run/). The fixes it suggests link to working examples there.

MIT licensed.
