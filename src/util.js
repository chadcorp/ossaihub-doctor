// Small helpers shared by the engine and the reporters. No dependencies.

export const SITE = 'https://ossaihub.com';
// The product's name. The npm package and the command stay `ossaihub-doctor`.
export const PRODUCT = 'OSSAIHub - Repo Doctor';
export const DOCTOR_URL = `${SITE}/doctor/`;

export const SEVERITIES = ['critical', 'error', 'warn', 'info'];
export const SEVERITY_RANK = { critical: 4, error: 3, warn: 2, info: 1, none: 0 };

/** Parse YYYY-MM-DD as a UTC date at midnight. */
export function parseDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) throw new Error(`Bad date "${s}" (use YYYY-MM-DD)`);
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`Bad date "${s}"`);
  return d;
}

export function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). Negative when `to` is in the past. */
export function daysBetween(from, to) {
  return Math.round((parseDay(to) - parseDay(from)) / 86400000);
}

/** How soon a dated shutdown matters: past = error, within 90 days = warn, later = info. */
export function severityForDate(date, asOf) {
  const left = daysBetween(asOf, date);
  if (left <= 0) return 'error';
  if (left <= 90) return 'warn';
  return 'info';
}

export function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function siteUrl(path) {
  if (/^https?:/.test(path)) return path;
  return SITE + path;
}

export function ruleUrl(id) {
  return `${DOCTOR_URL}${id}/`;
}

/** Turn a simple glob (**, *, ?) into a RegExp matched against a forward-slash relative path. */
export function globToRegExp(glob) {
  let g = glob.replace(/\\/g, '/');
  if (g.endsWith('/')) g += '**';
  const anchored = g.startsWith('/');
  if (anchored) g = g.slice(1);
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        re += '.*';
        i++;
        if (g[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += escapeRegExp(c);
  }
  return new RegExp(`${anchored || g.includes('/') ? '^' : '(?:^|/)'}${re}(?:$|/)`);
}

// ---- color ---------------------------------------------------------------

const CODES = {
  reset: 0, bold: 1, dim: 2, italic: 3, underline: 4,
  red: 31, green: 32, yellow: 33, blue: 34, magenta: 35, cyan: 36, gray: 90,
  bgRed: 41, bgGreen: 42, bgYellow: 43, bgBlue: 44, bgMagenta: 45, bgCyan: 46,
  brightRed: 91, brightGreen: 92, brightYellow: 93, brightCyan: 96, white: 97,
};

export function makeColors(enabled) {
  const c = {};
  for (const [name, code] of Object.entries(CODES)) {
    c[name] = enabled ? (s) => `\x1b[${code}m${s}\x1b[0m` : (s) => String(s);
  }
  c.enabled = enabled;
  return c;
}

export function shouldUseColor(stream, flag) {
  if (flag === false) return false;
  if (flag === true) return true;
  if ('NO_COLOR' in process.env) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(stream && stream.isTTY);
}

export function stripAnsi(s) {
  return String(s).replace(/\x1b\[[0-9;]*m/g, '');
}
