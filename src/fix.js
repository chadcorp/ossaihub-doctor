// Apply autofixes. Safe fixes can't break code that works today (e.g. swapping a model ID that
// already returns 404). Unsafe fixes change working code and need a quick review.
import { readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Plan edits per file. Returns [{ file, edits: [{offset, length, original, replacement, line, ruleId, safe, note}] }].
 */
export function planFixes(findings, { unsafe = false } = {}) {
  const byFile = new Map();
  for (const f of findings) {
    if (!f.autofix) continue;
    if (!f.autofix.safe && !unsafe) continue;
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file).push({
      offset: f.autofix.offset,
      length: f.autofix.length,
      original: f.autofix.original,
      replacement: f.autofix.replacement,
      line: f.line,
      ruleId: f.ruleId,
      safe: f.autofix.safe,
      note: f.autofix.note,
    });
  }
  const plans = [];
  for (const [file, edits] of byFile) {
    edits.sort((a, b) => a.offset - b.offset);
    const clean = [];
    let end = -1;
    for (const e of edits) {
      if (e.offset < end) continue; // overlapping match from another rule: keep the first
      clean.push(e);
      end = e.offset + e.length;
    }
    plans.push({ file, edits: clean });
  }
  plans.sort((a, b) => a.file.localeCompare(b.file));
  return plans;
}

export function countFixable(findings) {
  let safe = 0;
  let unsafe = 0;
  for (const f of findings) {
    if (!f.autofix) continue;
    if (f.autofix.safe) safe++; else unsafe++;
  }
  return { safe, unsafe };
}

/** Apply plans to disk (or just compute) and return per-file before/after line pairs for display. */
export function applyFixes(root, plans, { write = true } = {}) {
  const results = [];
  for (const plan of plans) {
    const abs = join(root, plan.file);
    let st = null;
    try { st = lstatSync(abs); } catch { /* gone */ }
    if (!st || !st.isFile()) { results.push({ file: plan.file, skipped: 'not a regular file', changes: [], edits: [] }); continue; }
    const before = readFileSync(abs, 'utf8');
    // Make sure the file hasn't changed since the scan.
    const stale = plan.edits.some((e) => before.slice(e.offset, e.offset + e.length) !== e.original);
    if (stale) { results.push({ file: plan.file, skipped: 'file changed since scan', changes: [], edits: [] }); continue; }
    let after = '';
    let pos = 0;
    for (const e of plan.edits) {
      after += before.slice(pos, e.offset) + e.replacement;
      pos = e.offset + e.length;
    }
    after += before.slice(pos);
    const bl = before.split('\n');
    const al = after.split('\n');
    const changes = [];
    if (bl.length === al.length) {
      for (let i = 0; i < bl.length; i++) if (bl[i] !== al[i]) changes.push({ line: i + 1, before: bl[i], after: al[i] });
    } else {
      for (const e of plan.edits) changes.push({ line: e.line, before: e.original, after: e.replacement });
    }
    if (write) writeFileSync(abs, after);
    results.push({ file: plan.file, edits: plan.edits, changes });
  }
  return results;
}
