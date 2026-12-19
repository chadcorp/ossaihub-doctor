// Fill the generated sections of README.md from the rules data, so the docs never drift.
// Usage: node scripts/gen-docs.js [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRules } from '../src/rules.js';
import { daysBetween } from '../src/util.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readmePath = join(root, 'README.md');
const { rules, checked } = loadRules();

const modelRules = rules.filter((r) => r.kind === 'model');
const modelCount = modelRules.reduce((n, r) => n + r.models.size, 0);
const nonModel = rules.filter((r) => r.kind !== 'model');

// Upcoming shutdowns (from the rules' checked date), one row per model family date.
const rows = [];
for (const r of modelRules) {
  const byDate = new Map();
  for (const [id, info] of r.models) {
    if (daysBetween(checked, info.shutdown) < 0) continue;
    if (!byDate.has(info.shutdown)) byDate.set(info.shutdown, []);
    byDate.get(info.shutdown).push({ id, to: info.to });
  }
  for (const [date, list] of byDate) rows.push({ date, provider: r.provider, rule: r.id, list });
}
rows.sort((a, b) => a.date.localeCompare(b.date));
const calendar = [
  '| Date | Provider | Models (snapshots grouped) | Replacement on the provider\'s list |',
  '| --- | --- | --- | --- |',
  ...rows.map((row) => {
    const shown = row.list.filter((m) => !/-\d{4}-\d{2}-\d{2}$|-\d{8}$/.test(m.id) || row.list.length <= 2);
    const ids = (shown.length ? shown : row.list).map((m) => `\`${m.id}\``).join(', ');
    const tos = [...new Set(row.list.map((m) => m.to || 'none named'))].map((t) => (t === 'none named' ? t : `\`${t}\``)).join(', ');
    return `| ${row.date} | ${row.provider} | [${ids}](https://ossaihub.com/doctor/${row.rule}/) | ${tos} |`;
  }),
].join('\n');

const CAT = [
  ['security', 'Security'],
  ['api', 'Provider APIs'],
  ['library', 'Libraries'],
  ['testing', 'Testing'],
  ['privacy', 'Privacy and telemetry'],
];
const ruleTable = CAT.map(([cat, name]) => {
  const rs = nonModel.filter((r) => r.category === cat);
  if (!rs.length) return '';
  return [`**${name}** (${rs.length})`, '', ...rs.map((r) => `- [\`${r.id}\`](https://ossaihub.com/doctor/${r.id}/) ${r.title}`), ''].join('\n');
}).join('\n');

const counts = `**${rules.length} rules** (${modelRules.length} model-shutdown tables covering **${modelCount} model IDs**, plus ${nonModel.length} API, library, security, testing and privacy rules). Last checked against vendor docs on **${checked}**.`;

function replaceBlock(text, name, content) {
  const re = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`);
  if (!re.test(text)) throw new Error(`README is missing the ${name} markers`);
  return text.replace(re, `$1\n${content}\n$2`);
}

// A Windows checkout may hold CRLF line endings: compare and write with LF.
let readme = readFileSync(readmePath, 'utf8').replace(/\r\n/g, '\n');
let next = replaceBlock(readme, 'counts', counts);
next = replaceBlock(next, 'calendar', calendar);
next = replaceBlock(next, 'rules', ruleTable.trim());
if (process.argv.includes('--check')) {
  if (next !== readme) { console.error('README.md is out of date: run node scripts/gen-docs.js'); process.exit(1); }
  console.log('README.md is up to date');
} else {
  writeFileSync(readmePath, next);
  console.log(`README.md updated: ${rules.length} rules, ${modelCount} model IDs, ${rows.length} upcoming shutdown rows`);
}
