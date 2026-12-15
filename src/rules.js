// Load rules/models.json and rules/rules.json and compile them into matchers.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { escapeRegExp, siteUrl } from './util.js';
import { expandKinds } from './files.js';

const here = dirname(fileURLToPath(import.meta.url));
export const RULES_DIR = join(here, '..', 'rules');

/**
 * Compile a pattern written for Python-style inline flags. Supports a leading (?i).
 */
function compile(src, flags = '') {
  let f = flags;
  let s = src;
  if (s.startsWith('(?i)')) { s = s.slice(4); if (!f.includes('i')) f += 'i'; }
  return new RegExp(s, f);
}

function toArray(x) {
  if (x == null) return [];
  return Array.isArray(x) ? x : [x];
}

// Characters that may not touch a model ID on either side. "." and "/" and ":" and "@" may
// (Bedrock "anthropic.claude-...", LiteLLM "openai/gpt-4o", Vertex "claude-...@2024", OpenRouter ":free").
const ID_BEFORE = '(?:(?<![\\w-])|(?<=\\{\\w+:-))';
const ID_AFTER = '(?:-v\\d+(?::\\d+)?)?(?![\\w-]|\\.\\d)';

/** Build one regex that finds any of the given model IDs. Whether a hit counts is decided in context.js. */
export function modelIdRegex(ids) {
  const sorted = [...ids].sort((x, y) => y.length - x.length).map(escapeRegExp);
  return new RegExp(`${ID_BEFORE}(?:${sorted.join('|')})${ID_AFTER}`, 'g');
}

function compileModelGroup(group, providers, checked) {
  const provider = providers[group.provider] || { name: group.provider };
  const models = new Map();
  for (const [id, val] of Object.entries(group.models)) {
    if (val === null || typeof val === 'string') models.set(id, { to: val, shutdown: group.shutdown });
    else models.set(id, { to: val.to ?? null, shutdown: val.shutdown || group.shutdown });
  }
  return {
    id: group.id,
    kind: 'model',
    title: group.title,
    category: 'model',
    provider: provider.name,
    providerNote: provider.note || null,
    files: expandKinds(['code', 'config', 'docker', 'shell']),
    patterns: [{ re: modelIdRegex(models.keys()), kinds: null }],
    models,
    fixNote: group.fixNote || null,
    learn: (group.learn || []).map(siteUrl),
    source: group.source || provider.source,
    sources: [],
    checked: group.checked || checked,
    once: false,
  };
}

function compileRule(r, checked) {
  const flags = `g${r.flags || ''}`;
  const rule = {
    id: r.id,
    kind: 'rule',
    title: r.title,
    category: r.category,
    severity: r.severity || null,
    date: r.date || null,
    files: expandKinds(r.files || ['code']),
    path: r.path ? compile(r.path) : null,
    pathPattern: r.pathPattern ? compile(r.pathPattern) : null,
    // A pattern is a regex string, or { files: [...], pattern } to limit it to some file kinds
    // (an import line only means something in code, a "name>=1.0" line only in a dependency file).
    patterns: toArray(r.pattern).map((p) => (typeof p === 'string'
      ? { re: compile(p, flags), kinds: null }
      : { re: compile(p.pattern, flags), kinds: expandKinds(p.files) })),
    requires: r.requires ? compile(r.requires, 'm') : null,
    unless: r.unless ? compile(r.unless, 'm') : null,
    unlessLine: r.unlessLine ? compile(r.unlessLine) : null,
    unlessProject: r.unlessProject ? compile(r.unlessProject, 'm') : null,
    whenDep: r.whenDep || null,
    once: Boolean(r.once),
    inComments: Boolean(r.inComments),
    pointAt: r.pointAt || 'start',
    redact: Boolean(r.redact),
    message: r.message,
    fix: r.fix,
    optOut: r.optOut || null,
    autofix: r.autofix ? { ...r.autofix, findRe: r.autofix.find ? compile(r.autofix.find, 'g') : null } : null,
    learn: (r.learn || []).map(siteUrl),
    source: r.source,
    sources: r.sources || [],
    checked: r.checked || checked,
    examples: r.examples || { bad: [], good: [] },
  };
  if (!rule.severity && !rule.date) throw new Error(`Rule ${r.id} needs a severity or a date`);
  return rule;
}

export function loadRawRules(dir = RULES_DIR) {
  const models = JSON.parse(readFileSync(join(dir, 'models.json'), 'utf8'));
  const rules = JSON.parse(readFileSync(join(dir, 'rules.json'), 'utf8'));
  return { models, rules };
}

/** Load and compile every rule. Returns { rules, checked, modelsRaw, rulesRaw }. */
export function loadRules(dir = RULES_DIR) {
  const { models, rules } = loadRawRules(dir);
  const compiled = [];
  const seen = new Set();
  for (const g of models.groups) {
    if (seen.has(g.id)) throw new Error(`Duplicate rule id ${g.id}`);
    seen.add(g.id);
    compiled.push(compileModelGroup(g, models.providers, models.checked));
  }
  for (const r of rules.rules) {
    if (seen.has(r.id)) throw new Error(`Duplicate rule id ${r.id}`);
    seen.add(r.id);
    compiled.push(compileRule(r, rules.checked));
  }
  const checked = [models.checked, rules.checked].sort().pop();
  return { rules: compiled, checked, modelsRaw: models, rulesRaw: rules };
}
