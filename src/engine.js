// The scanner: run every rule over every file and return findings.
import { join } from 'node:path';
import { listFiles, readText, notebookToText, auxEnvTexts } from './files.js';
import { collectDeps, whenDepMet } from './deps.js';
import { daysBetween, severityForDate, SEVERITY_RANK, ruleUrl, todayUTC } from './util.js';

const COMMENT_LINE = /^\s*(?:#|\/\/|\/\*|\*|--|;|<!--|REM\b)/;
const IGNORE_RE = /doctor-ignore(-next-line)?(?::\s*([\w\s,-]+))?/;

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineIndexAt(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function getLine(text, starts, idx) {
  const start = starts[idx];
  const end = idx + 1 < starts.length ? starts[idx + 1] - 1 : text.length;
  return text.slice(start, end).replace(/\r$/, '');
}

function ignored(ruleId, line, prevLine) {
  for (const [l, needNext] of [[line, false], [prevLine, true]]) {
    if (!l) continue;
    const m = l.match(IGNORE_RE);
    if (!m) continue;
    if (Boolean(m[1]) !== needNext) continue;
    if (!m[2]) return true;
    const ids = m[2].split(/[\s,]+/).filter(Boolean);
    if (ids.includes(ruleId)) return true;
  }
  return false;
}

export function maskSecret(s) {
  if (s.length <= 10) return '•'.repeat(s.length);
  return `${s.slice(0, 8)}…${'•'.repeat(4)} (redacted)`;
}

function trimSnippet(s, col, max = 120) {
  const t = s.replace(/\t/g, '  ');
  if (t.length <= max) return t.trim();
  const start = Math.max(0, Math.min(col - 40, t.length - max));
  return `${start > 0 ? '…' : ''}${t.slice(start, start + max).trim()}…`;
}

/** Build the finding fields that depend on the rule type. */
function describe(rule, matchText, asOf) {
  if (rule.kind === 'model') {
    const info = rule.models.get(matchText.replace(/-v\d+(?::\d+)?$/, '')) || rule.models.get(matchText);
    if (!info) return null;
    const left = daysBetween(asOf, info.shutdown);
    const severity = severityForDate(info.shutdown, asOf);
    const id = matchText.replace(/-v\d+(?::\d+)?$/, '');
    const title = left <= 0
      ? `"${id}" was shut down on ${info.shutdown}`
      : `"${id}" shuts down on ${info.shutdown} (in ${left} day${left === 1 ? '' : 's'})`;
    const message = left <= 0
      ? `${rule.provider} shut down ${id} on ${info.shutdown}. Requests to it fail.`
      : `${rule.provider} shuts down ${id} on ${info.shutdown}. After that, requests to it fail.`;
    const fixParts = [];
    if (info.to) fixParts.push(`Switch to "${info.to}" (${rule.provider}'s listed replacement).`);
    else fixParts.push(`${rule.provider} names no one-to-one replacement. Pick a current model.`);
    if (rule.fixNote) fixParts.push(rule.fixNote);
    return {
      severity, title, message, fix: fixParts.join(' '), note: rule.providerNote, date: info.shutdown, daysLeft: left,
      model: { id, to: info.to, shutdown: info.shutdown },
      // Cloud resellers (Bedrock IDs end in -v1:0) keep their own schedules, so never auto-apply there.
      autofix: info.to ? { replacement: matchText.replace(id, info.to), safe: left <= 0 && id === matchText, note: rule.fixNote } : null,
    };
  }
  const severity = rule.date ? severityForDate(rule.date, asOf) : rule.severity;
  let autofix = null;
  if (rule.autofix) {
    const re = rule.autofix.findRe;
    const replacement = re ? matchText.replace(re, rule.autofix.replace) : rule.autofix.replace;
    if (replacement !== matchText) autofix = { replacement, safe: Boolean(rule.autofix.safe), note: rule.autofix.note || null };
  }
  return {
    severity, title: rule.title, message: rule.message, fix: rule.fix,
    date: rule.date, daysLeft: rule.date ? daysBetween(asOf, rule.date) : null, autofix,
  };
}

/**
 * Scan one file's text. Returns { findings, projectHits } where projectHits lists rule ids whose
 * unlessProject pattern appeared in this file.
 */
export function scanText({ rel, kinds, text, rules, asOf = todayUTC(), deps = new Map(), lineMap = null }) {
  const findings = [];
  const projectHits = [];
  const starts = lineStarts(text);
  for (const rule of rules) {
    if (rule.unlessProject && rule.unlessProject.test(text)) projectHits.push(rule.id);
    let kindOk = false;
    for (const k of kinds) if (rule.files.has(k)) { kindOk = true; break; }
    if (!kindOk) continue;
    if (rule.path && !rule.path.test(rel)) continue;
    if (rule.whenDep && !whenDepMet(rule.whenDep, deps)) continue;

    if (rule.pathPattern && rule.pathPattern.test(rel)) {
      const d = describe(rule, rel, asOf);
      findings.push(makeFinding(rule, d, rel, 1, 1, rel.split('/').pop(), getLine(text, starts, 0), null, lineMap));
    }
    if (!rule.patterns.length) continue;
    if (rule.requires && !rule.requires.test(text)) continue;
    if (rule.unless && rule.unless.test(text)) continue;

    for (const re of rule.patterns) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        const at = rule.pointAt === 'end' ? m.index + m[0].length - 1 : m.index;
        const li = lineIndexAt(starts, at);
        const line = getLine(text, starts, li);
        const prev = li > 0 ? getLine(text, starts, li - 1) : '';
        if (ignored(rule.id, line, prev)) continue;
        if (rule.kind === 'model' && COMMENT_LINE.test(line)) continue;
        if (rule.unlessLine && rule.unlessLine.test(line)) continue;
        const d = describe(rule, m[0], asOf);
        if (!d) continue;
        const col = Math.max(1, at - starts[li] + 1);
        const span = lineMap ? null : { offset: m.index, length: m[0].length };
        findings.push(makeFinding(rule, d, rel, li + 1, col, m[0], line, span, lineMap));
      }
    }
  }
  return { findings, projectHits };
}

function makeFinding(rule, d, rel, line, column, matchText, lineText, span, lineMap) {
  let shownMatch = matchText;
  let snippet = lineText;
  if (rule.redact) {
    shownMatch = maskSecret(matchText);
    snippet = lineText.split(matchText).join(shownMatch);
  }
  let location = `${rel}:${line}`;
  let cell = null;
  if (lineMap) {
    const pos = lineMap[line - 1] || { cell: 0, line: 0 };
    cell = pos.cell;
    location = `${rel} [cell ${pos.cell}]:${pos.line}`;
  }
  const autofix = d.autofix && span ? { ...d.autofix, ...span, original: matchText } : null;
  return {
    ruleId: rule.id,
    kind: rule.kind,
    category: rule.category,
    severity: d.severity,
    title: d.title,
    message: d.message,
    fix: d.fix,
    note: d.note || null,
    file: rel,
    line,
    column,
    cell,
    location,
    match: shownMatch,
    snippet: trimSnippet(snippet, column),
    date: d.date || null,
    daysLeft: d.daysLeft ?? null,
    model: d.model || null,
    autofix,
    fixNote: d.autofix && !span ? 'Edit notebooks by hand.' : null,
    optOut: rule.optOut || null,
    url: ruleUrl(rule.id),
    learn: rule.learn,
    source: rule.source,
    checked: rule.checked,
  };
}

/**
 * Scan a whole project.
 * opts: { rules, asOf, ignore: [globs], disable: [ruleIds], only: [ruleIds] }
 */
export function scanProject(root, opts) {
  const t0 = Date.now();
  const asOf = opts.asOf || todayUTC();
  const disabled = new Set(opts.disable || []);
  const only = opts.only && opts.only.length ? new Set(opts.only) : null;
  const rules = opts.rules.filter((r) => !disabled.has(r.id) && (!only || only.has(r.id)));
  const { files, usedGit } = listFiles(root, { ignore: opts.ignore || [] });

  const texts = new Map();
  const deps = new Map();
  for (const f of files) {
    const text = readText(join(root, f.rel));
    if (text == null) continue;
    texts.set(f.rel, text);
    if (f.kinds.has('deps')) collectDeps(deps, f.rel, text);
  }

  let findings = [];
  const projectHits = new Set();
  let scanned = 0;
  for (const f of files) {
    let text = texts.get(f.rel);
    if (text == null) continue;
    scanned++;
    let lineMap = null;
    if (f.kinds.has('notebook')) {
      const nb = notebookToText(text);
      if (!nb) continue;
      text = nb.text;
      lineMap = nb.map;
    }
    const res = scanText({ rel: f.rel, kinds: f.kinds, text, rules, asOf, deps, lineMap });
    findings.push(...res.findings);
    res.projectHits.forEach((id) => projectHits.add(id));
  }
  for (const t of auxEnvTexts(root)) {
    for (const r of rules) if (r.unlessProject && r.unlessProject.test(t)) projectHits.add(r.id);
  }

  findings = findings.filter((f) => !projectHits.has(f.ruleId));
  const seenOnce = new Set();
  const onceRules = new Set(rules.filter((r) => r.once).map((r) => r.id));
  findings = findings.filter((f) => {
    if (!onceRules.has(f.ruleId)) return true;
    if (seenOnce.has(f.ruleId)) return false;
    seenOnce.add(f.ruleId);
    return true;
  });
  findings.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]
    || a.ruleId.localeCompare(b.ruleId) || a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);

  return {
    root, asOf, findings, filesScanned: scanned, usedGit, deps,
    rulesUsed: rules.length, durationMs: Date.now() - t0,
  };
}
