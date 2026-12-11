/**
 * Find and hide secrets in free text: API keys, access tokens, passwords,
 * private keys, credentials inside URLs, one-time codes and card numbers.
 *
 * Three kinds of evidence, from most to least certain:
 * - shape: a known prefix ("sk-…", "ghp_…", "AKIA…"), a PEM private-key block,
 *   a JWT, "scheme://user:password@host", a secret query parameter, or a card
 *   number that passes the Luhn check;
 * - label: a value named in prose ("the password is hunter2", "API key: …",
 *   "your verification code is 482913");
 * - entropy: a long random-looking string with no known prefix.
 *
 * Shape is on everywhere. Labels and entropy are on by default and can be
 * turned off where a false positive would hide something the user needs to
 * see (tool output in the transcript, for example). Pure; no platform APIs.
 */

export type SecretKind =
  | "api-key"
  | "token"
  | "password"
  | "private-key"
  | "url-credentials"
  | "one-time-code"
  | "card-number";

export interface SecretMatch {
  start: number;
  end: number;
  kind: SecretKind;
  /**
   * How the secret was named, when it was found by its label: "verb" for
   * "the password is …", "mark" for "password: …" / "password = …".
   */
  label?: "verb" | "mark";
}

export interface FindSecretsOptions {
  /** Values named in prose ("the password is hunter2"). Default true. */
  labels?: boolean;
  /** Long random-looking strings with no known prefix. Default true. */
  entropy?: boolean;
  /** Card numbers (13 to 19 digits that pass the Luhn check). Default true. */
  cards?: boolean;
}

/** Characters a token may continue with; a match must not be part of a longer token. */
const TOKEN_CHAR = "[A-Za-z0-9_-]";
const BEFORE = `(?<!${TOKEN_CHAR})`;
const AFTER = `(?!${TOKEN_CHAR})`;

interface ShapeRule {
  pattern: RegExp;
  kind: SecretKind;
  /** Extra check on the matched text. */
  accept?: (match: string) => boolean;
}

const hasDigit = (s: string) => /\d/.test(s);

function token(body: string, kind: SecretKind, accept?: (match: string) => boolean): ShapeRule {
  return { pattern: new RegExp(`${BEFORE}${body}${AFTER}`, "g"), kind, accept };
}

/** Secrets recognised by their shape alone. */
const SHAPE_RULES: ShapeRule[] = [
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----|$)/g,
    kind: "private-key",
  },
  // OpenAI, Anthropic, OpenRouter, DeepSeek and most OpenAI-compatible providers.
  token("sk-[A-Za-z0-9_-]{20,}", "api-key", hasDigit),
  token("gh[pousr]_[A-Za-z0-9]{30,}", "token"),
  token("github_pat_[A-Za-z0-9_]{30,}", "token"),
  token("glpat-[A-Za-z0-9_-]{20,}", "token"),
  token("xox[abposre]-[A-Za-z0-9-]{10,}", "token"),
  token("xapp-\\d-[A-Za-z0-9-]{10,}", "token"),
  token("(?:AKIA|ASIA)[A-Z0-9]{16}", "api-key"),
  token("AIza[0-9A-Za-z_-]{35}", "api-key"),
  token("(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}", "api-key"),
  token("whsec_[A-Za-z0-9]{20,}", "api-key"),
  token("hf_[A-Za-z0-9]{30,}", "token"),
  token("npm_[A-Za-z0-9]{30,}", "token"),
  token("gsk_[A-Za-z0-9]{30,}", "api-key"),
  token("xai-[A-Za-z0-9]{30,}", "api-key"),
  token("pplx-[A-Za-z0-9]{30,}", "api-key"),
  token("r8_[A-Za-z0-9]{30,}", "api-key"),
  token("lin_api_[A-Za-z0-9]{30,}", "api-key"),
  token("ntn_[A-Za-z0-9]{30,}", "api-key"),
  token("shpat_[A-Fa-f0-9]{32}", "api-key"),
  token("dop_v1_[a-f0-9]{64}", "api-key"),
  token("sb_secret_[A-Za-z0-9_-]{16,}", "api-key"),
  token("SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}", "api-key"),
  token("\\d{8,10}:AA[A-Za-z0-9_-]{30,}", "token"), // Telegram bot token
  token("eyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}", "token"), // JWT
  { pattern: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]+/g, kind: "token" },
  { pattern: /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/g, kind: "token" },
];

/** "scheme://user:password@host…" — the whole address, so a reader can keep the host. */
const URL_CREDENTIALS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"`<>]+:[^\s/@'"`<>]+@[^\s'"`<>]*/gi;

/** A secret in a query string ("?access_token=…"); the value only. */
const QUERY_SECRET =
  /[?&](?:access_token|refresh_token|id_token|token|api[_-]?key|apikey|key|secret|client_secret|password|pwd|sig|signature|auth|code)=([^&\s#'"`<>]{6,})/gi;

/** Thirteen to nineteen digits, optionally in groups, that a card network could have issued. */
const CARD = /(?<![\d-])(?:[3-6]|2[2-7])\d(?:[ -]?\d){11,17}(?![\d-])/g;

/** Words that name a secret, as they can appear before its value. */
const LABEL_WORDS =
  "(?:api[ _-]?keys?|secret[ _-]?keys?|access[ _-]?keys?|private[ _-]?keys?|client[ _-]?secrets?|secrets?|" +
  "(?:access|auth|bearer|refresh|api|session)[ _-]?tokens?|tokens?|passwords?|passcodes?|pass ?phrases?|pins?(?: code| number)?|" +
  "(?:verification|one[ -]?time|security|login|log[ -]?in|sign[ -]?in|auth(?:entication)?|2fa|mfa|otp|sms|recovery|backup) codes?|otp)";

const LABEL = new RegExp(`\\b(${LABEL_WORDS})\\b`, "gi");

/**
 * What may sit between a label and its value: an optional "for the office Wi-Fi"
 * then "is" / "was" / ":" / "=". A word other than a preposition ("password
 * manager is …") means the label names something else.
 */
const CONNECTOR =
  /^(?:\s+(?:for|to|on|of|at|from)\b[^.!?\n:=]{0,40}?)?(?:\s+(is|was|are|were|reads)\b\s*:?|\s*([:=]))\s*/i;

/** Whether the label ends a clause that is about to give its value, for sentence splitting. */
const LABEL_AT_END = new RegExp(`\\b${LABEL_WORDS}\\b(?:\\s+\\S+){0,4}\\s*$`, "i");

/**
 * True when `text` ends with a secret's label and a few words after it
 * ("The Wi-Fi password for the office"), so whatever follows a ":" is likely
 * the value and should stay in the same piece.
 */
export function endsWithSecretLabel(text: string): boolean {
  return LABEL_AT_END.test(text);
}

const LABEL_BEFORE_VALUE = new RegExp(`\\b${LABEL_WORDS}\\s*(?:\\s(?:is|was)\\s*:?|[:=])\\s*$`, "i");

/** Index where a secret's label starts, when `text` ends right before its value; else -1. */
export function secretLabelStart(text: string): number {
  const m = LABEL_BEFORE_VALUE.exec(text);
  return m ? m.index : -1;
}

function kindForLabel(label: string): SecretKind {
  const l = label.toLowerCase();
  if (/code|otp/.test(l)) return "one-time-code";
  if (/pass|pin/.test(l)) return "password";
  if (/private/.test(l)) return "private-key";
  if (/token/.test(l)) return "token";
  return "api-key";
}

const OPEN_QUOTES: Record<string, string> = { '"': '"', "'": "'", "`": "`", "“": "”", "‘": "’" };

/**
 * A labelled value that is clearly not a word of the sentence ("hunter2",
 * "Tr0ub4dor&3", "xK9mQ"). Counts ("Tokens: 4,821", "12.5k"), addresses and
 * environment variable names ("API key: OPENAI_API_KEY") are not secrets.
 */
function looksLikeSecretValue(value: string, kind: SecretKind): boolean {
  if (/^\d+$/.test(value)) return kind === "password" && value.length >= 4;
  if (value.length < 4) return false;
  if (/^[\d,.%/+-]+[kKmMbB%]?$/.test(value)) return false;
  if (/^https?:\/\//i.test(value)) return false;
  if (/^\$?[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value) || /^\$[A-Z_]+$/.test(value)) return false;
  if (/\d/.test(value) && /[A-Za-z]/.test(value)) return true;
  if (/[^A-Za-z'’-]/.test(value)) return true; // a symbol inside the word
  return /[a-z][A-Z]|[A-Z]{2}[a-z]|[A-Z][a-z]+[A-Z]/.test(value); // mixed case inside the word
}

function looksLikeCode(value: string): boolean {
  if (/^\d{3,10}$/.test(value)) return true;
  return /^[A-Z0-9]{4,10}(?:-[A-Z0-9]{3,10})*$/.test(value) && /\d/.test(value);
}

/** The labelled value starting at `start`, or null. */
function labelledValue(text: string, start: number, kind: SecretKind): { start: number; end: number } | null {
  const open = text[start];
  const close = open ? OPEN_QUOTES[open] : undefined;
  if (close) {
    const end = text.indexOf(close, start + 1);
    if (end === -1 || end - start > 200 || end === start + 1) return null;
    const inner = text.slice(start + 1, end);
    if (/\n/.test(inner)) return null;
    return { start, end: end + 1 };
  }
  if (kind === "one-time-code") {
    const spaced = /^\d{3}[ -]\d{3}(?![\d])/.exec(text.slice(start));
    if (spaced) return { start, end: start + spaced[0].length };
  }
  const raw = /^[^\s"'`“”‘’<>]+/.exec(text.slice(start))?.[0];
  if (!raw) return null;
  const value = raw.replace(/[.,;:!?)\]}]+$/, "");
  if (!value) return null;
  const ok = kind === "one-time-code" ? looksLikeCode(value) : looksLikeSecretValue(value, kind);
  return ok ? { start, end: start + value.length } : null;
}

function findLabelled(text: string, out: SecretMatch[]): void {
  LABEL.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LABEL.exec(text)) !== null) {
    // "?access_token=…" is a query parameter; QUERY_SECRET takes the value up to the next "&".
    if (m.index > 0 && /[?&]/.test(text[m.index - 1])) continue;
    const after = m.index + m[0].length;
    const conn = CONNECTOR.exec(text.slice(after, after + 80));
    if (!conn) continue;
    const kind = kindForLabel(m[1]);
    const value = labelledValue(text, after + conn[0].length, kind);
    if (!value) continue;
    out.push({ ...value, kind, label: conn[1] ? "verb" : "mark" });
  }
}

/** Long random-looking strings: mixed case and digits, short runs of each, no words inside. */
function looksRandom(value: string): boolean {
  const core = value.replace(/=+$/, "");
  if (core.length < 32 || core.startsWith("/")) return false;
  const upper = core.replace(/[^A-Z]/g, "").length;
  const lower = core.replace(/[^a-z]/g, "").length;
  const digits = core.replace(/[^0-9]/g, "").length;
  if (upper < 2 || lower < 2 || digits < 2) return false;
  const cls = (c: string) => (/[a-z]/.test(c) ? 0 : /[A-Z]/.test(c) ? 1 : /\d/.test(c) ? 2 : 3);
  let runs = 1;
  let runLen = 1;
  let longRunChars = 0;
  for (let i = 1; i <= core.length; i++) {
    if (i < core.length && cls(core[i]) === cls(core[i - 1])) {
      runLen++;
      continue;
    }
    if (runLen >= 4 && cls(core[i - 1]) !== 2) longRunChars += runLen;
    if (i < core.length) runs++;
    runLen = 1;
  }
  return runs / core.length >= 0.3 && longRunChars / core.length < 0.35;
}

const RANDOM_CANDIDATE = /(?<![A-Za-z0-9_+/=-])[A-Za-z0-9_+/-]{32,}={0,2}(?![A-Za-z0-9_+/=-])/g;

/** Whether `index` falls inside a "scheme://…" address (same run of non-space characters). */
function insideLink(text: string, index: number): boolean {
  const wordStart = Math.max(text.lastIndexOf(" ", index), text.lastIndexOf("\n", index), text.lastIndexOf("\t", index)) + 1;
  return text.slice(wordStart, index).includes("://");
}

function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function collect(text: string, pattern: RegExp, kind: SecretKind, out: SecretMatch[], accept?: (s: string) => boolean): void {
  pattern.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text)) !== null) {
    if (m[0].length === 0) {
      pattern.lastIndex++;
      continue;
    }
    if (accept && !accept(m[0])) continue;
    out.push({ start: m.index, end: m.index + m[0].length, kind });
  }
}

/**
 * Every secret in `text`, in order, without overlaps. Where two findings
 * overlap, the one that starts first wins; at the same start a labelled one
 * wins (it knows how the sentence names it), then the longer one.
 */
export function findSecrets(text: string, opts: FindSecretsOptions = {}): SecretMatch[] {
  if (!text) return [];
  const found: SecretMatch[] = [];
  for (const rule of SHAPE_RULES) collect(text, rule.pattern, rule.kind, found, rule.accept);
  URL_CREDENTIALS.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_CREDENTIALS.exec(text)) !== null) {
    const url = m[0].replace(/[.,;:!?)\]}]+$/, "");
    found.push({ start: m.index, end: m.index + url.length, kind: "url-credentials" });
  }
  QUERY_SECRET.lastIndex = 0;
  while ((m = QUERY_SECRET.exec(text)) !== null) {
    const start = m.index + m[0].length - m[1].length;
    found.push({ start, end: start + m[1].length, kind: "token" });
  }
  if (opts.cards !== false) collect(text, CARD, "card-number", found, (s) => {
    const digits = s.replace(/\D/g, "");
    return digits.length >= 13 && digits.length <= 19 && luhn(digits);
  });
  if (opts.labels !== false) findLabelled(text, found);
  if (opts.entropy !== false) {
    const guesses: SecretMatch[] = [];
    collect(text, RANDOM_CANDIDATE, "token", guesses, looksRandom);
    // A long id in a link's path ("docs.google.com/document/d/1AbC…") is part of the address, not a key.
    for (const g of guesses) if (!insideLink(text, g.start)) found.push(g);
  }

  found.sort((a, b) => a.start - b.start || Number(!!b.label) - Number(!!a.label) || b.end - a.end);
  const out: SecretMatch[] = [];
  let cursor = 0;
  for (const f of found) {
    if (f.start < cursor) {
      // A labelled value inside a longer shape match ("password: sk-…") extends nothing.
      continue;
    }
    out.push(f);
    cursor = f.end;
  }
  return out;
}

export type SecretReplacer = (match: SecretMatch, original: string) => string;

/** The default stand-in: "[redacted]", keeping the host of an address with credentials. */
export const redactedPlaceholder: SecretReplacer = (match, original) => {
  if (match.kind === "url-credentials") {
    return original.replace(/^([a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/i, "$1[redacted]@");
  }
  const open = original[0];
  const close = open ? OPEN_QUOTES[open] : undefined;
  if (close && original.endsWith(close) && original.length > 1) return `${open}[redacted]${close}`;
  return "[redacted]";
};

/** Replace every secret in `text`. */
export function redactSecrets(
  text: string,
  opts: FindSecretsOptions & { replace?: SecretReplacer } = {},
): string {
  const matches = findSecrets(text, opts);
  if (!matches.length) return text;
  const replace = opts.replace ?? redactedPlaceholder;
  let out = "";
  let cursor = 0;
  for (const m of matches) {
    out += text.slice(cursor, m.start) + replace(m, text.slice(m.start, m.end));
    cursor = m.end;
  }
  return out + text.slice(cursor);
}

/** What the voice says in place of each kind of secret. */
export const SPOKEN_SECRET: Record<SecretKind, string> = {
  "api-key": "a secret key",
  token: "a secret token",
  password: "a password",
  "private-key": "a private key",
  "url-credentials": "a connection string",
  "one-time-code": "a one-time code",
  "card-number": "a card number",
};

/** Where a labelled value went, when the sentence already says what it is ("the password is in the thread"). */
export const SPOKEN_SECRET_IN_THREAD = "in the thread";

/**
 * Text that is safe to read aloud: every secret becomes a short phrase. A value
 * the sentence already names with "is" ("your password is hunter2") becomes
 * "in the thread", so it reads "your password is in the thread".
 */
export function spokenWithoutSecrets(text: string): string {
  return redactSecrets(text, {
    replace: (m) => (m.label === "verb" ? SPOKEN_SECRET_IN_THREAD : SPOKEN_SECRET[m.kind]),
  });
}
