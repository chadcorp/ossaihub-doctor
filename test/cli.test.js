// End-to-end tests of the command line against the demo app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';

const here = dirname(fileURLToPath(import.meta.url));
const DEMO = join(here, '..', 'examples', 'rotting-ai-app');

function sink() {
  let data = '';
  return { write: (s) => { data += s; return true; }, get text() { return data; }, isTTY: false };
}

async function run(args, cwd) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(args, { stdout, stderr, cwd });
  return { code, out: stdout.text, err: stderr.text };
}

function copyDemo() {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-cli-'));
  cpSync(DEMO, dir, { recursive: true });
  return dir;
}

test('scan of the demo app finds the planted problems and exits 1', async () => {
  const { code, out } = await run(['--as-of', '2026-12-14', '--no-color', DEMO], here);
  assert.equal(code, 1);
  for (const needle of ['A compromised LiteLLM release is pinned', '"gpt-3.5-turbo" was shut down on 2026-10-23',
    '"gpt-4o-mini" shuts down on 2027-01-14 (in 31 days)', 'qdrant-client search() was removed', 'Health']) {
    assert.ok(out.includes(needle), `missing: ${needle}`);
  }
  assert.ok(!out.includes('\x1b['), 'no color codes with --no-color');
});

test('--json output is valid and complete', async () => {
  const { out } = await run(['--as-of', '2026-12-14', '--json', DEMO], here);
  const j = JSON.parse(out);
  assert.equal(j.tool.name, 'ossaihub-doctor');
  assert.ok(j.score >= 0 && j.score < 50);
  assert.ok(j.findings.length > 10);
  const f = j.findings.find((x) => x.ruleId === 'openai-legacy-chat-models');
  assert.equal(f.file, 'app/rag.py');
  assert.equal(f.line, 4);
  assert.equal(f.autofix.replacement, 'gpt-5.6-terra');
  assert.equal(f.url, 'https://ossaihub.com/doctor/openai-legacy-chat-models/');
});

test('--sarif output follows SARIF 2.1.0 shape', async () => {
  const { out } = await run(['--as-of', '2026-12-14', '--sarif', DEMO], here);
  const s = JSON.parse(out);
  assert.equal(s.version, '2.1.0');
  const run0 = s.runs[0];
  assert.ok(run0.tool.driver.rules.length > 5);
  for (const r of run0.results) {
    assert.ok(run0.tool.driver.rules[r.ruleIndex].id === r.ruleId);
    assert.ok(['error', 'warning', 'note'].includes(r.level));
  }
});

test('--markdown renders a table', async () => {
  const { out } = await run(['--as-of', '2026-12-14', '--markdown', DEMO], here);
  assert.match(out, /^## 🩺 OSSAIHub - Repo Doctor: \d+\/100/);
  assert.ok(out.includes('| Severity | Problem | Where | Fix |'));
});

test('listed names are one row and one SARIF result per rule, and counts read naturally', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-group-'));
  try {
    writeFileSync(join(dir, 'prices.py'), [
      'PRICES = {"gpt-4": 0.03, "gpt-3.5-turbo": 0.002}',
      'LIMITS = {"gpt-4": 8192}',
      'client.chat.completions.create(model="gpt-4-turbo")',
      '',
    ].join('\n'));
    const term = (await run(['--as-of', '2026-12-14', '--no-color', '.'], dir)).out;
    assert.ok(term.includes('1 file in '), 'one file is "1 file"');
    assert.ok(term.includes('1 error · 1 note'), term);

    const md = (await run(['--as-of', '2026-12-14', '--markdown', '.'], dir)).out;
    assert.ok(md.includes('1 error · 1 note. Rules checked'), md);
    const row = md.split('\n').find((l) => l.includes('are listed here'));
    assert.equal(row.match(/prices\.py:1`/g).length, 1, 'two names on one line are one place');
    assert.ok(row.includes('`prices.py:2`'));

    const sarif = JSON.parse((await run(['--as-of', '2026-12-14', '--sarif', '.'], dir)).out).runs[0];
    assert.equal(sarif.results.length, 2, 'one error and one grouped note');
    const note = sarif.results.find((r) => r.level === 'note');
    assert.match(note.message.text, /^2 OpenAI model names with a shutdown date are listed here: gpt-4, gpt-3.5-turbo\. 2 places/);
    assert.equal(note.locations[0].physicalLocation.region.startLine, 1);
    assert.deepEqual(note.relatedLocations.map((l) => l.physicalLocation.region.startLine), [2]);
    assert.equal(sarif.results.find((r) => r.level === 'error').relatedLocations, undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--as-of moves deadlines: gpt-4o becomes an error after 2027-01-14', async () => {
  const { out } = await run(['--as-of', '2027-02-01', '--json', DEMO], here);
  const f = JSON.parse(out).findings.find((x) => x.model && x.model.id === 'gpt-4o-mini');
  assert.equal(f.severity, 'error');
});

test('--fix applies only safe fixes, then --unsafe applies the rest', async () => {
  const dir = copyDemo();
  try {
    let r = await run(['--as-of', '2026-12-14', '--fix', '--no-color', '.'], dir);
    assert.equal(r.code, 0);
    const rag = readFileSync(join(dir, 'app/rag.py'), 'utf8');
    assert.ok(rag.includes('model="gpt-5.6-terra"'));
    assert.ok(readFileSync(join(dir, 'requirements.txt'), 'utf8').includes('litellm==1.106.4'));
    assert.ok(readFileSync(join(dir, 'app/chat.py'), 'utf8').includes('model="gpt-4o-mini"'), 'unsafe fix not applied without --unsafe');
    r = await run(['--as-of', '2026-12-14', '--fix', '--unsafe', '--no-color', '.'], dir);
    assert.ok(readFileSync(join(dir, 'app/chat.py'), 'utf8').includes('model="gpt-6-luna"'));
    assert.ok(readFileSync(join(dir, 'docker-compose.yml'), 'utf8').includes('"127.0.0.1:11434:11434"'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--fix --dry-run writes nothing', async () => {
  const dir = copyDemo();
  try {
    const before = readFileSync(join(dir, 'app/rag.py'), 'utf8');
    const r = await run(['--fix', '--dry-run', '--no-color', '.'], dir);
    assert.ok(r.out.includes('Dry run'));
    assert.equal(readFileSync(join(dir, 'app/rag.py'), 'utf8'), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('doctor-ignore comments and the config file silence findings', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-ign-'));
  try {
    writeFileSync(join(dir, 'a.py'), 'm = "gpt-3.5-turbo"  # doctor-ignore\n# doctor-ignore-next-line\nn = "gpt-4"\nk = "gpt-4-turbo"  # doctor-ignore: some-other-rule\n');
    let r = await run(['--json', '--as-of', '2026-12-14', '.'], dir);
    let ids = JSON.parse(r.out).findings.map((f) => f.model.id);
    assert.deepEqual(ids, ['gpt-4-turbo']);
    writeFileSync(join(dir, '.ossaihub-doctor.json'), JSON.stringify({ disable: ['openai-legacy-chat-models'] }));
    r = await run(['--json', '.'], dir);
    assert.equal(JSON.parse(r.out).findings.length, 0);
    assert.equal(r.code, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('notebooks are scanned cell by cell', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-nb-'));
  try {
    const nb = { cells: [{ cell_type: 'markdown', source: ['# hi'] }, { cell_type: 'code', source: ['import openai\n', 'r = openai.ChatCompletion.create(model="gpt-4", messages=m)\n'] }], nbformat: 4 };
    writeFileSync(join(dir, 'demo.ipynb'), JSON.stringify(nb));
    const r = await run(['--json', '--as-of', '2026-12-14', '.'], dir);
    const locs = JSON.parse(r.out).findings.map((f) => f.location).sort();
    assert.deepEqual(locs, ['demo.ipynb [cell 2]:2', 'demo.ipynb [cell 2]:2']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('telemetry rules are suppressed when the opt-out is set anywhere', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-tel-'));
  try {
    writeFileSync(join(dir, 'app.py'), 'import gradio as gr\nfrom ragas.metrics.collections import Faithfulness\n');
    let r = await run(['--telemetry-env', '.'], dir);
    assert.ok(r.out.includes('GRADIO_ANALYTICS_ENABLED=False'));
    assert.ok(r.out.includes('RAGAS_DO_NOT_TRACK=true'));
    writeFileSync(join(dir, '.env'), 'RAGAS_DO_NOT_TRACK=true\n');
    r = await run(['--telemetry-env', '.'], dir);
    assert.ok(!r.out.includes('RAGAS_DO_NOT_TRACK=true'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('secrets are redacted in every output', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-key-'));
  const key = 'sk-proj-Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7cDe0fGh3i';
  try {
    writeFileSync(join(dir, 'k.py'), `KEY = "${key}"\n`);
    for (const fmt of ['--json', '--sarif', '--markdown', '--no-color']) {
      const r = await run([fmt, '.'], dir);
      assert.ok(!r.out.includes(key), `key leaked in ${fmt}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--explain, --rules, --badge, --help and bad options', async () => {
  let r = await run(['--explain', 'openai-gpt-4o-gpt-4-1', '--no-color'], here);
  assert.ok(r.out.includes('gpt-4o-2024-11-20') && r.out.includes('gpt-6-luna'));
  r = await run(['--rules', '--no-color'], here);
  assert.ok(r.out.includes('Model shutdowns') && r.out.includes('litellm-compromised-release'));
  r = await run(['--badge', DEMO], here);
  assert.match(r.out, /img\.shields\.io\/badge\/OSSAIHub_--_Repo_Doctor-\d+%2F100-/);
  r = await run(['--help'], here);
  assert.equal(r.code, 0);
  r = await run(['--nope'], here);
  assert.equal(r.code, 2);
  r = await run(['--explain', 'no-such-rule'], here);
  assert.equal(r.code, 2);
});

test('a clean project scores 100 and exits 0', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-clean-'));
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src/app.py'), 'from openai import OpenAI\nclient = OpenAI()\nr = client.responses.create(model="gpt-6-luna", input="hi", store=False)\n');
    const r = await run(['--json', '.'], dir);
    assert.equal(r.code, 0);
    assert.equal(JSON.parse(r.out).score, 100);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--fix leaves URLs, page slugs and data files alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-site-'));
  try {
    const files = {
      'public/sitemap.xml': '<urlset>\n<url><loc>https://example.com/glossary/gpt-4o/</loc></url>\n<url><loc>https://example.com/models/gpt-3.5-turbo/</loc></url>\n</urlset>\n',
      'functions/known-paths.js': 'export const PATHS = new Set([\n  "/glossary/gpt-3.5-turbo/",\n  "/glossary/claude-3-opus/",\n]);\nexport const SLUGS = ["gpt-3.5-turbo", "claude-3-opus"];\n',
      'data/lastmod.json': '{\n "/glossary/gpt-3.5-turbo/": "2026-12-01",\n "gpt-4": "2026-12-01"\n}\n',
      'data/posts.json': '[\n {\n  "slug": "gpt-3.5-turbo",\n  "body": "Old code:\\nclient.create(model=\\"gpt-3.5-turbo\\")\\n"\n }\n]\n',
      'README.md': 'We moved from gpt-3.5-turbo to something newer.\n',
      'tests/test_reply.py': 'def test_reply():\n    assert ask("hi", model="gpt-3.5-turbo").model == "gpt-3.5-turbo"\n',
      'app.py': 'reply = client.responses.create(model="gpt-3.5-turbo", input=q)\n',
    };
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), text);
    }
    await run(['--as-of', '2026-12-14', '--fix', '--unsafe', '--no-color', dir], dir);
    for (const [f, text] of Object.entries(files)) {
      if (f === 'app.py') continue;
      assert.equal(readFileSync(join(dir, f), 'utf8'), text, `${f} must not change`);
    }
    assert.equal(readFileSync(join(dir, 'app.py'), 'utf8'), 'reply = client.responses.create(model="gpt-5.6-terra", input=q)\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--fix --dry-run hides a key that sits on a changed line', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-mask-'));
  try {
    const key = `sk-proj-${'Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7cDe0fGh3i'}`;
    writeFileSync(join(dir, 'app.py'), `r = OpenAI(api_key="${key}").responses.create(model="gpt-3.5-turbo", input=q)\n`);
    const { out } = await run(['--as-of', '2026-12-14', '--fix', '--dry-run', '--no-color', dir], dir);
    assert.ok(out.includes('gpt-5.6-terra'), out);
    assert.ok(!out.includes(key), 'the key must not be printed');
    assert.ok(out.includes('(redacted)'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a model served through a cloud platform is a note and does not fail the run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-cloud-'));
  try {
    writeFileSync(join(dir, 'app.py'), 'import boto3\nMODEL_ID = "anthropic.claude-3-5-sonnet-20241022-v2:0"\n');
    const { code, out } = await run(['--as-of', '2026-12-14', '--no-color', dir], dir);
    assert.equal(code, 0);
    assert.ok(out.includes('"claude-3-5-sonnet-20241022" through Amazon Bedrock'), out);
    assert.ok(out.includes('Look up the end date'), out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
