// Health score: each distinct problem (rule + model ID) multiplies the score down by its weight.
// Repeating the same problem in 40 files costs the same as having it once, so the score
// reflects how many different things need fixing, not how big the repo is.
// One critical problem alone lands at 65 (sick), one broken call at 88, one deprecation at 95.

export const WEIGHTS = { critical: 0.35, error: 0.12, warn: 0.05, info: 0.01 };
export const INFO_CAP = 5;

export function problemKey(f) {
  if (!f.model) return f.ruleId;
  // Names that are only listed, in examples or in tests are one problem per rule however many there are.
  if (f.model.role) return `${f.ruleId}:${f.model.role}`;
  return f.model.via ? `${f.ruleId}:${f.model.id}:${f.model.via}` : `${f.ruleId}:${f.model.id}`;
}

/**
 * Title for a group of findings that share a problem key. A group of listed or test-only names
 * can hold several models: say how many and name the first few.
 */
export function groupTitle(items) {
  const f = items[0];
  const role = f.model && f.model.role;
  if (!role) return f.title;
  const ids = [...new Set(items.map((x) => x.model.id))];
  if (ids.length === 1) return f.title;
  const names = `${ids.slice(0, 3).join(', ')}${ids.length > 3 ? ` and ${ids.length - 3} more` : ''}`;
  const where = { listed: 'are listed here', example: 'appear in examples', test: 'are used in tests' }[role];
  return `${ids.length} ${f.model.provider} model names with a shutdown date ${where}: ${names}`;
}

/** For such a group: each model with its date, soonest first, e.g. "gpt-4 (shut down 2026-10-23)". */
export function groupModels(items, asOf) {
  const seen = new Map();
  for (const x of items) if (x.model && !seen.has(x.model.id)) seen.set(x.model.id, x.model.shutdown);
  return [...seen].sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
    .map(([id, day]) => `${id} (${day <= asOf ? 'shut down' : 'shuts down'} ${day})`);
}

export function score(findings) {
  const worst = new Map();
  const rank = { critical: 4, error: 3, warn: 2, info: 1 };
  for (const f of findings) {
    const k = problemKey(f);
    const prev = worst.get(k);
    if (!prev || rank[f.severity] > rank[prev]) worst.set(k, f.severity);
  }
  let factor = 1;
  let infos = 0;
  for (const sev of worst.values()) {
    if (sev === 'info') { if (infos++ >= INFO_CAP) continue; }
    factor *= 1 - WEIGHTS[sev];
  }
  const value = Math.round(100 * factor);
  return { value, grade: grade(value), problems: worst.size };
}

export function grade(v) {
  if (v >= 90) return 'healthy';
  if (v >= 70) return 'needs care';
  if (v >= 40) return 'sick';
  return 'critical';
}

export function counts(findings) {
  const c = { critical: 0, error: 0, warn: 0, info: 0 };
  const seen = new Set();
  for (const f of findings) {
    const k = problemKey(f);
    if (seen.has(k)) continue;
    seen.add(k);
    c[f.severity]++;
  }
  return c;
}

export function badgeColor(v) {
  if (v >= 90) return 'brightgreen';
  if (v >= 70) return 'yellow';
  if (v >= 40) return 'orange';
  return 'red';
}

export function badgeMarkdown(v) {
  const label = 'OSSAIHub_--_Repo_Doctor'; // shields.io: "--" is a dash, "_" a space
  const msg = encodeURIComponent(`${v}/100`);
  return `[![OSSAIHub - Repo Doctor: ${v}/100](https://img.shields.io/badge/${label}-${msg}-${badgeColor(v)})](https://ossaihub.com/doctor/)`;
}

/** The places to show for one problem: several names on one line (a list, a row of a table) are one place. */
export function groupPlaces(items) {
  const grouped = items[0].model && items[0].model.role;
  return grouped ? items.filter((x, i, all) => all.findIndex((y) => y.location === x.location) === i) : items;
}

/** The fix text for one problem: a grouped note about a single model also names its replacement. */
export function groupFix(items) {
  const f = items[0];
  const single = f.model && f.model.role && f.model.to && new Set(items.map((x) => x.model.id)).size === 1;
  return single ? `${f.fix} ${f.model.provider}'s replacement is "${f.model.to}".` : f.fix;
}
