// The scanner: run every rule over every file and return findings.
import { join } from 'node:path';
import { listFiles, readText, notebookToText, auxEnvTexts } from './files.js';
import { collectDeps, whenDepMet } from './deps.js';
import { extname } from 'node:path';
import { daysBetween, severityForDate, SEVERITY_RANK, ruleUrl, todayUTC } from './util.js';
import { classifyModelUse, fileReseller, tripleQuotedLines, TEST_PATH } from './context.js';

const HASH_EXT = new Set(['.rb', '.ex', '.exs', '.r', '.jl', '.php']);
const NO_SLASH_EXT = new Set(['.rb', '.ex', '.exs', '.r', '.jl', '.lua']);

/** A regex for lines that are only a comment, in this file's language. */
export function commentLineRegex(rel, kinds) {
  const ext = extname(rel).toLowerCase();
  const alts = [];
  const config = kinds.has('config') && ext !== '.json' && ext !== '.xml';
  if (kinds.has('python') || kinds.has('shell') || kinds.has('docker') || kinds.has('deps') || config || HASH_EXT.has(ext)) alts.push('#');
  if (kinds.has('js') || (kinds.has('othercode') && !NO_SLASH_EXT.has(ext)) || ['.jsonc', '.tf', '.hcl'].includes(ext)) alts.push('\\/\\/', '\\/\\*', '\\*(?=\\s|\\/|$)');
  if (ext === '.lua') alts.push('--');
  if (['.ini', '.cfg', '.conf'].includes(ext)) alts.push(';');
  if (['.xml', '.vue', '.svelte', '.astro'].includes(ext)) alts.push('<!--');
  if (ext === '.bat' || ext === '.cmd') alts.push('(?:REM\\b|::)');
  return alts.length ? new RegExp(`^\\s*(?:${alts.join('|')})`, 'i') : null;
}

/**
 * Where a comment starts at the end of a code line ("x = 1  # note"), or -1.
 * Quotes are tracked so that "#" and "//" inside a string don't count. When in doubt it returns -1.
 */
export function trailingCommentStart(line, { hash, slash, backtick }) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || (backtick && ch === '`')) { quote = ch; continue; }
    if (hash && ch === '#' && (hash === 'any' || i === 0 || /\s/.test(line[i - 1]))) return i;
    if (slash && ch === '/' && line[i + 1] === '/' && line[i - 1] !== ':') return i;
  }
  return -1;
}

/** String spans of one JSON line: [start, end, holdsNewline]. */
function jsonStringSpans(line) {
  const spans = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '"') { i++; continue; }
    let j = i + 1;
    let nl = false;
    while (j < line.length && line[j] !== '"') {
      if (line[j] === '\\') { if (line[j + 1] === 'n') nl = true; j += 2; } else j++;
    }
    spans.push([i, j, nl]);
    i = j + 1;
  }
  return spans;
}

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

/** Parse a doctor-ignore directive on a line: null, or { next, ids } (ids null = every rule). */
function parseIgnore(l) {
  if (!l || !l.includes('doctor-ignore')) return null;
  const m = l.match(IGNORE_RE);
  if (!m) return null;
  return { next: Boolean(m[1]), ids: m[2] ? m[2].split(/[\s,]+/).filter(Boolean) : null };
}

function ignored(ruleId, self, prev) {
  for (const [d, needNext] of [[self, false], [prev, true]]) {
    if (!d || d.next !== needNext) continue;
    if (!d.ids || d.ids.includes(ruleId)) return true;
  }
  return false;
}

// On a very long line (minified data, a one-line JSON file) only the text around a match is looked at,
// so the cost of a match does not grow with the length of the line.
const LONG_LINE = 2000;
function viewOf(line, col, len) {
  if (line.length <= LONG_LINE) return { text: line, col };
  const a = Math.max(0, col - 700);
  return { text: line.slice(a, col + len + 300), col: col - a };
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

// A line that checks a result rather than making a call: assert x == "gpt-4o", #[case("gpt-4o")].
const TEST_LINE = /^\s*(?:assert\b|assert_\w+!?\s*\(|expect\s*\(|#\[(?:case|test|rstest|tokio::test)|@pytest\.mark\.)/;
// Database migrations are a record of the past: nobody should edit a default in one.
const MIGRATION_PATH = /(?:^|\/)(?:migrations|alembic\/versions)\//i;
// "o1" and "o3" are two characters: outside a model setting they need more than quotes around them.
const SHORT_ID_CONTEXT = /openai|llm|model|chat|complet|respons|agent/i;

/** Finding fields for a model ID: a use, a name on a cloud platform, or a listed, example or test name. */
function describeModel(rule, matchText, asOf, use, rel, line = '') {
  const bare = matchText.replace(/-v\d+(?::\d+)?$/, '');
  const id = rule.models.has(bare) ? bare : matchText;
  const info = rule.models.get(id);
  if (!info) return null;
  const left = daysBetween(asOf, info.shutdown);
  const model = { id, to: info.to, shutdown: info.shutdown, via: use.reseller || null, role: null, provider: rule.provider };
  const path = info.to ? `"${info.to}" (follows ${rule.provider}'s listed replacements)` : null;

  if (use.reseller) {
    // A cloud platform's copy of the model. The vendor's date does not apply there.
    const when = left <= 0 ? `shut it down on ${info.shutdown}` : `shuts it down on ${info.shutdown}`;
    return {
      severity: 'info',
      title: `"${id}" through ${use.reseller}: ${rule.provider}'s own API ${when}`,
      message: `${use.reseller} keeps its own end dates for ${rule.provider} models, so this call can keep working after ${rule.provider}'s date, or stop before it.`,
      fix: `Look up the end date of "${id}" on ${use.reseller}.${path ? ` On ${rule.provider}'s own API the replacement is ${path}.` : ''}`,
      note: null, date: null, daysLeft: null, model, autofix: null,
    };
  }

  // A name in a list, a table or a comparison, in an example or in a test is worth cleaning up but
  // calls nothing by itself: a note, grouped per rule, never an error and never rewritten.
  const role = use.role === 'listed' || use.role === 'example' ? use.role
    : TEST_PATH.test(rel) || TEST_LINE.test(line) ? 'test' : null;
  if (role) {
    const gone = left <= 0;
    const when = `${gone ? 'shut down' : 'shuts down'} on ${info.shutdown}`;
    const fact = `${rule.provider} ${gone ? 'shut' : 'shuts'} ${id} down on ${info.shutdown}.`;
    const text = {
      listed: [`"${id}" is listed here (${when})`,
        `The name sits in a list, a table or a comparison, not behind a model setting, so nothing on this line fails by itself. ${fact}`,
        'Remove a name when you drop support for it. If the list feeds a model picker or a fallback chain, requests that pick a shut-down model fail.'],
      example: [`"${id}" is in an example (${when})`,
        `The name sits in a docstring, a help text or a message, so nothing on this line calls it. Whoever copies the example ${gone ? 'gets' : 'will get'} an error. ${fact}`,
        'Update the example when you next touch it.'],
      test: [`"${id}" is used in a test (${when})`,
        `A test that sends this name to the real API ${gone ? 'fails' : 'will fail'}; a test that mocks the API keeps passing. ${fact}`,
        'Update the name when you next touch the test.'],
    }[role];
    return {
      severity: 'info', title: text[0], message: text[1], fix: text[2],
      note: null, date: null, daysLeft: null, model: { ...model, role }, autofix: null,
    };
  }

  const title = left <= 0
    ? `"${id}" was shut down on ${info.shutdown}`
    : `"${id}" shuts down on ${info.shutdown} (in ${left} day${left === 1 ? '' : 's'})`;
  const message = left <= 0
    ? `${rule.provider} shut down ${id} on ${info.shutdown}. Requests to it fail.`
    : `${rule.provider} shuts down ${id} on ${info.shutdown}. After that, requests to it fail.`;
  const fixParts = [path ? `Switch to ${path}.` : `${rule.provider} names no one-to-one replacement. Pick a current model.`];
  if (rule.fixNote) fixParts.push(rule.fixNote);
  // Only swap the ID where it is the value of a model setting, and never in tests or fixtures,
  // where another line may still expect the old value.
  const canFix = info.to && use.fixable && !TEST_PATH.test(rel);
  return {
    severity: severityForDate(info.shutdown, asOf), title, message, fix: fixParts.join(' '),
    note: rule.providerNote, date: info.shutdown, daysLeft: left, model,
    autofix: canFix ? { replacement: matchText.replace(id, info.to), safe: left <= 0, note: rule.fixNote } : null,
  };
}

/** Finding fields for a pattern rule. */
function describe(rule, matchText, asOf) {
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
  const isCode = kinds.has('python') || kinds.has('js') || kinds.has('othercode');
  const isPython = kinds.has('python');
  const commentLine = commentLineRegex(rel, kinds);
  const backtick = kinds.has('js') || /\.go$/i.test(rel);
  // Which comment markers this file's language uses after code on the same line.
  const ext = extname(rel).toLowerCase();
  const trailing = {
    hash: isPython ? 'any' : (kinds.has('shell') || kinds.has('docker') || kinds.has('deps') || HASH_EXT.has(ext)
      || (kinds.has('config') && ext !== '.json' && ext !== '.xml')) && !kinds.has('js') ? 'word' : null,
    slash: kinds.has('js') || (kinds.has('othercode') && !NO_SLASH_EXT.has(ext)) || ['.jsonc', '.tf', '.hcl'].includes(ext),
    backtick,
  };
  // In a JSON file, a multi-line text stored in one string (an article, a code sample, a prompt)
  // is content, not configuration. Secrets are still reported there.
  const isJson = !lineMap && /\.jsonc?$/i.test(rel);
  // Everything known about a line is worked out once, however many matches land on it.
  const lineCache = new Map();
  const lineInfo = (li) => {
    let x = lineCache.get(li);
    if (!x) {
      const line = getLine(text, starts, li);
      x = {
        line,
        ignoreSelf: parseIgnore(line),
        ignorePrev: li > 0 ? parseIgnore(getLine(text, starts, li - 1)) : null,
        comment: commentLine ? commentLine.test(line) : false,
        commentStart: !lineMap && (trailing.hash || trailing.slash) ? trailingCommentStart(line, trailing) : -1,
        spans: null,
      };
      lineCache.set(li, x);
    }
    return x;
  };
  const inStoredText = (x, col) => {
    x.spans ??= jsonStringSpans(x.line);
    let lo = 0;
    let hi = x.spans.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const [from, to, nl] = x.spans[mid];
      if (col <= from) hi = mid - 1;
      else if (col > to) lo = mid + 1;
      else return nl;
    }
    return false;
  };
  let lines = null;
  let docLines = null;
  let mentionsOpenAI = null;
  const resellers = new Map();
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

    // One rule can have several patterns for the same thing: report a line once.
    const linesHit = rule.kind === 'rule' && rule.patterns.length > 1 ? new Set() : null;
    // The same model named twice on one line (id: 'x', api_id: 'x') is one finding, unless both can be fixed.
    const modelsHit = rule.kind === 'model' ? new Set() : null;
    for (const { re, kinds: only } of rule.patterns) {
      const linesBefore = linesHit ? new Set(linesHit) : null;
      if (only) {
        let ok = false;
        for (const k of kinds) if (only.has(k)) { ok = true; break; }
        if (!ok) continue;
      }
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        // A pattern that begins with "^\s*" can start on the blank line above: point at the first real character.
        const lead = m[0].length - m[0].trimStart().length;
        const at = rule.pointAt === 'end' ? m.index + m[0].length - 1 : m.index + lead;
        const li = lineIndexAt(starts, at);
        const x = lineInfo(li);
        const line = x.line;
        const atCol = at - starts[li];
        if (ignored(rule.id, x.ignoreSelf, x.ignorePrev)) continue;
        if (!rule.inComments && (x.comment || (x.commentStart >= 0 && atCol > x.commentStart))) continue;
        if (isPython) {
          lines ??= text.split('\n');
          docLines ??= tripleQuotedLines(lines);
          // Docstrings and other triple-quoted text describe code, they don't run it.
          if (rule.kind !== 'model' && !rule.inComments && docLines[li]) continue;
        }
        const view = viewOf(line, Math.max(0, Math.min(atCol, m.index - starts[li])), m[0].length);
        if (rule.unlessLine && rule.unlessLine.test(view.text)) continue;
        if (isJson && !rule.redact && inStoredText(x, atCol)) continue;
        let d;
        if (rule.kind === 'model') {
          if (MIGRATION_PATH.test(rel)) break;
          lines ??= text.split('\n');
          const mode = !isCode ? 'data' : docLines && docLines[li] ? 'text' : 'code';
          const bare = m[0].replace(/-v\d+(?::\d+)?$/, '');
          const id = rule.models.has(bare) ? bare : m[0];
          const use = classifyModelUse({ lines, li, line: view.text, col: view.col, matchText: m[0], id, mode, backtick });
          if (!use) continue;
          // "o1" and "o3" are too short to trust on their own: need a model setting or an OpenAI file.
          if (id.length <= 3 && !use.keyed) {
            if (!(mentionsOpenAI ??= /openai/i.test(text))) continue;
            const around = `${view.text.slice(0, view.col)}${view.text.slice(view.col + m[0].length)}`;
            if (!SHORT_ID_CONTEXT.test(around)) continue;
          }
          if (!use.reseller) {
            if (!resellers.has(rule.provider)) resellers.set(rule.provider, fileReseller(rule.provider, text));
            use.reseller = resellers.get(rule.provider);
          }
          d = describeModel(rule, m[0], asOf, use, rel, view.text);
        } else d = describe(rule, m[0], asOf);
        if (!d) continue;
        if (linesHit) {
          if (linesBefore.has(li)) continue;
          linesHit.add(li);
        }
        if (modelsHit) {
          const key = `${li}:${d.model.id}:${d.model.via || ''}`;
          if (!d.autofix && modelsHit.has(key)) continue;
          modelsHit.add(key);
        }
        const col = Math.max(1, atCol + 1);
        const span = lineMap ? null : { offset: m.index, length: m[0].length };
        const shown = line.length > LONG_LINE ? viewOf(line, atCol, 1) : { text: line, col: atCol };
        findings.push(makeFinding(rule, d, rel, li + 1, col, m[0], shown.text, span, lineMap, shown.col + 1));
      }
    }
  }
  return { findings, projectHits };
}

function makeFinding(rule, d, rel, line, column, matchText, lineText, span, lineMap, snippetCol = column) {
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
    snippet: trimSnippet(snippet, snippetCol),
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
    for (const f of res.findings) findings.push(f); // not push(...): a huge file can exceed the argument limit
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
