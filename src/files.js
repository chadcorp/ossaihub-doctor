// Find the files worth checking and decide what kind each one is.
import { execFileSync } from 'node:child_process';
import { readdirSync, lstatSync, readFileSync, existsSync } from 'node:fs';
import { join, relative, basename, extname, sep } from 'node:path';
import { globToRegExp } from './util.js';

export const MAX_FILE_BYTES = 1_000_000;

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '.venv', 'venv', 'env', '.env', '__pycache__', '.mypy_cache', '.pytest_cache',
  '.ruff_cache', '.tox', '.nox', 'site-packages', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit',
  '.turbo', '.vercel', '.output', 'coverage', '.cache', 'target', 'vendor', '.idea', '.gradle', '.terraform',
  'bower_components', '.parcel-cache', '.astro', '.docusaurus', '.yarn', '.pnpm-store', '.ipynb_checkpoints',
  // Recorded HTTP traffic and test snapshots: generated files that only echo old model names.
  'cassettes', '__snapshots__',
]);

const PY = new Set(['.py', '.pyi', '.pyw']);
const JS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.vue', '.svelte', '.astro']);
const OTHER_CODE = new Set(['.go', '.rs', '.java', '.kt', '.kts', '.rb', '.php', '.cs', '.swift', '.scala', '.ex', '.exs', '.dart', '.lua', '.r', '.jl']);
const CONFIG = new Set(['.yaml', '.yml', '.toml', '.json', '.jsonc', '.ini', '.cfg', '.conf', '.properties', '.tf', '.hcl', '.xml']);
const SHELL = new Set(['.sh', '.bash', '.zsh', '.fish', '.ps1', '.bat', '.cmd', '.service']);
const SKIP_NAMES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'composer.lock', 'Cargo.lock', 'go.sum', 'Gemfile.lock']);

/**
 * Return the set of kinds a file belongs to, or null to skip it.
 * Kinds: python, js, othercode, config, docker, deps, shell, notebook.
 */
export function fileKinds(relPath) {
  const name = basename(relPath);
  const lower = name.toLowerCase();
  const ext = extname(lower);
  if (SKIP_NAMES.has(name)) return null;
  if (/\.min\.(js|css)$/.test(lower) || ext === '.map') return null;
  const kinds = new Set();

  if (PY.has(ext)) kinds.add('python');
  if (ext === '.ipynb') { kinds.add('python'); kinds.add('notebook'); }
  if (JS.has(ext)) kinds.add('js');
  if (OTHER_CODE.has(ext)) kinds.add('othercode');
  if (CONFIG.has(ext)) kinds.add('config');
  if (SHELL.has(ext) || lower === 'makefile' || lower === 'procfile' || lower === 'justfile') kinds.add('shell');
  if (lower === '.env' || lower.startsWith('.env.') || lower.endsWith('.env') || lower === '.envrc') kinds.add('config');

  if (lower === 'dockerfile' || lower.startsWith('dockerfile.') || lower.endsWith('.dockerfile') || lower === 'containerfile') kinds.add('docker');
  if (/^(docker-)?compose([.-][\w.-]+)?\.ya?ml$/.test(lower)) kinds.add('docker');
  if (/\.(?:ya?ml)$/.test(lower) && /(^|\/)(k8s|kubernetes|helm|charts|deploy|manifests)\//i.test(relPath)) kinds.add('docker');

  if (/^requirements.*\.(txt|in)$/.test(lower) || /^constraints.*\.txt$/.test(lower)) kinds.add('deps');
  if (['pyproject.toml', 'pipfile', 'pipfile.lock', 'poetry.lock', 'uv.lock', 'pdm.lock', 'setup.py', 'setup.cfg',
    'environment.yml', 'environment.yaml', 'package.json', 'deno.json'].includes(lower)) kinds.add('deps');

  if (kinds.size === 0) return null;
  return kinds;
}

/** Expand a rule's file selector ("code", "any" ...) into concrete kinds. */
export function expandKinds(list) {
  const out = new Set();
  for (const k of list) {
    if (k === 'code') { out.add('python'); out.add('js'); out.add('othercode'); }
    else if (k === 'any') ['python', 'js', 'othercode', 'config', 'docker', 'deps', 'shell'].forEach((x) => out.add(x));
    else out.add(k);
  }
  return out;
}

function gitFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024,
    });
    const files = out.toString('utf8').split('\0').filter(Boolean);
    return files;
  } catch {
    return null;
  }
}

function walk(root) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(rel);
      } else if (e.isFile()) out.push(rel);
    }
  }
  return out;
}

/**
 * List candidate files under root as forward-slash relative paths.
 * Uses git when root is inside a work tree (so .gitignore is respected), otherwise walks the tree.
 */
export function listFiles(root, { ignore = [] } = {}) {
  let files = gitFiles(root);
  const usedGit = Boolean(files);
  if (!files) files = walk(root);
  const ignoreRes = ignore.map(globToRegExp);
  const result = [];
  for (const f of files) {
    const rel = f.split(sep).join('/');
    const parts = rel.split('/');
    if (parts.slice(0, -1).some((p) => SKIP_DIRS.has(p))) continue;
    if (ignoreRes.some((re) => re.test(rel))) continue;
    const kinds = fileKinds(rel);
    if (!kinds) continue;
    result.push({ rel, kinds });
  }
  result.sort((a, b) => a.rel.localeCompare(b.rel));
  return { files: result, usedGit };
}

/**
 * Read a file as text; returns null for binary, missing or oversized files.
 * Symlinks are skipped, so a link that points outside the project is never read or rewritten.
 */
export function readText(abs) {
  let st;
  try { st = lstatSync(abs); } catch { return null; }
  if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
  const buf = readFileSync(abs);
  if (buf.includes(0)) return null;
  return buf.toString('utf8');
}

/**
 * Turn a notebook into plain text of its code cells, keeping a map back to cell/line.
 * Returns { text, map } where map[i] = { cell, line } for line i (0-based) of text.
 */
export function notebookToText(raw) {
  let nb;
  try { nb = JSON.parse(raw); } catch { return null; }
  const cells = Array.isArray(nb.cells) ? nb.cells : [];
  const lines = [];
  const map = [];
  cells.forEach((cell, ci) => {
    if (cell.cell_type !== 'code') return;
    const src = Array.isArray(cell.source) ? cell.source.join('') : String(cell.source || '');
    src.split('\n').forEach((l, li) => { lines.push(l); map.push({ cell: ci + 1, line: li + 1 }); });
    lines.push(''); map.push({ cell: ci + 1, line: 0 });
  });
  return { text: lines.join('\n'), map };
}

/** Extra files read only to see whether an opt-out variable is set (never reported on). */
export function auxEnvTexts(root) {
  const out = [];
  for (const name of ['.env', '.env.local', '.envrc', '.env.development', '.env.production']) {
    const abs = join(root, name);
    if (existsSync(abs)) {
      const t = readText(abs);
      if (t) out.push(t);
    }
  }
  return out;
}

export function relPath(root, abs) {
  return relative(root, abs).split(sep).join('/');
}
