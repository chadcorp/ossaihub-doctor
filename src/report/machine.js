// JSON, SARIF 2.1.0 and Markdown reports.
import { counts as countProblems, problemKey, groupTitle, groupPlaces, groupFix } from '../score.js';
import { DOCTOR_URL, PRODUCT, SEVERITY_RANK, plural } from '../util.js';

function publicFinding(f) {
  const { autofix, ...rest } = f;
  return {
    ...rest,
    autofix: autofix ? { replacement: autofix.replacement, safe: autofix.safe, note: autofix.note || null } : null,
  };
}

export function renderJson(result, { version, checked, score }) {
  return JSON.stringify({
    tool: { name: 'ossaihub-doctor', version, rulesChecked: checked, url: DOCTOR_URL },
    asOf: result.asOf,
    filesScanned: result.filesScanned,
    score: score.value,
    grade: score.grade,
    counts: countProblems(result.findings),
    findings: result.findings.map(publicFinding),
  }, null, 2);
}

const SARIF_LEVEL = { critical: 'error', error: 'error', warn: 'warning', info: 'note' };
const SECURITY_SEVERITY = { critical: '9.0', error: '7.0', warn: '5.0', info: '2.0' };

const sarifPlace = (f) => ({
  physicalLocation: {
    artifactLocation: { uri: f.file },
    region: { startLine: f.line, startColumn: f.column },
  },
});
const MAX_RELATED = 50;

/**
 * One result per finding. Names that are only listed, in examples or in tests are one result per
 * rule, placed at the first of them with the others as related locations: a price table with
 * thirty retired models is one alert in code scanning, not thirty.
 */
function sarifResults(findings, index) {
  const results = [];
  const groups = new Map();
  for (const f of findings) {
    if (!(f.model && f.model.role)) {
      results.push({
        ruleId: f.ruleId,
        ruleIndex: index.get(f.ruleId),
        level: SARIF_LEVEL[f.severity],
        message: { text: `${f.title}. ${f.fix} (${f.url})` },
        locations: [sarifPlace(f)],
        partialFingerprints: { problem: `${problemKey(f)}:${f.file}:${f.line}` },
      });
      continue;
    }
    const k = problemKey(f);
    if (!groups.has(k)) { groups.set(k, { at: results.length, items: [] }); results.push(null); }
    groups.get(k).items.push(f);
  }
  for (const [k, { at, items }] of groups) {
    const f = items[0];
    const places = groupPlaces(items);
    const more = places.length > 1 ? ` ${plural(places.length, 'place')} in this project.` : '';
    results[at] = {
      ruleId: f.ruleId,
      ruleIndex: index.get(f.ruleId),
      level: SARIF_LEVEL[f.severity],
      message: { text: `${groupTitle(items)}.${more} ${groupFix(items)} (${f.url})` },
      locations: [sarifPlace(f)],
      ...(places.length > 1 ? {
        relatedLocations: places.slice(1, MAX_RELATED + 1).map((x, i) => ({ id: i + 1, ...sarifPlace(x), message: { text: x.title } })),
      } : {}),
      partialFingerprints: { problem: k },
    };
  }
  return results;
}

export function renderSarif(result, { version, rules }) {
  const used = new Set(result.findings.map((f) => f.ruleId));
  const ruleList = rules.filter((r) => used.has(r.id));
  const index = new Map(ruleList.map((r, i) => [r.id, i]));
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: PRODUCT,
          version,
          informationUri: DOCTOR_URL,
          rules: ruleList.map((r) => ({
            id: r.id,
            name: r.id.replace(/(^|-)(\w)/g, (_, __, ch) => ch.toUpperCase()),
            shortDescription: { text: r.title },
            fullDescription: { text: r.kind === 'model' ? `${r.title}. Source: ${r.source}` : `${r.message} Source: ${r.source}` },
            helpUri: `${DOCTOR_URL}${r.id}/`,
            help: { text: r.kind === 'model' ? (r.fixNote || r.title) : r.fix },
            properties: {
              tags: ['ai', r.category, ...(r.category === 'security' ? ['security'] : [])],
              ...(r.category === 'security' ? { 'security-severity': SECURITY_SEVERITY[r.severity || 'warn'] } : {}),
            },
          })),
        },
      },
      results: sarifResults(result.findings, index),
    }],
  };
  return JSON.stringify(sarif, null, 2);
}

const MD_ICON = { critical: '🟥 critical', error: '🔴 error', warn: '🟡 warning', info: '🔵 note' };

export function renderMarkdown(result, { version, checked, score }) {
  const cnt = countProblems(result.findings);
  const lines = [];
  lines.push(`## 🩺 ${PRODUCT}: ${score.value}/100 (${score.grade})`);
  lines.push('');
  if (result.findings.length === 0) {
    lines.push(`No problems found. Rules checked ${checked}.`);
  } else {
    const parts = [[cnt.critical, 'critical', 'critical'], [cnt.error, 'error'], [cnt.warn, 'warning'], [cnt.info, 'note']]
      .filter(([n]) => n).map(([n, one, many]) => plural(n, one, many));
    lines.push(`${parts.join(' · ')}. Rules checked ${checked}, as of ${result.asOf}.`);
    lines.push('');
    lines.push('| Severity | Problem | Where | Fix |');
    lines.push('| --- | --- | --- | --- |');
    const groups = new Map();
    for (const f of result.findings) {
      const k = problemKey(f);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(f);
    }
    const sorted = [...groups.values()].sort((a, b) => SEVERITY_RANK[b[0].severity] - SEVERITY_RANK[a[0].severity]);
    const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
    for (const g of sorted) {
      const f = g[0];
      const places = groupPlaces(g);
      const where = places.slice(0, 3).map((x) => `\`${x.location}\``).join('<br>') + (places.length > 3 ? `<br>+${places.length - 3} more` : '');
      lines.push(`| ${MD_ICON[f.severity]} | [${esc(groupTitle(g))}](${f.url}) | ${where} | ${esc(groupFix(g))} |`);
    }
  }
  lines.push('');
  lines.push(`<sub>Generated by [${PRODUCT}](${DOCTOR_URL}) ${version}. Every rule links to its source.</sub>`);
  return lines.join('\n');
}
