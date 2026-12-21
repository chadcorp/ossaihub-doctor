// Every rule must catch its own "bad" examples and stay quiet on its "good" ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { loadRules } from '../src/rules.js';
import { scanProject } from '../src/engine.js';

const { rules } = loadRules();
const AS_OF = '2026-12-14';

function defaultFile(rule) {
  const f = rule.files;
  if (f.has('python')) return 'example.py';
  if (f.has('js')) return 'example.ts';
  if (f.has('deps')) return 'requirements.txt';
  if (f.has('docker')) return 'Dockerfile';
  if (f.has('config')) return 'config.yaml';
  if (f.has('shell')) return 'run.sh';
  return 'example.py';
}

function scanOne(rule, example) {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-rule-'));
  try {
    const file = typeof example === 'string' ? defaultFile(rule) : example.file;
    const text = typeof example === 'string' ? example : example.text;
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
    return scanProject(dir, { rules: [rule], asOf: AS_OF }).findings;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const rule of rules.filter((r) => r.kind === 'rule')) {
  test(`${rule.id}: has source, date, fix and examples`, () => {
    assert.match(rule.source, /^https:\/\//, 'source must be an https URL');
    assert.match(rule.checked, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(rule.message && rule.fix && rule.title);
    assert.ok(rule.examples.bad.length >= 1, 'needs at least one bad example');
    assert.ok(rule.examples.good.length >= 1, 'needs at least one good example');
    assert.ok(rule.learn.length >= 1, 'needs at least one ossaihub.com link');
  });
  rule.examples.bad.forEach((ex, i) => {
    test(`${rule.id}: catches bad example ${i + 1}`, () => {
      const found = scanOne(rule, ex);
      assert.ok(found.length >= 1, `expected a finding for: ${JSON.stringify(ex)}`);
      assert.equal(found[0].ruleId, rule.id);
    });
  });
  rule.examples.good.forEach((ex, i) => {
    test(`${rule.id}: ignores good example ${i + 1}`, () => {
      const found = scanOne(rule, ex);
      assert.equal(found.length, 0, `unexpected finding for: ${JSON.stringify(ex)} -> ${found.map((f) => f.snippet).join(' | ')}`);
    });
  });
}

const modelRules = rules.filter((r) => r.kind === 'model');

test('every model ID in the table is detected as exactly itself', () => {
  for (const rule of modelRules) {
    for (const id of rule.models.keys()) {
      const found = scanOne(rule, `client.create(model="${id}")\n`);
      assert.equal(found.length, 1, `${rule.id}: ${id} found ${found.length}x`);
      assert.equal(found[0].model.id, id, `${id} was read as ${found[0].model.id}`);
    }
  }
});

test('model IDs are unique across groups', () => {
  const seen = new Map();
  for (const rule of modelRules) {
    for (const id of rule.models.keys()) {
      assert.ok(!seen.has(id), `${id} is in ${seen.get(id)} and ${rule.id}`);
      seen.set(id, rule.id);
    }
  }
});

function scanAllModels(text, file = 'app.py') {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-model-'));
  try {
    writeFileSync(join(dir, file), text);
    return scanProject(dir, { rules: modelRules, asOf: AS_OF }).findings;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('current models are not flagged', () => {
  const current = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-5.6-terra', 'gpt-oss-120b',
    'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-sonnet-4-6', 'claude-opus-4-8',
    'claude-haiku-4-5-20251001', 'claude-fable-5-2', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-2.5-pro',
    'gemini-3.5-flash-lite', 'gemini-embedding-2', 'text-embedding-3-small', 'text-embedding-3-large', 'text-embedding-ada-002',
    'omni-moderation-latest', 'mistral-large-latest', 'mistral-small-latest', 'gpt-realtime-2.1', 'gpt-transcribe',
    'gpt-4o-mini-transcribe-2025-12-16'];
  const found = scanAllModels(current.map((m) => `client.create(model="${m}")`).join('\n'));
  assert.deepEqual(found.map((f) => f.match), []);
});

test('model matching respects boundaries and forms', () => {
  const text = [
    'a = "gpt-4o-mini"',
    'b = "openai/gpt-4o"',
    'c = "anthropic.claude-3-haiku-20240307-v1:0"',
    'd = "claude-3-5-sonnet-v2@20241022"',
    'e = "gpt-4.1-nano"',
    'o3 = compute()',
    'f = OpenAI().responses.create(model="o3")',
    '# we used to call gpt-4o here',
    'g = "my-gpt-4o-wrapper"',
    'h = "gpt-4o.json"',
    'i = "gpt-4o-2099-01-01"',
  ].join('\n');
  const found = scanAllModels(text);
  const ids = found.map((f) => `${f.line}:${f.model.id}`);
  assert.deepEqual(ids.sort(), ['1:gpt-4o-mini', '2:gpt-4o', '3:claude-3-haiku-20240307', '4:claude-3-5-sonnet', '5:gpt-4.1-nano', '7:o3'].sort());
});

test('severity follows the date', () => {
  const [past] = scanAllModels('m = "gpt-3.5-turbo"');
  assert.equal(past.severity, 'error');
  const [soon] = scanAllModels('m = "gpt-4o"');
  assert.equal(soon.severity, 'warn');
  assert.equal(soon.daysLeft, 31);
  const [later] = scanAllModels('m = "gemini-embedding-001"');
  assert.equal(later.severity, 'info');
});

test('a replacement is offered only for a model setting, and is safe only after the shutdown', () => {
  const [past] = scanAllModels('client.create(model="gpt-3.5-turbo")');
  assert.equal(past.autofix.replacement, 'gpt-5.6-terra');
  assert.equal(past.autofix.safe, true);
  const [soon] = scanAllModels('client.create(model="gpt-4o")');
  assert.equal(soon.autofix.replacement, 'gpt-6-luna');
  assert.equal(soon.autofix.safe, false);
  // The same names outside a model setting are reported but never rewritten.
  for (const text of ['m = "gpt-3.5-turbo"', 'MODELS = ["gpt-3.5-turbo", "gpt-4o"]', 'PRICES = {"gpt-4o": 2.5}',
    'if resp.model == "gpt-4o":', "type Model = 'gpt-4o' | 'gpt-4o-mini';"]) {
    const found = scanAllModels(text, text.startsWith('type') ? 'app.ts' : 'app.py');
    assert.ok(found.length >= 1, text);
    for (const f of found) assert.equal(f.autofix, null, text);
  }
});
