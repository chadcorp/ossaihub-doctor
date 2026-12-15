// Read declared dependency versions so rules can skip code that targets an older library.
// We only need a rough "lowest version this project could be on" per package.

export function normName(n) {
  return String(n).trim().toLowerCase().replace(/[_.]+/g, '-');
}

export function parseVersion(v) {
  const m = String(v).match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

export function cmpVersion(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/** Does `version` satisfy a simple constraint like ">=3.0.0", "<2", "==1.4"? */
export function satisfies(version, constraint) {
  const m = String(constraint).trim().match(/^(>=|<=|==|>|<)?\s*(.+)$/);
  if (!m) return true;
  const op = m[1] || '>=';
  const want = parseVersion(m[2]);
  if (!want || !version) return true;
  const c = cmpVersion(version, want);
  return { '>=': c >= 0, '<=': c <= 0, '==': c === 0, '>': c > 0, '<': c < 0 }[op];
}

function record(map, name, ver, exact) {
  const v = parseVersion(ver);
  if (!v) return;
  const key = normName(name);
  const prev = map.get(key);
  // Exact (lock file) versions win over ranges; among ranges keep the lowest.
  if (!prev || (exact && !prev.exact) || (exact === prev.exact && cmpVersion(v, prev.v) < 0)) {
    map.set(key, { v, exact });
  }
}

/** Collect versions from one dependency file into map. */
export function collectDeps(map, relPath, text) {
  const name = relPath.split('/').pop().toLowerCase();
  if (/^requirements.*\.(txt|in)$/.test(name) || /^constraints.*\.txt$/.test(name)) {
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*(===?|>=|~=|>)\s*([\w.]+)/);
      if (m) record(map, m[1], m[3], m[2].startsWith('=='));
    }
  } else if (name === 'uv.lock' || name === 'poetry.lock' || name === 'pdm.lock') {
    const re = /name\s*=\s*"([^"]+)"\s*\r?\nversion\s*=\s*"([^"]+)"/g;
    let m;
    while ((m = re.exec(text))) record(map, m[1], m[2], true);
  } else if (name === 'pyproject.toml' || name === 'setup.py' || name === 'setup.cfg' || name.startsWith('environment.')) {
    const re = /["'\s-]([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*(===?|>=|~=|\^|>)\s*([\d][\w.]*)/g;
    let m;
    while ((m = re.exec(text))) record(map, m[1], m[3], m[2].startsWith('=='));
    const poetry = /^\s*([A-Za-z0-9][\w.-]*)\s*=\s*\{?\s*(?:version\s*=\s*)?"[\^~>=]*\s*(\d[\w.]*)"/gm;
    while ((m = poetry.exec(text))) record(map, m[1], m[2], false);
  } else if (name === 'pipfile.lock') {
    try {
      const j = JSON.parse(text);
      for (const sec of ['default', 'develop']) {
        for (const [k, v] of Object.entries(j[sec] || {})) if (v && v.version) record(map, k, v.version, true);
      }
    } catch { /* ignore */ }
  } else if (name === 'package.json') {
    try {
      const j = JSON.parse(text);
      for (const sec of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const [k, v] of Object.entries(j[sec] || {})) {
          if (typeof v === 'string' && /\d/.test(v) && !/^(file|link|git|http|workspace):/.test(v)) record(map, k, v, false);
        }
      }
    } catch { /* ignore */ }
  }
}

/** A rule's whenDep is met unless a known version clearly fails it. Unknown = assume yes. */
export function whenDepMet(whenDep, deps) {
  if (!whenDep) return true;
  for (const [pkg, constraint] of Object.entries(whenDep)) {
    const known = deps.get(normName(pkg));
    if (known && !satisfies(known.v, constraint)) return false;
  }
  return true;
}
