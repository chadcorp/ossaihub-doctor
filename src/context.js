// Decide whether a model ID found in a file is a model setting (a "use") or only a mention:
// a URL, a page slug, a key in a price table, a file name, a sentence. Only uses are reported,
// and only uses that sit directly behind a model setting can be auto-fixed.

const KEYWORD = '(?:model|engine|deployment|llm|fallback)';

// A path-like prefix in front of the ID: openai/gpt-4o, openai:gpt-4o, models/gemini-pro, us.anthropic.claude-...
const PREFIX_CHAR = /[\w./:-]/;
const PROVIDER_SEG = /openai|azure|anthropic|google|gemini|vertex|bedrock|mistral|openrouter|litellm|github|copilot|aws|amazon|gateway|portkey|vercel/i;
const PLAIN_SEG = /^(?:models|publishers|tunedmodels|foundation-model|inference-profile|ft|converse|invoke|us|eu|apac|global|jp|au|us-gov|[a-z]{2}-[a-z]+-\d)$/i;
// Prefixes behind which the ID is the provider's own model name, so swapping it is safe.
const FIRST_PARTY_PREFIX = /^(?:(?:openai|openai-chat|openai-responses|anthropic|google|google_genai|google-gla|gemini|mistral|mistralai)[/:]|models\/)$/i;

const AFTER_OK_BARE = /^(?:$|[\s,;)\]}&|#'"`\\>])/;

// key = "…", "key": "…", key => "…", key: str = "…"
const SCALAR_KEY = new RegExp(
  `(?:^|[^\\w.-])([\\w.-]*${KEYWORD}[\\w.-]*)["'\`]?\\s*(?::\\s*[\\w.\\[\\], |]+?\\s*=|=>|:=|[:=])\\s*$`, 'i');
// key = ["a", "…"   (a list of models on one line)
const LIST_KEY = new RegExp(
  `(?:^|[^\\w.-])([\\w.-]*${KEYWORD}[\\w.-]*)["'\`]?\\s*(?:=>|:=|[:=])\\s*(?:new\\s+\\w+\\s*\\(\\s*)?[\\[({]\\s*(?:["'\`][^"'\`\\n]*["'\`]\\s*,\\s*)*$`, 'i');
// --model gpt-4o, --model=gpt-4o, "--model", "gpt-4o", -m gpt-4o
const FLAG_KEY = new RegExp(`(?:^|[\\s"'\`\\[(,])(--?[\\w-]*${KEYWORD}[\\w-]*|-m)["'\`]?(?:\\s*[=,]\\s*|\\s+)$`, 'i');
// os.getenv("OPENAI_MODEL", "gpt-4o"), config.get("model", "gpt-4o")
const GETTER_KEY = new RegExp(`["'\`]([\\w.-]*${KEYWORD}[\\w.-]*)["'\`]\\s*,\\s*$`, 'i');
// process.env.OPENAI_MODEL || "gpt-4o", settings.model or "gpt-4o"
const DEFAULT_KEY = new RegExp(`([\\w.\\]\\[)("']*${KEYWORD}[\\w.\\]\\[)("']*)\\s*(?:\\|\\||\\?\\?|\\bor\\b)\\s*$`, 'i');
// ENV OPENAI_MODEL gpt-4o   (Dockerfile)
const DOCKER_ENV_KEY = new RegExp(`\\bENV\\s+(\\w*${KEYWORD}\\w*)\\s+$`, 'i');
// The key that starts a config line:  model: …   "model": …   export MODEL=…   - model: …
const LINE_KEY = new RegExp(`^\\s*(?:-\\s+)?(?:export\\s+|ENV\\s+|ARG\\s+)?["']?([\\w.-]*${KEYWORD}[\\w.-]*)["']?\\s*[:=]`, 'i');
const PARENT_KEY = new RegExp(`(?:^|[^\\w])["']?[\\w.-]*${KEYWORD}[\\w.-]*["']?\\s*(?:[:=]\\s*)?[\\[{(]?\\s*$|^\\s*\\[\\[?[^\\]]*${KEYWORD}[^\\]]*\\]\\]?\\s*$|\\b${KEYWORD}[\\w-]*\\s*\\{\\s*$`, 'i');

// In code, a quoted ID behind one of these keys is a page, a path or a label, not a model setting.
const NOT_A_MODEL_KEY = /(?:slug|path|href|url|uri|route|permalink|link|redirect|term|tag|keyword|topic|anchor|file|dir|folder|page|canonical|category|title|label|alt|heading|caption)\w*["'`]?\s*(?:=>|[:=])\s*$/i;
const NOT_A_MODEL_PARENT = /(?:^|[^a-z])(?:slugs?|paths?|urls?|routes?|redirects?|alias(?:es)?|terms?|tags?|keywords?|topics?|pages?|glossary|sitemap|links?)(?:$|[^a-z])/i;
const MODELISH = new RegExp(KEYWORD, 'i');
const ONLY_STRINGS = /^\s*[[(]?\s*(?:["'`][^"'`]*["'`]\s*,?\s*)+[\])]?\s*,?\s*$/;

const RESELLERS = [
  [/azure/i, 'Azure OpenAI'],
  [/bedrock|aws|amazon|^arn:/i, 'Amazon Bedrock'],
  [/vertex/i, 'Google Cloud Vertex AI'],
  [/github|copilot/i, 'GitHub Models'],
];

// Files that only talk to a cloud platform's copy of a model, where the platform keeps its own
// schedule: [what marks the platform, what marks the vendor's own API, platform name].
const FILE_HINTS = {
  OpenAI: [[/AzureOpenAI|AzureChatOpenAI|azure_endpoint|AZURE_OPENAI|openai\.azure\.com|@azure\/openai/,
    /(?<![A-Za-z])(?:Async)?OpenAI\s*\(|(?<!Azure)ChatOpenAI\s*\(|api\.openai\.com|OPENAI_API_KEY/, 'Azure OpenAI']],
  Anthropic: [
    [/AnthropicBedrock|bedrock-runtime|ChatBedrock|BedrockConverse|@anthropic-ai\/bedrock-sdk/,
      /(?<![A-Za-z])(?:Async)?Anthropic\s*\(|ChatAnthropic\s*\(|api\.anthropic\.com|ANTHROPIC_API_KEY/, 'Amazon Bedrock'],
    [/AnthropicVertex|ChatAnthropicVertex|@anthropic-ai\/vertex-sdk/,
      /(?<![A-Za-z])(?:Async)?Anthropic\s*\(|ChatAnthropic\s*\(|api\.anthropic\.com|ANTHROPIC_API_KEY/, 'Google Cloud Vertex AI'],
  ],
  Google: [[/\bvertexai\b|aiplatform|ChatVertexAI/,
    /GEMINI_API_KEY|GOOGLE_API_KEY|generativelanguage|ChatGoogleGenerativeAI|google\.generativeai/, 'Google Cloud Vertex AI']],
};

/** If this file only uses a cloud platform's copy of the provider's models, name the platform. */
export function fileReseller(provider, text) {
  for (const [platform, direct, name] of FILE_HINTS[provider] || []) {
    if (platform.test(text) && !direct.test(text)) return name;
  }
  return null;
}

/** For Python: mark the lines that sit inside a triple-quoted string (docstrings, prompts, templates). */
export function tripleQuotedLines(lines) {
  const out = new Uint8Array(lines.length);
  let open = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (open || /^\s*[rRbBuUfF]{0,2}(?:"""|''')/.test(l)) out[i] = 1;
    let pos = 0;
    for (;;) {
      if (open) {
        const j = l.indexOf(open, pos);
        if (j < 0) break;
        open = null; pos = j + 3;
      } else {
        const m = /"""|'''/.exec(l.slice(pos));
        if (!m) break;
        open = m[0]; pos += m.index + 3;
      }
    }
  }
  return out;
}

function indentOf(line) {
  const m = line.match(/^[ \t]*/);
  return m[0].replace(/\t/g, '    ').length;
}

/** The line that opens the block this line sits in (YAML/JSON/TOML/code), or ''. */
function parentLine(lines, li) {
  const cur = lines[li];
  const ind = indentOf(cur);
  const isItem = /^\s*-\s/.test(cur);
  for (let i = li - 1, seen = 0; i >= 0 && seen < 400; i--, seen++) {
    const l = lines[i];
    if (!l.trim()) continue;
    const k = indentOf(l);
    if (ind === 0 && k === 0) {
      // TOML/INI section header, or a YAML list that sits at the same indent as its key.
      if (/^\[\[?[^\]]+\]\]?\s*(?:#.*)?$/.test(l)) return l;
      if (isItem && !/^-\s/.test(l)) return /:\s*(?:#.*)?$/.test(l) ? l : '';
      continue;
    }
    if (k < ind) return l;
    if (isItem && k === ind && !/^\s*-\s/.test(l)) return /:\s*(?:#.*)?$/.test(l) ? l : '';
  }
  return '';
}

function checkPrefix(prefix) {
  if (!prefix) return { ok: true, reseller: null };
  if (prefix.length > 160) return { ok: false };
  if (/^arn:aws[\w-]*:bedrock:/i.test(prefix)) return { ok: true, reseller: 'Amazon Bedrock' };
  if (prefix.includes('//')) {
    return /googleapis\.com\/.*\bmodels\/$/i.test(prefix) ? { ok: true, reseller: null } : { ok: false };
  }
  let reseller = null;
  if (/(?:^|\/)(?:publishers\/[\w-]+\/models|projects\/[^\s]*\/models)\/$/i.test(prefix)) reseller = 'Google Cloud Vertex AI';
  else {
    const segs = prefix.split(/[/:.]/);
    if (segs.pop() !== '') return { ok: false };
    if (segs.length === 0 || segs.length > 4) return { ok: false };
    for (const s of segs) if (!s || !(PROVIDER_SEG.test(s) || PLAIN_SEG.test(s))) return { ok: false };
    // "anthropic.claude-…" (dot form) is how Amazon Bedrock names models.
    if (prefix.endsWith('.')) reseller = 'Amazon Bedrock';
  }
  for (const [re, name] of RESELLERS) if (!reseller && re.test(prefix)) reseller = name;
  return { ok: true, reseller };
}

/**
 * Classify one model-ID match. mode is "code", "text" (inside a Python docstring or other
 * triple-quoted string) or "data" (config, data, Docker and shell files).
 * Returns null for a mention, or { keyed, fixable, reseller } for a use:
 *   keyed    – the ID is the value of a model setting on this line
 *   fixable  – swapping the ID in place is a like-for-like edit
 *   reseller – name of a cloud platform that serves this model on its own schedule, or null
 */
export function classifyModelUse({ lines, li, col, matchText, id, mode, backtick = false, line: lineText = null }) {
  const isQuote = (ch) => ch === '"' || ch === "'" || (backtick && ch === '`');
  // lineText is the text around the match when the real line is very long; col is relative to it.
  const line = lineText ?? lines[li];
  const end = col + matchText.length;

  // ${OPENAI_MODEL:-gpt-4o}: a shell or Compose default value.
  const shellDefault = /\$\{(\w+):-$/.exec(line.slice(0, col));
  if (shellDefault) {
    if (line[end] !== '}') return null;
    if (!MODELISH.test(shellDefault[1]) && !LINE_KEY.test(line)) return null;
    const azure = /deployment|azure/i.test(shellDefault[1]);
    return { keyed: true, fixable: !azure && matchText === id, reseller: azure ? 'Azure OpenAI' : null };
  }

  // Prefix in front of the ID.
  let p = col;
  while (p > 0 && PREFIX_CHAR.test(line[p - 1])) p--;
  const prefix = line.slice(p, col);
  const pre = checkPrefix(prefix);
  if (!pre.ok) return null;

  // Suffix behind it: ":free", "@20241022", ":org::id" of a fine-tune.
  const sfx = line.slice(end).match(/^(?:[:@][\w.:@-]*)?/)[0];
  const afterAt = end + sfx.length;
  const after = line.slice(afterAt);
  if (/^[\w/-]|^\.\w/.test(after)) return null;

  // Quotes around the whole thing (possibly escaped, as in a JSON body inside a string).
  let open = '';
  let escaped = false;
  let b = p;
  if (b > 0 && isQuote(line[b - 1])) {
    open = line[b - 1];
    b--;
    if (b > 0 && line[b - 1] === '\\') { escaped = true; b--; }
  }
  let closed = false;
  if (open) {
    closed = escaped ? after.startsWith(`\\${open}`) : after[0] === open;
    if (!closed && !(prefix && after[0] === '?')) return null; // part of a longer string
  } else if (!AFTER_OK_BARE.test(after)) return null;
  const before = line.slice(0, b);

  let reseller = pre.reseller;
  if (!reseller && sfx.startsWith('@')) reseller = 'Google Cloud Vertex AI';
  if (!reseller && matchText !== id) reseller = 'Amazon Bedrock';

  const scalar = SCALAR_KEY.exec(before) || FLAG_KEY.exec(before) || GETTER_KEY.exec(before)
    || DEFAULT_KEY.exec(before) || DOCKER_ENV_KEY.exec(before);
  const listed = scalar ? null : LIST_KEY.exec(before);
  const key = (scalar || listed || [])[1] || '';
  if (!reseller && /deployment|azure/i.test(key)) reseller = 'Azure OpenAI';
  if (!reseller && /bedrock/i.test(key)) reseller = 'Amazon Bedrock';
  if (!reseller && /vertex/i.test(key)) reseller = 'Google Cloud Vertex AI';

  // LiteLLM proxy config: "model_name" is the public name clients ask for, not the model that runs.
  if (/^model_name$/i.test(key) && /^\s*litellm_params\s*:/.test(lines[li + 1] || '')) return null;

  // 'gpt-4o' | 'gpt-4o-mini' is a type, not a setting: leave it to its author.
  const union = /^\s*\|(?!\|)/.test(after.slice(closed ? (escaped ? 2 : 1) : 0));
  const fixable = Boolean(scalar) && !reseller && !sfx && !union && matchText === id && !/alias/i.test(key)
    && (!prefix || FIRST_PARTY_PREFIX.test(prefix));
  const use = (keyed) => ({ keyed, fixable: keyed && fixable, reseller });

  if (mode === 'text') return scalar ? use(true) : null; // prose: only "model=…" examples count
  if (mode === 'code') {
    if (scalar) return use(true);
    if (listed) return use(false);
    if (!open) return null; // bare text in code: a comment or a sentence
    if (NOT_A_MODEL_KEY.test(before)) return null;
    if (ONLY_STRINGS.test(line)) {
      const parent = parentLine(lines, li);
      if (NOT_A_MODEL_PARENT.test(parent) && !MODELISH.test(parent)) return null;
    }
    return use(false);
  }

  // Config, data, Docker and shell files: the ID must sit behind a model setting.
  if (escaped) return null; // code quoted inside a JSON string is content, not config
  if (scalar) return use(true);
  if (listed) return use(false);
  if (prefix && (open || /(?:^|[\s:=\[,-])$/.test(before))) return use(false); // "openai/gpt-4o" names itself
  if (LINE_KEY.test(line) && (open || /[\s:=\[,({-]$/.test(before))) return use(false);
  const simple = /^\s*(?:-\s+)?(?:["']?[\w.-]+["']?\s*[:=]\s*)?$/.test(before) && /^["'`]?\s*,?\s*(?:#.*)?$/.test(after);
  if (simple && PARENT_KEY.test(parentLine(lines, li))) return use(false);
  return null;
}

/** Paths where an in-place swap could break a test that still expects the old value. */
export const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|cassettes|__snapshots__|snapshots|mocks?|__mocks__|testdata)\/|(?:^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.[a-z]+$|\.(?:test|spec)\.[a-z]+$|\.snap$/i;
