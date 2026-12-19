// Human-friendly terminal report.
import { problemKey, groupTitle, groupModels, counts as countProblems } from '../score.js';
import { countFixable } from '../fix.js';
import { plural, DOCTOR_URL, PRODUCT, SEVERITY_RANK } from '../util.js';

const MAX_LOCATIONS = 4;
const MAX_MODELS = 6;

function label(sev, c) {
  switch (sev) {
    case 'critical': return c.bold(c.bgRed(c.white(' CRITICAL ')));
    case 'error': return c.bold(c.red('✖ ERROR'));
    case 'warn': return c.bold(c.yellow('▲ WARN'));
    default: return c.bold(c.cyan('● NOTE'));
  }
}

function wrap(text, width, indent) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > width && cur) { lines.push(cur); cur = w; }
    else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.join(`\n${indent}`);
}

function groupFindings(findings) {
  const groups = new Map();
  for (const f of findings) {
    const k = problemKey(f);
    if (!groups.has(k)) groups.set(k, { key: k, first: f, items: [] });
    groups.get(k).items.push(f);
  }
  return [...groups.values()].sort((a, b) => SEVERITY_RANK[b.first.severity] - SEVERITY_RANK[a.first.severity]
    || (a.first.daysLeft ?? 1e9) - (b.first.daysLeft ?? 1e9) || a.key.localeCompare(b.key));
}

function healthBar(v, c) {
  const n = Math.round(v / 5);
  const color = v >= 90 ? c.green : v >= 70 ? c.yellow : v >= 40 ? c.brightYellow : c.red;
  return color('█'.repeat(n)) + c.gray('░'.repeat(20 - n));
}

export function renderTerminal(result, ctx) {
  const { c, version, checked, rulesTotal, score, cmd = 'npx ossaihub-doctor', quiet = false, width = 76 } = ctx;
  const out = [];
  const say = (s = '') => out.push(s);
  const findings = result.findings;

  say();
  say(`  ${c.bold(c.brightCyan(PRODUCT))} ${c.gray(version)}  ${c.bold('AI project checkup')}`);
  say(c.gray(`  ${rulesTotal} rules, checked ${checked}  ·  as of ${result.asOf}  ·  ${result.filesScanned} files in ${result.durationMs} ms`));
  say();

  if (!quiet) {
    for (const g of groupFindings(findings)) {
      const f = g.first;
      say(`  ${label(f.severity, c)}  ${c.bold(wrap(groupTitle(g.items), width - 10, '          '))}`);
      const grouped = f.model && f.model.role;
      if (grouped) {
        const models = groupModels(g.items, result.asOf);
        if (models.length > 1) {
          const shown = models.slice(0, MAX_MODELS).join(' · ') + (models.length > MAX_MODELS ? ` · +${models.length - MAX_MODELS} more` : '');
          say(`    ${c.gray(wrap(shown, width - 4, '    '))}`);
        }
      }
      // Several names on one line (a list, a row of a table) are one place to look.
      const places = grouped ? g.items.filter((x, i, all) => all.findIndex((y) => y.location === x.location) === i) : g.items;
      for (const item of places.slice(0, MAX_LOCATIONS)) {
        say(`    ${c.cyan(item.location)}  ${c.gray(item.snippet)}`);
      }
      if (places.length > MAX_LOCATIONS) say(c.gray(`    … and ${places.length - MAX_LOCATIONS} more`));
      if (f.kind !== 'model') say(`    ${wrap(f.message, width - 4, '    ')}`);
      let fix = f.fix;
      if (grouped && f.model.to && new Set(g.items.map((x) => x.model.id)).size === 1) fix += ` ${f.model.provider}'s replacement is "${f.model.to}".`;
      say(`    ${c.green('fix')}   ${wrap(fix, width - 10, '          ')}`);
      if (f.autofix) {
        say(f.autofix.safe
          ? `          ${c.green('⚡ auto-fixable:')} ${c.cyan(`${cmd} --fix`)}`
          : `          ${c.yellow('⚡ auto-fixable after review:')} ${c.cyan(`${cmd} --fix --unsafe`)}`);
      }
      if (f.note) say(`    ${c.gray('note')}  ${c.gray(wrap(f.note, width - 10, '          '))}`);
      say(`    ${c.blue('docs')}  ${c.underline(f.url)}`);
      say();
    }
  }

  const cnt = countProblems(findings);
  const parts = [];
  if (cnt.critical) parts.push(c.bold(c.red(plural(cnt.critical, 'critical', 'critical'))));
  if (cnt.error) parts.push(c.red(plural(cnt.error, 'error')));
  if (cnt.warn) parts.push(c.yellow(plural(cnt.warn, 'warning')));
  if (cnt.info) parts.push(c.cyan(plural(cnt.info, 'note')));

  say(c.gray('  ' + '─'.repeat(Math.min(width, 70))));
  const gradeText = score.grade.toUpperCase();
  const gradeColored = score.value >= 90 ? c.green(gradeText) : score.value >= 70 ? c.yellow(gradeText) : c.red(gradeText);
  say(`  ${c.bold('Health')}  ${c.bold(`${score.value}/100`)}  ${healthBar(score.value, c)}  ${c.bold(gradeColored)}`);
  if (findings.length === 0) {
    say(`  ${c.green('✔')} No problems found. This project's AI stack is current as of ${result.asOf}.`);
  } else {
    say(`  ${parts.join(c.gray(' · '))}  ${c.gray(`(${plural(findings.length, 'finding')} in ${plural(new Set(findings.map((f) => f.file)).size, 'file')})`)}`);
  }
  say();

  const upcoming = findings.filter((f) => f.daysLeft != null && f.daysLeft > 0).sort((a, b) => a.daysLeft - b.daysLeft)[0];
  if (upcoming) {
    const what = upcoming.model ? `${upcoming.model.id} shuts down` : `${upcoming.title.replace(/ (shuts|shut) down.*$/, '')} ends`;
    say(`  ⏳ ${c.bold('Next deadline:')} ${what} on ${upcoming.date} ${c.yellow(`(in ${plural(upcoming.daysLeft, 'day')})`)}`);
  }
  const fx = countFixable(findings);
  if (fx.safe || fx.unsafe) {
    const more = fx.unsafe ? c.gray(`  (+${fx.unsafe} more with --unsafe)`) : '';
    if (fx.safe) say(`  🔧 ${c.bold(plural(fx.safe, 'safe fix', 'safe fixes'))} ready:  ${c.cyan(`${cmd} --fix`)}${more}`);
    else say(`  🔧 ${c.bold(plural(fx.unsafe, 'fix', 'fixes'))} that ${fx.unsafe === 1 ? 'needs' : 'need'} a quick review:  ${c.cyan(`${cmd} --fix --unsafe`)}`);
  }
  const phoning = new Set(findings.filter((f) => f.optOut).map((f) => f.ruleId)).size;
  if (phoning) say(`  🔕 ${c.bold(plural(phoning, 'library', 'libraries'))} here send telemetry:  ${c.cyan(`${cmd} --telemetry-env`)}`);
  say(`  🏷️  Badge for your README:  ${c.cyan(`${cmd} --badge`)}`);
  say(`  ${c.gray('Every rule, with sources:')} ${c.underline(DOCTOR_URL)}`);
  say();
  return out.join('\n');
}

export function renderFixResults(results, { c, write, unsafe, mask = (s) => s }) {
  const out = [];
  let n = 0;
  for (const r of results) {
    if (r.skipped) { out.push(`  ${c.yellow('skipped')} ${r.file}: ${r.skipped}`); continue; }
    out.push(`  ${c.bold(r.file)}`);
    for (const ch of r.changes) {
      // The changed line is printed whole: hide any key that happens to sit on it.
      out.push(c.red(`    - ${String(ch.line).padStart(4)} │ ${mask(ch.before.trim())}`));
      out.push(c.green(`    + ${String(ch.line).padStart(4)} │ ${mask(ch.after.trim())}`));
    }
    const notes = new Set(r.edits.map((e) => e.note).filter(Boolean));
    for (const note of notes) out.push(c.gray(`      note: ${note}`));
    n += r.edits.length;
  }
  if (n === 0) out.push(`  Nothing to fix${unsafe ? '' : ' safely (try --unsafe to see fixes that need a review)'}.`);
  else out.push(`\n  ${write ? c.green(`✔ Applied ${plural(n, 'fix', 'fixes')}.`) : c.yellow(`Dry run: ${plural(n, 'fix', 'fixes')} not written.`)} Review with git diff, then run your tests.`);
  return `\n${out.join('\n')}\n`;
}
