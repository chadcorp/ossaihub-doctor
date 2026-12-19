// A model name is reported only where it is used as a model setting, not where it is merely mentioned
// (a URL, a page slug, a file name, a sentence). These cases pin that behaviour down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, symlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { loadRules } from '../src/rules.js';
import { scanText, scanProject, commentLineRegex, trailingCommentStart } from '../src/engine.js';
import { fileKinds } from '../src/files.js';
import { applyFixes, planFixes } from '../src/fix.js';
import { score, problemKey, groupTitle } from '../src/score.js';

const { rules } = loadRules();
const models = rules.filter((r) => r.kind === 'model');
const AS_OF = '2026-12-15';

/** Scan one text and describe each finding as "L<line>:<id>[@platform][ fix|FIXsafe]". */
function scan(file, text, only = models) {
  const { findings } = scanText({ rel: file, kinds: fileKinds(file), text, rules: only, asOf: AS_OF });
  return findings
    .sort((a, b) => a.line - b.line || a.column - b.column)
    .map((f) => (f.model
      ? `L${f.line}:${f.model.id}${f.model.via ? `@${f.model.via}` : ''}${f.autofix ? (f.autofix.safe ? ' FIXsafe' : ' fix') : ''}`
      : `L${f.line}:${f.ruleId}`));
}

const USES = [
  // Python
  ['app.py', 'client.chat.completions.create(model="gpt-4o")', ['L1:gpt-4o fix']],
  ['app.py', 'b = "openai/gpt-4o"', ['L1:gpt-4o']],
  ['app.py', 'llm = init_chat_model("openai:gpt-4o")', ['L1:gpt-4o']],
  ['app.py', 'MODEL = os.getenv("OPENAI_MODEL", "gpt-4o")', ['L1:gpt-4o fix']],
  ['app.py', 'def run(model: str = "gpt-4o"):', ['L1:gpt-4o fix']],
  ['app.py', 'MODELS = ["gpt-4o", "gpt-4o-mini"]', ['L1:gpt-4o', 'L1:gpt-4o-mini']],
  ['app.py', 'PRICES = {"gpt-4o": 2.5}', ['L1:gpt-4o']],
  ['app.py', 'if resp.model == "gpt-4o":', ['L1:gpt-4o']],
  ['app.py', 'os.system("llm -m gpt-4o hi")', ['L1:gpt-4o fix']],
  ['app.py', 'r = requests.get(f"{base}/chat?model=gpt-4o&x=1")', ['L1:gpt-4o fix']],
  ['app.py', 'body = "{\\"model\\": \\"gpt-4o\\"}"', ['L1:gpt-4o']],
  ['app.py', 'x = "ft:gpt-4o-mini-2024-07-18:acme::abc123"', ['L1:gpt-4o-mini-2024-07-18']],
  ['app.py', 'u = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-pro:generateContent?key=x"', ['L1:gemini-1.5-pro']],
  ['app.py', 'import openai\nllm = ChatOpenAI("o3")', ['L2:o3']],
  ['app.py', 'model="o3"', ['L1:o3 FIXsafe']],
  ['app.py', 'def ask():\n    """Example:\n\n        client.create(model="gpt-4o")\n    """', ['L4:gpt-4o']],
  // TypeScript
  ['app.ts', "const m = process.env.OPENAI_MODEL || 'gpt-4o';", ['L1:gpt-4o fix']],
  ['app.ts', "type Model = 'gpt-4o' | 'gpt-4o-mini';", ['L1:gpt-4o', 'L1:gpt-4o-mini']],
  ['app.ts', 'export const MODELS = [\n  "claude-3-opus",\n  "gpt-4o",\n];', ['L2:claude-3-opus', 'L3:gpt-4o']],
  ['app.ts', 'const m = `gpt-4o`;', ['L1:gpt-4o']],
  // Config, data, Docker, shell
  ['config.yaml', 'model: gpt-4o', ['L1:gpt-4o fix']],
  ['config.yaml', 'llm: gpt-4o', ['L1:gpt-4o fix']],
  ['config.yaml', 'models:\n  - gpt-4o\n  - gpt-4o-mini', ['L2:gpt-4o', 'L3:gpt-4o-mini']],
  ['config.yaml', 'models:\n- gpt-4o', ['L2:gpt-4o']],
  ['config.yaml', 'providers:\n  - openai:gpt-4o-mini', ['L2:gpt-4o-mini']],
  ['config.yaml', 'model:\n  name: gpt-4o', ['L2:gpt-4o']],
  ['config.yaml', 'model: ${MODEL:-gpt-4o}', ['L1:gpt-4o fix']],
  ['.env', 'OPENAI_MODEL=gpt-4o\nSITE=https://x.com/gpt-4o', ['L1:gpt-4o fix']],
  ['run.sh', 'python run.py \\\n  --model gpt-4o \\\n  --out x', ['L2:gpt-4o fix']],
  ['run.sh', 'curl https://api.openai.com/v1/chat/completions -d \'{"model": "gpt-4o"}\'', ['L1:gpt-4o fix']],
  ['Dockerfile', 'ENV OPENAI_MODEL gpt-4o\nENV MODEL=gpt-4o', ['L1:gpt-4o fix', 'L2:gpt-4o fix']],
  ['pyproject.toml', '[tool.x.model]\nname = "gpt-4o"\n[other]\nname = "gpt-4o"', ['L2:gpt-4o']],
  ['data.json', '{\n "slug": "gpt-4o",\n "model": "gpt-4o",\n "/glossary/gpt-4o/": 1,\n "gpt-4o": {"in": 1},\n "models": [\n  "gpt-4o"\n ],\n "terms": [\n  "gpt-4o"\n ],\n "code": "create(model=\\"gpt-4o\\")"\n}', ['L3:gpt-4o fix', 'L7:gpt-4o']],
];

const MENTIONS = [
  ['app.py', 'url = "https://ossaihub.com/glossary/gpt-4o/"'],
  ['app.py', 'docs = "https://platform.openai.com/docs/models/gpt-4o"'],
  ['app.py', 'path = "/glossary/gpt-4o"'],
  ['app.py', 'h = "gpt-4o.json"'],
  ['app.py', 'g = "my-gpt-4o-wrapper"'],
  ['app.py', 'print("We use gpt-4o for this")'],
  ['app.py', 'page = {"slug": "gpt-4o", "title": "x"}'],
  ['app.py', '# we used to call gpt-4o here\n# model="gpt-4o"'],
  ['app.py', 'o3 = compute()\nf = "o3"'],
  ['app.py', 'import openai\norg_id = "o1"'],
  ['app.py', 'def ask():\n    """Works with "gpt-4o" and `gpt-4o-mini`."""'],
  ['app.ts', 'export const GLOSSARY_SLUGS = new Set([\n  "claude-3-opus",\n  "gpt-4o",\n]);'],
  ['app.ts', '<a href="/glossary/gpt-4o/">gpt-4o</a>'],
  ['app.ts', '// model: "gpt-4o"\n/* model: "gpt-4o" */'],
  ['config.yaml', 'slug: gpt-4o'],
  ['config.yaml', 'related:\n  - gpt-4o'],
  ['config.yaml', 'description: we like gpt-4o a lot'],
  ['config.yaml', '# model: gpt-4o'],
  ['config.yaml', 'model_list:\n  - model_name: gpt-4o\n    litellm_params:\n      model: openai/gpt-6-luna'],
  ['sitemap.xml', '<loc>https://ossaihub.com/glossary/gpt-4o-mini</loc>'],
  ['lastmod.json', '{\n "/glossary/gpt-4o/": "2026-12-01",\n "/tool/claude-3-opus/": "2026-12-01"\n}'],
];

for (const [file, text, want] of USES) {
  test(`use: ${file}  ${JSON.stringify(text).slice(0, 70)}`, () => assert.deepEqual(scan(file, text), want));
}
for (const [file, text] of MENTIONS) {
  test(`mention: ${file}  ${JSON.stringify(text).slice(0, 70)}`, () => assert.deepEqual(scan(file, text), []));
}

/** Like scan(), but with what the finding is and how loud: "L1:gpt-4/error", "L1:gpt-4/listed", "L1:gpt-4/test". */
function scanRoles(file, text) {
  const { findings } = scanText({ rel: file, kinds: fileKinds(file), text, rules: models, asOf: AS_OF });
  return findings
    .sort((a, b) => a.line - b.line || a.column - b.column)
    .map((f) => `L${f.line}:${f.model.id}/${f.model.role || f.severity}`);
}

test('a name in a list, a table or a comparison is a note; a value that gets sent keeps its severity', () => {
  const listed = [
    ['app.py', 'PRICES = {"gpt-4": 0.03, "gpt-4o": 0.005}', ['L1:gpt-4/listed', 'L1:gpt-4o/listed']],
    ['app.py', 'MODELS = ["gpt-4", "gpt-4o"]', ['L1:gpt-4/listed', 'L1:gpt-4o/listed']],
    ['app.py', 'SUPPORTED = (\n    "gpt-4",\n    "gpt-4o",\n)', ['L2:gpt-4/listed', 'L3:gpt-4o/listed']],
    ['app.py', 'if resp.model == "gpt-4":', ['L1:gpt-4/listed']],
    ['app.py', 'if name in ("gpt-4", "gpt-4o"):', ['L1:gpt-4/listed', 'L1:gpt-4o/listed']],
    ['app.py', 'match name:\n    case "gpt-4":\n        pass', ['L2:gpt-4/listed']],
    ['app.py', 'cost = PRICES["gpt-4"]', ['L1:gpt-4/listed']],
    ['app.py', 'LIMITS = [("gpt-4", 8192), ("gpt-4o", 128000)]', ['L1:gpt-4/listed', 'L1:gpt-4o/listed']],
    ['app.py', 'ALIASES = {\n    "4": "gpt-4",\n}', ['L2:gpt-4/error']],
    ['app.ts', "const CATALOG = [{ id: 'gpt-4', name: 'GPT-4' }];", ['L1:gpt-4/listed']],
    ['app.ts', "type Model = 'gpt-4' | 'gpt-4o';", ['L1:gpt-4/listed', 'L1:gpt-4o/listed']],
    ['prices.json', '{\n "openai/gpt-4": {"in": 30},\n "model": "gpt-4"\n}', ['L2:gpt-4/listed', 'L3:gpt-4/error']],
    ['catalog.yaml', '- name: openai/gpt-4\n  weak_model_name: gpt-4o', ['L1:gpt-4/listed', 'L2:gpt-4o/warn']],
  ];
  for (const [file, text, want] of listed) assert.deepEqual(scanRoles(file, text), want, text);

  const sent = [
    ['app.py', 'llm = ChatOpenAI("gpt-4")', ['L1:gpt-4/error']],
    ['app.py', 'llm = init_chat_model(\n    "gpt-4",\n    temperature=0,\n)', ['L2:gpt-4/error']],
    ['app.py', 'def default_model():\n    return "gpt-4"', ['L2:gpt-4/error']],
    ['app.py', 'fallbacks = ["gpt-4", "gpt-4o"]', ['L1:gpt-4/error', 'L1:gpt-4o/warn']],
    ['app.py', 'client.chat.completions.create(model="gpt-4")', ['L1:gpt-4/error']],
    ['app.ts', "const m = fast ? 'gpt-4' : 'gpt-4o';", ['L1:gpt-4/error', 'L1:gpt-4o/warn']],
    ['config.yaml', 'models:\n  - gpt-4\n  - gpt-4o', ['L2:gpt-4/error', 'L3:gpt-4o/warn']],
  ];
  for (const [file, text, want] of sent) assert.deepEqual(scanRoles(file, text), want, text);

  // A listed name is a note without a date, and is never rewritten.
  const { findings } = scanText({ rel: 'app.py', kinds: fileKinds('app.py'), text: 'PRICES = {"gpt-4": 0.03}', rules: models, asOf: AS_OF });
  assert.equal(findings[0].severity, 'info');
  assert.equal(findings[0].autofix, null);
  assert.equal(findings[0].daysLeft, null);
  assert.match(findings[0].title, /^"gpt-4" is listed here \(shut down on /);
});

test('family checks, prefix lists and examples inside messages are not reported', () => {
  const cases = [
    ['app.py', 'if "gpt-4" in model_name:'],
    ['app.py', 'if "gpt-4" not in model_name and model_name:'],
    ['app.py', 'if "gpt-3.5" in model or "gpt-4" in model:'],
    ['app/migrations/0022_image_model.py', 'field = models.CharField(default="gpt-4", max_length=200)'],
    ['app.py', 'if model.startswith("gpt-4"):'],
    ['app.py', 'if model.startswith(("gpt-4", "gpt-4o")):'],
    ['app.py', 'name = name.replace("gpt-4-turbo-preview", "gpt-4")'],
    ['app.py', 'import openai\nPREFIXES = ("gpt-", "o1", "o3", "chatgpt-")'],
    ['app.py', 'ROUTES = {("gpt-", "gpt-4", "chatgpt-"): "openai"}'],
    ['app.py', 'raise ValueError("Pass a model, e.g. ChatOpenAI(\'gpt-4\')")'],
    ['app.py', 'HELP = "Use a model string such as \'openai:gpt-4o\'."'],
    ['app.py', 'FIELDS = {"default_model_placeholder": "gpt-4"}'],
    ['app.py', 'model: str = Field(examples=["gpt-4"])'],
    ['main.go', 'if strings.HasPrefix(name, "gpt-4") {'],
    ['app.ts', "if (name.startsWith('gpt-4') || name.includes('gpt-4o')) {}"],
  ];
  for (const [file, text] of cases) assert.deepEqual(scanRoles(file, text), [], text);
});

test('a setting shown in a docstring, a help text or a message is an example: a note, never rewritten', () => {
  const examples = [
    ['app.py', 'HELP = "Set llm=\'openai:gpt-4\' to pick the model."', 'L1'],
    ['app.py', 'def ask():\n    """Usage:\n\n        llm = LLM(model="gpt-4")\n    """', 'L4'],
    ['app.py', 'raise RuntimeError(\n    \'  - Pass a different model: Memory(llm="openai/gpt-4")\\n\'\n)', 'L2'],
    ['cli.py', 'p.add_argument("-m", help=\'Model to use (can be repeated, e.g., -m openai:gpt-4 -m x). \')', 'L1'],
    ['app.ts', 'throw new Error(`Unknown model. Try createAgent({ model: "x" }) or model="gpt-4".`);', 'L1'],
  ];
  for (const [file, text, line] of examples) {
    assert.deepEqual(scanRoles(file, text), [`${line}:gpt-4/example`], text);
    assert.ok(!scan(file, text)[0].includes('fix'), text);
  }
  // A request body or a command line inside a string is sent as it is: a real use.
  const sent = [
    ['app.py', 'body = \'{"model": "gpt-4"}\''],
    ['app.py', 'subprocess.run("aider --model gpt-4 --yes", shell=True)'],
    ['app.py', 'body = "{\\"model\\": \\"gpt-4\\"}"'],
  ];
  for (const [file, text] of sent) assert.deepEqual(scanRoles(file, text), ['L1:gpt-4/error'], text);
  // A table of retired models and their replacements is a record, not a setting.
  assert.deepEqual(scanRoles('deprecations.py', 'ROWS = [\n    Row(retired=date(2024, 1, 4), replacement="gpt-4"),\n]'), ['L2:gpt-4/listed']);
});

test('a model in a test is a note: only a test that calls the real API fails', () => {
  for (const file of ['tests/test_app.py', 'src/app.test.ts', 'conftest.py']) {
    assert.deepEqual(scanRoles(file, 'resp = client.create(model="gpt-4")'), ['L1:gpt-4/test'], file);
  }
  // Assertions and test attributes inside a source file count as tests too.
  assert.deepEqual(scanRoles('src/app.py', 'assert pick_model() == "gpt-4"'), ['L1:gpt-4/listed']);
  assert.deepEqual(scanRoles('src/lib.rs', 'assert_eq!(pick(), "gpt-4");'), ['L1:gpt-4/test']);
  assert.deepEqual(scanRoles('src/lib.rs', '#[case::old("gpt-4", true)]'), ['L1:gpt-4/test']);
  const { findings } = scanText({ rel: 'tests/test_app.py', kinds: fileKinds('tests/test_app.py'), text: 'resp = client.create(model="gpt-4")', rules: models, asOf: AS_OF });
  assert.equal(findings[0].severity, 'info');
  assert.equal(findings[0].autofix, null);
  assert.match(findings[0].title, /^"gpt-4" is used in a test \(shut down on /);
});

test('listed and test-only names are one problem per rule and barely move the score', () => {
  const table = 'PRICES = {\n' + ['gpt-4', 'gpt-4-32k', 'gpt-4-turbo', 'gpt-3.5-turbo', 'gpt-4o', 'gpt-4o-mini', 'claude-3-opus-20240229', 'claude-2.1']
    .map((id) => `    "${id}": 1.0,`).join('\n') + '\n}';
  const { findings } = scanText({ rel: 'prices.py', kinds: fileKinds('prices.py'), text: table, rules: models, asOf: AS_OF });
  assert.equal(findings.length, 8);
  assert.ok(findings.every((f) => f.severity === 'info'));
  const keys = new Set(findings.map(problemKey));
  assert.ok(keys.size < findings.length, 'names from one rule share a problem');
  assert.ok([...keys].every((k) => k.endsWith(':listed')));
  assert.ok(score(findings).value >= 95, `score ${score(findings).value}`);
  const legacy = findings.filter((f) => f.ruleId === 'openai-legacy-chat-models');
  assert.match(groupTitle(legacy), /^4 OpenAI model names with a shutdown date are listed here: /);
  assert.equal(groupTitle(legacy.slice(0, 1)), legacy[0].title);
  // One real setting still counts in full.
  const used = scanText({ rel: 'app.py', kinds: fileKinds('app.py'), text: 'client.create(model="gpt-4")', rules: models, asOf: AS_OF }).findings;
  assert.equal(score(used).value, 88);
});

test('a cloud platform\'s copy of a model is a note, not an error, and is never rewritten', () => {
  const cases = [
    ['app.py', 'c = "anthropic.claude-3-haiku-20240307-v1:0"', 'L1:claude-3-haiku-20240307@Amazon Bedrock'],
    ['app.py', 'c = "us.anthropic.claude-3-5-sonnet-20241022-v2:0"', 'L1:claude-3-5-sonnet-20241022@Amazon Bedrock'],
    ['app.py', 'm = "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-3-sonnet-20240229-v1:0"', 'L1:claude-3-sonnet-20240229@Amazon Bedrock'],
    ['app.py', 'd = "claude-3-5-sonnet-v2@20241022"', 'L1:claude-3-5-sonnet@Google Cloud Vertex AI'],
    ['app.py', 'azure_deployment="gpt-4o"', 'L1:gpt-4o@Azure OpenAI'],
    ['app.py', 'from openai import AzureOpenAI\nclient.chat.completions.create(model="gpt-4o")', 'L2:gpt-4o@Azure OpenAI'],
    ['.env', 'AZURE_OPENAI_DEPLOYMENT=gpt-4o', 'L1:gpt-4o@Azure OpenAI'],
  ];
  for (const [file, text, want] of cases) {
    assert.deepEqual(scan(file, text), [want], text);
    const { findings } = scanText({ rel: file, kinds: fileKinds(file), text, rules: models, asOf: AS_OF });
    assert.equal(findings[0].severity, 'info', text);
    assert.equal(findings[0].date, null, text);
    assert.equal(findings[0].autofix, null, text);
    assert.match(findings[0].title, /through /);
  }
  // A file that also builds a first-party client keeps the normal finding.
  assert.deepEqual(scan('app.py', 'from openai import AzureOpenAI, OpenAI\nc = OpenAI()\nc.responses.create(model="gpt-4o")'), ['L3:gpt-4o fix']);
});

test('tests and fixtures are reported but never rewritten', () => {
  assert.deepEqual(scan('src/app.py', 'resp = client.create(model="gpt-4")'), ['L1:gpt-4 FIXsafe']);
  for (const file of ['tests/test_app.py', 'test/fixtures/reply.json', 'src/app.test.ts', 'src/__mocks__/openai.ts', 'conftest.py']) {
    const text = file.endsWith('.json') ? '{"model": "gpt-4"}' : 'resp = client.create(model="gpt-4")';
    assert.deepEqual(scan(file, text), ['L1:gpt-4'], file);
  }
});

test('a model named twice on one line is one finding, unless both can be fixed', () => {
  assert.deepEqual(
    scan('prices.js', "const ROWS = [\n  { id: 'gpt-4o-mini', name: 'GPT-4o mini', api_id: 'gpt-4o-mini', input: 0.15 },\n];"),
    ['L2:gpt-4o-mini'],
  );
  // Two different models on one line are two findings.
  assert.deepEqual(scan('prices.js', "const IDS = ['gpt-4o-mini', 'gpt-4o'];"), ['L1:gpt-4o-mini', 'L1:gpt-4o']);
  // Two settings on one line are both kept, so --fix rewrites both.
  assert.deepEqual(
    scan('app.py', 'run(model="gpt-4", fallback_model="gpt-4")'),
    ['L1:gpt-4 FIXsafe', 'L1:gpt-4 FIXsafe'],
  );
});

test('comment lines are skipped in each language, but a shell "--model" line is not a comment', () => {
  const pick = (ids) => rules.filter((r) => ids.includes(r.id));
  assert.deepEqual(scan('app.py', 'import argilla as rg\n# rg.init(api_url=u)', pick(['argilla-v1-api'])), []);
  assert.deepEqual(scan('app.py', 'import argilla as rg\nrg.init(api_url=u)', pick(['argilla-v1-api'])), ['L2:argilla-v1-api']);
  assert.deepEqual(scan('app.ts', "// useCopilotAction({ name: 'x' })\n/* useCopilotAction({}) */", pick(['copilotkit-v1-hooks'])), []);
  assert.ok(commentLineRegex('a.lua', fileKinds('a.lua')).test('-- note'));
  assert.equal(commentLineRegex('run.sh', fileKinds('run.sh')).test('  --model gpt-4o \\'), false);
  assert.equal(commentLineRegex('data.json', fileKinds('data.json')), null);
});

test('a comment after code on the same line is skipped too', () => {
  assert.deepEqual(scan('app.py', 'x = pick(models)  # was model="gpt-4o"'), []);
  assert.deepEqual(scan('app.py', 'url = "https://x.dev/#top"; m = create(model="gpt-4o")'), ['L1:gpt-4o fix']);
  assert.deepEqual(scan('app.py', 'tag = "#1"; m = create(model="gpt-4o")  # note'), ['L1:gpt-4o fix']);
  assert.deepEqual(scan('app.ts', 'const m = pick(models); // "openai/gpt-4o" names itself'), []);
  assert.deepEqual(scan('app.ts', 'const u = "https://x.dev/a"; const m = { model: "gpt-4o" };'), ['L1:gpt-4o fix']);
  assert.deepEqual(scan('config.yaml', 'model: gpt-6-luna  # was gpt-4o, model: gpt-4o'), []);
  assert.deepEqual(scan('config.yaml', 'model: gpt-4o  # the default'), ['L1:gpt-4o fix']);
  assert.deepEqual(scan('run.sh', 'echo "$#"; llm --model gpt-4o'), ['L1:gpt-4o fix']);
  assert.equal(trailingCommentStart('a = "it\'s # not"  # yes', { hash: 'any' }), 18);
  assert.equal(trailingCommentStart("don't stop # here", { hash: 'word' }), -1);
});

test('a key in a comment is still reported', () => {
  const secret = rules.filter((r) => r.id === 'hardcoded-ai-api-key');
  const key = `sk-proj-${'Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7cDe0fGh3i'}`;
  assert.deepEqual(scan('app.py', `# old: OpenAI(api_key="${key}")`, secret), ['L1:hardcoded-ai-api-key']);
  assert.deepEqual(scan('app.py', `c = OpenAI()  # was api_key="${key}"`, secret), ['L1:hardcoded-ai-api-key']);
  assert.deepEqual(scan('app.py', `"""\nOpenAI(api_key="${key}")\n"""`, secret), ['L2:hardcoded-ai-api-key']);
});

test('docstrings are not scanned by pattern rules', () => {
  const v0 = rules.filter((r) => r.id === 'openai-python-v0-api');
  assert.deepEqual(scan('app.py', 'def f():\n    """\n    openai.ChatCompletion.create(model=m)\n    """\n    return 1', v0), []);
  assert.deepEqual(scan('app.py', 'def f():\n    """Doc."""\n    return openai.ChatCompletion.create(model=m)', v0), ['L3:openai-python-v0-api']);
});

test('a pattern that starts with "^\\s*" points at the import, not at the blank line above it', () => {
  const lc = rules.filter((r) => r.id === 'langgraph-create-react-agent-moved');
  assert.deepEqual(scan('app.py', 'import os\n\n\nfrom langgraph.prebuilt import create_react_agent\n', lc), ['L4:langgraph-create-react-agent-moved']);
});

test('text stored in a JSON string is content, except for keys', () => {
  const article = JSON.stringify({ title: 'Old API', body: 'Before:\nresp = openai.ChatCompletion.create(model="gpt-4o")\nprint(resp)' }, null, 1);
  assert.deepEqual(scan('posts.json', article), []);
  const secret = rules.filter((r) => r.id === 'hardcoded-ai-api-key');
  const leak = JSON.stringify({ body: `line one\nOPENAI_API_KEY=sk-proj-${'Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7cDe0fGh3i'}\n` }, null, 1);
  assert.deepEqual(scan('posts.json', leak, secret), ['L2:hardcoded-ai-api-key']);
});

test('import rules read code, dependency rules read dependency files', () => {
  const gradio = rules.filter((r) => r.id === 'telemetry-gradio');
  assert.deepEqual(scan('app.py', 'import gradio as gr', gradio), ['L1:telemetry-gradio']);
  assert.deepEqual(scan('app.py', 'import os, gradio', gradio), ['L1:telemetry-gradio']);
  assert.deepEqual(scan('app.py', 'from gradio.themes import Soft', gradio), ['L1:telemetry-gradio']);
  assert.deepEqual(scan('app.py', 'UIS = [\n    "gradio",\n    "streamlit",\n]', gradio), []);
  assert.deepEqual(scan('app.py', 'import gradio_client', gradio), []);
  assert.deepEqual(scan('requirements.txt', 'Gradio>=5.0\n', gradio), ['L1:telemetry-gradio']);
  assert.deepEqual(scan('pyproject.toml', 'dependencies = [\n  "gradio[oauth]>=5",\n]', gradio), ['L2:telemetry-gradio']);
  assert.deepEqual(scan('pyproject.toml', '[tool.poetry.dependencies]\ngradio = "^5.0"', gradio), ['L2:telemetry-gradio']);
  assert.deepEqual(scan('pyproject.toml', '[project.optional-dependencies]\ngradio = [\n  "fastapi",\n]', gradio), []);
  assert.deepEqual(scan('requirements.txt', 'gradio_client==1.5\n', gradio), []);
});

test('recorded HTTP traffic and snapshots are not scanned', () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-skip-'));
  try {
    for (const f of ['tests/cassettes/chat.yaml', 'src/__snapshots__/a.snap.json', 'config.yaml']) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), 'model: gpt-4o\n');
    }
    const res = scanProject(dir, { rules: models, asOf: AS_OF });
    assert.deepEqual(res.findings.map((f) => f.file), ['config.yaml']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('symlinks are neither read nor rewritten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-link-'));
  const outside = mkdtempSync(join(tmpdir(), 'doctor-outside-'));
  try {
    writeFileSync(join(outside, 'secret.py'), 'client.create(model="gpt-4")\n');
    writeFileSync(join(dir, 'app.py'), 'client.create(model="gpt-4")\n');
    symlinkSync(join(outside, 'secret.py'), join(dir, 'linked.py'));
    const res = scanProject(dir, { rules: models, asOf: AS_OF });
    assert.deepEqual(res.findings.map((f) => f.file), ['app.py']);
    // Even if a finding pointed at the link, the fixer refuses to follow it.
    const forged = [{ ...res.findings[0], file: 'linked.py' }];
    const out = applyFixes(dir, planFixes(forged, { unsafe: true }));
    assert.equal(out[0].skipped, 'not a regular file');
    assert.equal(readFileSync(join(outside, 'secret.py'), 'utf8'), 'client.create(model="gpt-4")\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
