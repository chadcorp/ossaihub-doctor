// Programmatic API.
export { loadRules, loadRawRules, modelIdRegex } from './rules.js';
export { scanProject, scanText } from './engine.js';
export { score, counts, badgeMarkdown } from './score.js';
export { planFixes, applyFixes } from './fix.js';
export { renderJson, renderSarif, renderMarkdown } from './report/machine.js';
