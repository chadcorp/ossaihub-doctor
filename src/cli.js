// Command-line entry point.
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRules } from './rules.js';
import { scanProject, maskSecret } from './engine.js';
import { score as computeScore, badgeMarkdown } from './score.js';
import { planFixes, applyFixes } from './fix.js';
import { renderTerminal, renderFixResults } from './report/terminal.js';
import { renderJson, renderSarif, renderMarkdown } from './report/machine.js';
import { makeColors, shouldUseColor, todayUTC, parseDay, SEVERITY_RANK, DOCTOR_URL, PRODUCT, ruleUrl, daysBetween } from './util.js';

const here = dirname(fileURLToPath(import.meta.url));
export const VERSION = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).version;

const HELP = `
${PRODUCT} ${VERSION} — a one-command checkup for AI projects

Finds retired and soon-retired model IDs, removed or deprecated AI library APIs,
security traps (leaked keys, compromised packages, open Ollama ports) and
telemetry you didn't opt into. Runs offline. Your code never leaves your machine.

Usage
  npx ossaihub-doctor [path] [options]

Options
  --fix                 Apply safe fixes (things that are already broken)
  --unsafe              With --fix: also apply fixes that change working code
  --dry-run             With --fix: show the changes without writing them
  --as-of <date>        Pretend today is YYYY-MM-DD (see what breaks next month)
  --json | --sarif | --markdown
                        Machine-readable output (SARIF works with GitHub code scanning)
  --output <file>       Write the report to a file instead of stdout
  --fail-on <level>     Exit 1 at this level or above: critical, error (default), warn, info, none
  --ignore <glob>       Skip paths (repeatable). Also: "ignore" in .ossaihub-doctor.json
  --disable <rule-id>   Turn a rule off (repeatable, comma-separated)
  --only <rule-id>      Run only these rules
  --badge               Print a README badge with your score
  --telemetry-env       Print env lines that turn off telemetry for libraries found
  --rules               List every rule
  --explain <rule-id>   Explain one rule: what breaks, the fix, the source
  --quiet               Summary only
  --no-color            Plain output (NO_COLOR is respected too)
  -v, --version         Print the version
  -h, --help            Show this help

Silence one line with a comment containing: doctor-ignore  (or doctor-ignore: rule-id)

Docs and every rule with its source: ${DOCTOR_URL}
`;

function parseArgs(argv) {
  const o = { paths: [], ignore: [], disable: [], only: [], failOn: null, format: 'text' };
  const need = (i, name) => {
    if (i + 1 >= argv.length) throw new UsageError(`${name} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [flag, inline] = a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, null];
    const val = (name) => (inline != null ? inline : (i++, need(i - 1, name)));
    switch (flag) {
      case '-h': case '--help': o.help = true; break;
      case '-v': case '--version': o.version = true; break;
      case '--fix': o.fix = true; break;
      case '--unsafe': case '--unsafe-fixes': o.unsafe = true; break;
      case '--dry-run': o.dryRun = true; break;
      case '--json': o.format = 'json'; break;
      case '--sarif': o.format = 'sarif'; break;
      case '--markdown': case '--md': o.format = 'markdown'; break;
      case '--format': o.format = val('--format'); break;
      case '--output': case '-o': o.output = val('--output'); break;
      case '--fail-on': o.failOn = val('--fail-on'); break;
      case '--as-of': case '--today': o.asOf = val('--as-of'); break;
      case '--ignore': o.ignore.push(val('--ignore')); break;
      case '--disable': o.disable.push(...val('--disable').split(',').map((s) => s.trim()).filter(Boolean)); break;
      case '--only': o.only.push(...val('--only').split(',').map((s) => s.trim()).filter(Boolean)); break;
      case '--badge': o.badge = true; break;
      case '--telemetry-env': o.telemetryEnv = true; break;
      case '--rules': case '--list-rules': o.listRules = true; break;
      case '--explain': o.explain = val('--explain'); break;
      case '--quiet': case '-q': o.quiet = true; break;
      case '--no-color': o.color = false; break;
      case '--color': o.color = true; break;
      default:
        if (a.startsWith('-')) throw new UsageError(`Unknown option ${a}. Run with --help.`);
        o.paths.push(a);
    }
  }
  if (!['text', 'json', 'sarif', 'markdown'].includes(o.format)) throw new UsageError(`Unknown format ${o.format}`);
  if (o.failOn && !(o.failOn in SEVERITY_RANK)) throw new UsageError(`--fail-on must be critical, error, warn, info or none`);
  if (o.asOf) parseDay(o.asOf);
  if (o.paths.length > 1) throw new UsageError('Give one path to scan.');
  return o;
}

class UsageError extends Error {}

function loadConfig(root) {
  const p = join(root, '.ossaihub-doctor.json');
  if (!existsSync(p)) return {};
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { throw new UsageError(`Can't read .ossaihub-doctor.json: ${e.message}`); }
}

function explainRule(rule, c, asOf) {
  const L = [];
  L.push('');
  L.push(`  ${c.bold(rule.title)}`);
  L.push(c.gray(`  ${rule.id} · ${rule.category}${rule.severity ? ` · ${rule.severity}` : ''}${rule.date ? ` · date ${rule.date}` : ''} · checked ${rule.checked}`));
  L.push('');
  if (rule.kind === 'model') {
    L.push(`  ${c.bold('Model'.padEnd(44))} ${c.bold('Shutdown'.padEnd(11))} ${c.bold('Replacement')}`);
    for (const [id, info] of rule.models) {
      const left = daysBetween(asOf, info.shutdown);
      const when = left <= 0 ? c.red(info.shutdown) : left <= 90 ? c.yellow(info.shutdown) : info.shutdown;
      L.push(`  ${id.padEnd(44)} ${when}${' '.repeat(Math.max(1, 12 - info.shutdown.length))}${info.to || c.gray('none named')}`);
    }
    if (rule.fixNote) L.push(`\n  ${rule.fixNote}`);
    if (rule.providerNote) L.push(`  ${rule.providerNote}`);
  } else {
    L.push(`  ${rule.message}`);
    L.push('');
    L.push(`  ${c.green('fix')}  ${rule.fix}`);
    const bad = (rule.examples.bad || [])[0];
    const good = (rule.examples.good || [])[0];
    const txt = (e) => (typeof e === 'string' ? e : e.text);
    if (bad) { L.push(''); L.push(c.red('  before')); txt(bad).split('\n').forEach((l) => L.push(c.red(`    ${l}`))); }
    if (good) { L.push(c.green('  after')); txt(good).split('\n').forEach((l) => L.push(c.green(`    ${l}`))); }
  }
  L.push('');
  L.push(`  ${c.blue('source')}  ${rule.source}`);
  for (const s of rule.sources || []) L.push(`          ${s}`);
  L.push(`  ${c.blue('docs')}    ${ruleUrl(rule.id)}`);
  for (const l of rule.learn) L.push(`          ${l}`);
  L.push('');
  return L.join('\n');
}

function listRules(rules, c) {
  const L = [''];
  const cats = ['model', 'security', 'api', 'library', 'testing', 'privacy'];
  const names = { model: 'Model shutdowns', security: 'Security', api: 'Provider APIs', library: 'Libraries', testing: 'Testing', privacy: 'Privacy & telemetry' };
  for (const cat of cats) {
    const rs = rules.filter((r) => r.category === cat);
    if (!rs.length) continue;
    L.push(`  ${c.bold(names[cat])} ${c.gray(`(${rs.length})`)}`);
    for (const r of rs) L.push(`    ${c.cyan(r.id.padEnd(40))} ${r.title}`);
    L.push('');
  }
  const models = rules.filter((r) => r.kind === 'model').reduce((n, r) => n + r.models.size, 0);
  L.push(c.gray(`  ${rules.length} rules covering ${models} model IDs. Details: ossaihub-doctor --explain <rule-id>`));
  L.push('');
  return L.join('\n');
}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr, cwd = process.cwd() } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) {
    if (e instanceof UsageError) { stderr.write(`ossaihub-doctor: ${e.message}\n`); return 2; }
    throw e;
  }
  if (o.help) { stdout.write(HELP); return 0; }
  if (o.version) { stdout.write(`${VERSION}\n`); return 0; }

  const toFile = Boolean(o.output);
  const c = makeColors(o.format === 'text' && !toFile && shouldUseColor(stdout, o.color));
  const { rules, checked } = loadRules();
  const asOf = o.asOf || todayUTC();

  if (o.listRules) { stdout.write(listRules(rules, c)); return 0; }
  if (o.explain) {
    const rule = rules.find((r) => r.id === o.explain);
    if (!rule) { stderr.write(`ossaihub-doctor: no rule "${o.explain}". Run --rules for the list.\n`); return 2; }
    stdout.write(explainRule(rule, c, asOf));
    return 0;
  }

  const root = resolve(cwd, o.paths[0] || '.');
  if (!existsSync(root) || !statSync(root).isDirectory()) { stderr.write(`ossaihub-doctor: ${root} is not a folder\n`); return 2; }
  let config;
  try { config = loadConfig(root); } catch (e) { stderr.write(`ossaihub-doctor: ${e.message}\n`); return 2; }

  const result = scanProject(root, {
    rules, asOf,
    ignore: [...(config.ignore || []), ...o.ignore],
    disable: [...(config.disable || []), ...o.disable],
    only: o.only,
  });
  const score = computeScore(result.findings);
  const ctx = { c, version: VERSION, checked, rulesTotal: rules.length, score, rules, quiet: o.quiet };

  if (o.badge) {
    stdout.write(`\n  Your score: ${score.value}/100 (${score.grade}). Paste this into your README:\n\n${badgeMarkdown(score.value)}\n\n`);
    stdout.write(c.gray('  The badge is a snapshot. Re-run (or use the GitHub Action) to keep it honest.\n\n'));
    return 0;
  }

  if (o.telemetryEnv) {
    const lines = [];
    const seen = new Set();
    for (const f of result.findings) {
      if (!f.optOut || seen.has(f.ruleId)) continue;
      seen.add(f.ruleId);
      lines.push(`# ${f.title} (${f.url})`);
      lines.push(...f.optOut.split('\n'));
    }
    if (!lines.length) stdout.write('\n  None of the libraries we track send telemetry here (or you already opted out).\n\n');
    else stdout.write(`\n# Add to your .env, Dockerfile or CI environment to opt out of telemetry:\n${lines.join('\n')}\n\n`);
    return 0;
  }

  if (o.fix) {
    const plans = planFixes(result.findings, { unsafe: o.unsafe });
    const write = !o.dryRun;
    const applied = applyFixes(root, plans, { write });
    const secretRes = rules.filter((r) => r.redact).flatMap((r) => r.patterns.map((x) => x.re));
    const mask = (line) => secretRes.reduce((t, re) => t.replace(re, (m) => maskSecret(m)), line);
    stdout.write(renderFixResults(applied, { c, write, unsafe: o.unsafe, mask }));
    if (!write) return 0;
    const after = scanProject(root, { rules, asOf, ignore: [...(config.ignore || []), ...o.ignore], disable: [...(config.disable || []), ...o.disable], only: o.only });
    const s2 = computeScore(after.findings);
    stdout.write(`\n  Health ${score.value} → ${c.bold(String(s2.value))}/100. ${after.findings.length ? `${after.findings.length} findings left: run ossaihub-doctor again to see them.` : 'All clear.'}\n\n`);
    return 0;
  }

  let report;
  if (o.format === 'json') report = renderJson(result, ctx);
  else if (o.format === 'sarif') report = renderSarif(result, ctx);
  else if (o.format === 'markdown') report = renderMarkdown(result, ctx);
  else report = renderTerminal(result, ctx);

  if (toFile) {
    writeFileSync(resolve(cwd, o.output), `${report}\n`);
    stderr.write(`ossaihub-doctor: wrote ${o.output} (score ${score.value}/100, ${result.findings.length} findings)\n`);
  } else stdout.write(`${report}\n`);

  const failOn = o.failOn || config.failOn || 'error';
  if (failOn === 'none') return 0;
  const threshold = SEVERITY_RANK[failOn];
  return result.findings.some((f) => SEVERITY_RANK[f.severity] >= threshold) ? 1 : 0;
}
