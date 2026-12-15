// Validate the rule files before a release.
//   node scripts/check-rules.js                 schema checks
//   node scripts/check-rules.js --site <dir>    also check every ossaihub.com "learn" link
//                                               against an ossaihub-site checkout
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRawRules, loadRules } from '../src/rules.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SEVERITIES = new Set(['critical', 'error', 'warn', 'info']);
const CATEGORIES = new Set(['security', 'api', 'library', 'testing', 'privacy']);
const KNOWN_RULE_KEYS = new Set(['id', 'title', 'category', 'severity', 'files', 'pattern', 'flags', 'message', 'fix', 'autofix',
  'learn', 'source', 'sources', 'checked', 'examples', 'unlessLine', 'unless', 'requires', 'path', 'pathPattern', 'pointAt',
  'date', 'once', 'unlessProject', 'whenDep', 'optOut', 'redact', 'inComments']);
const KNOWN_GROUP_KEYS = new Set(['id', 'provider', 'title', 'shutdown', 'fixNote', 'learn', 'models', 'source']);

const raw = loadRawRules();
const ids = new Set();
const checkId = (id, where) => {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id || '')) err(where, `id "${id}" must be lowercase-kebab-case`);
  if (ids.has(id)) err(where, `duplicate id "${id}"`);
  ids.add(id);
};
const checkLearn = (learn, where) => {
  if (!Array.isArray(learn) || !learn.length) return err(where, 'needs at least one "learn" link');
  for (const l of learn) if (!/^\/[a-z0-9-]+\/(?:[a-z0-9.-]+\/)?$/.test(l)) err(where, `learn link "${l}" must look like /section/slug/`);
};

for (const r of raw.rules.rules) {
  const where = `rules.json ${r.id}`;
  checkId(r.id, where);
  for (const k of Object.keys(r)) if (!KNOWN_RULE_KEYS.has(k)) err(where, `unknown key "${k}"`);
  if (r.severity == null && !r.date) err(where, 'needs a severity or a date (dated rules get their severity from the date)');
  if (r.severity != null && !SEVERITIES.has(r.severity)) err(where, `severity must be one of ${[...SEVERITIES].join(', ')}`);
  if (!CATEGORIES.has(r.category)) err(where, `category must be one of ${[...CATEGORIES].join(', ')}`);
  if (!/^https:\/\//.test(r.source || '')) err(where, 'source must be an https URL');
  if (!DAY.test(r.checked || '')) err(where, 'checked must be YYYY-MM-DD');
  if (r.date && !DAY.test(r.date)) err(where, 'date must be YYYY-MM-DD');
  if (!r.title || !r.message || !r.fix) err(where, 'needs title, message and fix');
  if (r.title && r.title.length > 90) err(where, 'title is longer than 90 characters');
  if (!r.examples || !r.examples.bad?.length || !r.examples.good?.length) err(where, 'needs bad and good examples');
  if (r.autofix) {
    if (typeof r.autofix.safe !== 'boolean') err(where, 'autofix.safe must be true or false');
    if (typeof r.autofix.find !== 'string' || typeof r.autofix.replace !== 'string') err(where, 'autofix needs find and replace strings');
  }
  for (const p of [].concat(r.pattern ?? [])) {
    const src = typeof p === 'string' ? p : p && p.pattern;
    if (typeof src !== 'string') { err(where, 'a pattern must be a string or { files, pattern }'); continue; }
    if (typeof p !== 'string' && (!Array.isArray(p.files) || !p.files.length)) err(where, 'a pattern object needs a files list');
    try { new RegExp(src.replace(/^\(\?i\)/, ''), r.flags || ''); } catch (e) { err(where, `bad pattern: ${e.message}`); }
  }
  if (r.inComments != null && typeof r.inComments !== 'boolean') err(where, 'inComments must be true or false');
  checkLearn(r.learn, where);
}

for (const g of raw.models.groups) {
  const where = `models.json ${g.id}`;
  checkId(g.id, where);
  for (const k of Object.keys(g)) if (!KNOWN_GROUP_KEYS.has(k)) err(where, `unknown key "${k}"`);
  if (!raw.models.providers[g.provider]) err(where, `unknown provider "${g.provider}"`);
  if (!DAY.test(g.shutdown || '')) err(where, 'shutdown must be YYYY-MM-DD');
  if (g.source && !/^https:\/\//.test(g.source)) err(where, 'source must be an https URL');
  if (!g.models || !Object.keys(g.models).length) err(where, 'needs models');
  for (const [id, v] of Object.entries(g.models || {})) {
    const to = typeof v === 'string' || v === null ? v : v.to;
    const day = typeof v === 'object' && v ? v.shutdown : null;
    if (day && !DAY.test(day)) err(where, `${id}: shutdown must be YYYY-MM-DD`);
    if (to && to === id) err(where, `${id} is replaced by itself`);
  }
  checkLearn(g.learn, where);
}

// A replacement must not be on a shutdown list itself: the fixer would swap one broken ID for
// another, or send people to a model that is about to go. Follow the vendor's chain instead.
const { rules, checked } = loadRules();
const shutdownOf = new Map();
for (const r of rules.filter((x) => x.kind === 'model')) for (const [id, info] of r.models) shutdownOf.set(id, info.shutdown);
for (const r of rules.filter((x) => x.kind === 'model')) {
  for (const [id, info] of r.models) {
    if (!info.to) continue;
    const end = shutdownOf.get(info.to);
    if (end) err(`models.json ${r.id}`, `${id} -> ${info.to}, but ${info.to} ${end <= checked ? 'was shut down' : 'shuts down'} on ${end}: follow the chain to its replacement`);
  }
}

// Optional: every learn link must be a live page on ossaihub.com.
const siteIdx = process.argv.indexOf('--site');
if (siteIdx > -1) {
  const siteDir = process.argv[siteIdx + 1];
  const data = (f) => JSON.parse(readFileSync(join(siteDir, 'site', 'src', 'data', f), 'utf8'));
  const glossary = new Set(data('glossary.json').map((t) => t.slug));
  const starters = new Set(data('starters.json').map((s) => s.slug));
  const tools = new Set(data('tools.json').filter((t) => ['approved', 'featured'].includes(t.status)).map((t) => t.slug));
  const sections = { glossary, code: starters, tool: tools };
  const all = [...raw.rules.rules, ...raw.models.groups];
  let n = 0;
  for (const r of all) {
    for (const l of r.learn || []) {
      n++;
      const [, section, slug] = l.split('/');
      if (sections[section]) {
        if (!sections[section].has(slug)) err(`${r.id}`, `learn link ${l} is not a live page`);
      } else if (!existsSync(join(siteDir, 'site', 'src', 'pages', section))
        && !existsSync(join(siteDir, 'site', 'src', 'pages', `${section}.astro`))) {
        err(`${r.id}`, `learn link ${l} has no page in the site`);
      }
    }
  }
  console.log(`Checked ${n} learn links against ${siteDir}`);
}

if (errors.length) {
  console.error(errors.map((e) => `✗ ${e}`).join('\n'));
  console.error(`\n${errors.length} problem(s) in the rule files`);
  process.exit(1);
}
console.log(`✓ ${raw.rules.rules.length} rules and ${raw.models.groups.length} model groups are valid (checked ${checked})`);
void root;
