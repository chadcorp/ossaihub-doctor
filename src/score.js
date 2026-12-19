// Health score: each distinct problem (rule + model ID) multiplies the score down by its weight.
// Repeating the same problem in 40 files costs the same as having it once, so the score
// reflects how many different things need fixing, not how big the repo is.
// One critical problem alone lands at 65 (sick), one broken call at 88, one deprecation at 95.

export const WEIGHTS = { critical: 0.35, error: 0.12, warn: 0.05, info: 0.01 };
export const INFO_CAP = 5;

export function problemKey(f) {
  if (!f.model) return f.ruleId;
  return f.model.via ? `${f.ruleId}:${f.model.id}:${f.model.via}` : `${f.ruleId}:${f.model.id}`;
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
