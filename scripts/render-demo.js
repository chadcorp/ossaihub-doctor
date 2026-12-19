// Render real Repo Doctor output on examples/rotting-ai-app as an SVG "terminal screenshot".
// Usage: node scripts/render-demo.js [--full] > docs/demo.svg
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const full = process.argv.includes('--full');
const out = process.argv.find((a) => a.endsWith('.svg')) || join(root, 'docs', full ? 'demo-full.svg' : 'demo.svg');

const res = spawnSync(process.execPath, [join(root, 'bin/ossaihub-doctor.js'), 'examples/rotting-ai-app', '--as-of', process.env.DOCTOR_DEMO_AS_OF || '2026-12-19'], {
  cwd: root, env: { ...process.env, FORCE_COLOR: '1', NO_COLOR: undefined }, encoding: 'utf8',
});
let lines = res.stdout.replace(/\n+$/, '').split('\n');

// Keep the header, the first findings and the summary so the picture fits on one screen.
if (!full) {
  const plain = lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
  const blocks = [];
  let start = -1;
  plain.forEach((l, i) => {
    if (/^ {2}(?: CRITICAL |✖ ERROR|▲ WARN|● NOTE)/.test(l)) { if (start >= 0) blocks.push([start, i]); start = i; }
    if (/^ {2}─+$/.test(l) && start >= 0) { blocks.push([start, i]); start = -1; }
  });
  const sep = plain.findIndex((l) => /^ {2}─+$/.test(l));
  const header = lines.slice(0, 4);
  const picked = [];
  const pickIdx = (pred) => blocks.find(([s]) => pred(plain[s]));
  const want = [
    pickIdx((l) => l.includes('LiteLLM')),
    pickIdx((l) => l.includes('gpt-3.5-turbo')), // doctor-ignore
    pickIdx((l) => l.includes('gpt-4o-mini')), // doctor-ignore
    pickIdx((l) => l.includes('respx')),
  ].filter(Boolean);
  for (const [s, e] of want) picked.push(...lines.slice(s, e));
  const hidden = blocks.length - want.length;
  picked.push(`\x1b[90m  … ${hidden} more problems in this demo app (full output: docs/demo-full.svg)\x1b[0m`, '');
  lines = [...header, ...picked, ...lines.slice(sep)];
}

const FG = { 30: '#1e1e1e', 31: '#ff6b6b', 32: '#5af78e', 33: '#f3f99d', 34: '#57c7ff', 35: '#ff6ac1', 36: '#9aedfe', 37: '#f1f1f0', 90: '#7f8c98', 91: '#ff8787', 92: '#69ff94', 93: '#ffffa5', 96: '#a4ffff', 97: '#ffffff' };
const BG = { 41: '#d64545', 42: '#3a9a5a', 43: '#b5a300', 44: '#2f6fb0', 46: '#2a9fb0' };
// Terminals draw most emoji two columns wide.
const cw = (ch) => (/[\u23f3\u26a1]|\p{Extended_Pictographic}/u.test(ch) && !/[\u2714\u2716\u25b2\u25cf]/.test(ch) ? 2 : 1);
const width = (s) => [...s].reduce((n, ch) => n + (ch === '\ufe0f' ? 0 : cw(ch)), 0);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function parse(line) {
  const runs = [];
  let st = {};
  const re = /\x1b\[([0-9;]*)m/g;
  let last = 0;
  let m;
  while ((m = re.exec(line))) {
    if (m.index > last) runs.push({ text: line.slice(last, m.index), ...st });
    for (const code of m[1].split(';').map(Number)) {
      if (code === 0) st = {};
      else if (code === 1) st = { ...st, bold: true };
      else if (code === 2) st = { ...st, dim: true };
      else if (code === 4) st = { ...st, underline: true };
      else if (FG[code]) st = { ...st, fg: FG[code] };
      else if (BG[code]) st = { ...st, bg: BG[code] };
    }
    last = re.lastIndex;
  }
  if (last < line.length) runs.push({ text: line.slice(last), ...st });
  return runs;
}

const CW = 8.4;
const LH = 19;
const PAD = 22;
const TOP = 46;
const cols = Math.max(...lines.map((l) => width(l.replace(/\x1b\[[0-9;]*m/g, ''))), 80);
const W = Math.ceil(cols * CW + PAD * 2);
const H = TOP + lines.length * LH + PAD;

const body = [];
lines.forEach((line, i) => {
  const y = TOP + i * LH + 13;
  let x = PAD;
  for (const r of parse(line)) {
    const len = width(r.text);
    if (r.bg) body.push(`<rect x="${x.toFixed(1)}" y="${y - 14}" width="${(len * CW).toFixed(1)}" height="${LH - 1}" fill="${r.bg}" rx="2"/>`);
    const attrs = [`x="${x.toFixed(1)}"`, `y="${y}"`, `fill="${r.fg || '#e6e6e6'}"`];
    if (r.bold) attrs.push('font-weight="700"');
    if (r.underline) attrs.push('text-decoration="underline"');
    if (r.text.trim()) body.push(`<text ${attrs.join(' ')} xml:space="preserve">${esc(r.text)}</text>`);
    x += len * CW;
  }
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="OSSAIHub - Repo Doctor terminal output on a demo AI app">
<style>text{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:14px}</style>
<rect width="${W}" height="${H}" rx="10" fill="#14161b"/>
<circle cx="22" cy="20" r="6" fill="#ff5f56"/><circle cx="42" cy="20" r="6" fill="#ffbd2e"/><circle cx="62" cy="20" r="6" fill="#27c93f"/>
<text x="${W / 2}" y="25" fill="#8b949e" text-anchor="middle" font-size="13">npx ossaihub-doctor</text>
${body.join('\n')}
</svg>
`;
writeFileSync(out, svg);
process.stderr.write(`wrote ${out} (${lines.length} lines, ${W}x${H})\n`);
