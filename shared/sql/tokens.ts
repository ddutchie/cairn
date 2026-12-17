/**
 * A small SQLite tokenizer for checking model-written queries before they run
 * (`query_db`). It follows SQLite's own lexical rules closely enough to tell
 * identifiers from string literals and comments, which is what the guard needs:
 * a table name hidden in a comment or a string is not a reference, and a
 * reference written as `"notes"`, `[notes]` or `` `notes` `` still is.
 *
 * Pure: no database, no Node APIs.
 */

export type SqlTokenKind = "ident" | "string" | "number" | "blob" | "param" | "op";

export interface SqlToken {
  kind: SqlTokenKind;
  /** Source text as written. */
  text: string;
  /** Identifier or string value: unquoted and lower-cased. */
  value: string;
  /** True for an identifier written inside quotes (`"x"`, `[x]`, `` `x` ``) — never a keyword. */
  quoted?: boolean;
  start: number;
  end: number;
}

export class SqlSyntaxError extends Error {}

const IDENT_START = /[A-Za-z_\u0080-\uffff]/;
const IDENT_PART = /[A-Za-z0-9_$\u0080-\uffff]/;
const OPS = ["->>", "||", "<=", ">=", "<>", "!=", "==", "<<", ">>", "->"];

function readQuoted(src: string, i: number, close: string): number {
  // Returns the index just past the closing quote; a doubled quote is an escaped one.
  let j = i + 1;
  for (;;) {
    const k = src.indexOf(close, j);
    if (k < 0) throw new SqlSyntaxError("Unterminated quote");
    if (close !== "]" && src[k + 1] === close) {
      j = k + 2;
      continue;
    }
    return k + 1;
  }
}

/** Tokens of `src`, without whitespace or comments. */
export function tokenizeSql(src: string): SqlToken[] {
  const out: SqlToken[] = [];
  let i = 0;
  const push = (kind: SqlTokenKind, start: number, end: number, value = src.slice(start, end).toLowerCase(), quoted?: boolean) => {
    out.push({ kind, text: src.slice(start, end), value, start, end, ...(quoted ? { quoted } : {}) });
  };
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "-" && src[i + 1] === "-") {
      const k = src.indexOf("\n", i);
      i = k < 0 ? src.length : k + 1;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const k = src.indexOf("*/", i + 2);
      i = k < 0 ? src.length : k + 2;
      continue;
    }
    if ((c === "x" || c === "X") && src[i + 1] === "'") {
      const end = readQuoted(src, i + 1, "'");
      push("blob", i, end);
      i = end;
      continue;
    }
    if (c === "'") {
      const end = readQuoted(src, i, "'");
      push("string", i, end, src.slice(i + 1, end - 1).replace(/''/g, "'").toLowerCase());
      i = end;
      continue;
    }
    if (c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      const end = readQuoted(src, i, close);
      const inner = src.slice(i + 1, end - 1);
      push("ident", i, end, (close === "]" ? inner : inner.split(close + close).join(close)).toLowerCase(), true);
      i = end;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^(?:0[xX][0-9a-fA-F]+|(?:\d[\d_]*)?(?:\.\d*)?(?:[eE][+-]?\d+)?)/.exec(src.slice(i))!;
      push("number", i, i + m[0].length);
      i += m[0].length;
      continue;
    }
    if (c === "?" || c === ":" || c === "@" || c === "$") {
      const m = /^[?:@$][A-Za-z0-9_]*/.exec(src.slice(i))!;
      push("param", i, i + m[0].length);
      i += m[0].length;
      continue;
    }
    if (IDENT_START.test(c)) {
      let j = i + 1;
      while (j < src.length && IDENT_PART.test(src[j])) j++;
      push("ident", i, j);
      i = j;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i)) ?? c;
    push("op", i, i + op.length, op);
    i += op.length;
  }
  return out;
}

/** True for a bare (unquoted) keyword token. */
export function isKeyword(t: SqlToken | undefined, word: string): boolean {
  return !!t && t.kind === "ident" && !t.quoted && t.value === word;
}

/** Index of the parenthesis that closes the one at `open`, or -1. */
export function matchingParen(tokens: SqlToken[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== "op") continue;
    if (t.value === "(") depth++;
    else if (t.value === ")" && --depth === 0) return i;
  }
  return -1;
}

export interface CteDef {
  name: string;
  /** Token range of the CTE body, inside its parentheses. */
  bodyStart: number;
  bodyEnd: number;
}

/**
 * Every common table expression defined anywhere in the statement (top-level
 * and nested WITH clauses). Parses `name [(cols)] AS [[NOT] MATERIALIZED] (body)`
 * after each WITH; anything it can't follow is left for SQLite to reject.
 */
export function cteDefinitions(tokens: SqlToken[]): CteDef[] {
  const out: CteDef[] = [];
  for (let w = 0; w < tokens.length; w++) {
    if (!isKeyword(tokens[w], "with")) continue;
    let i = w + 1;
    if (isKeyword(tokens[i], "recursive")) i++;
    for (;;) {
      const name = tokens[i];
      if (!name || (name.kind !== "ident" && name.kind !== "string")) break;
      i++;
      if (tokens[i]?.kind === "op" && tokens[i].value === "(") {
        const close = matchingParen(tokens, i);
        if (close < 0) break;
        i = close + 1;
      }
      if (!isKeyword(tokens[i], "as")) break;
      i++;
      if (isKeyword(tokens[i], "not")) i++;
      if (isKeyword(tokens[i], "materialized")) i++;
      if (!(tokens[i]?.kind === "op" && tokens[i].value === "(")) break;
      const close = matchingParen(tokens, i);
      if (close < 0) break;
      out.push({ name: name.value, bodyStart: i + 1, bodyEnd: close });
      i = close + 1;
      if (tokens[i]?.kind === "op" && tokens[i].value === ",") {
        i++;
        continue;
      }
      break;
    }
  }
  return out;
}

/**
 * True when the token at `i` can be a table reference: a name that isn't a
 * column alias (`AS x`), a qualified column (`x.y`) or a function (`x(`), or a
 * string in table position (`FROM 'x'`, `JOIN 'x'`, `, 'x'`).
 */
function canBeTableRef(tokens: SqlToken[], i: number): boolean {
  const t = tokens[i];
  const prev = tokens[i - 1];
  const next = tokens[i + 1];
  if (t.kind === "string") return isKeyword(prev, "from") || isKeyword(prev, "join") || (prev?.kind === "op" && prev.value === ",");
  if (t.kind !== "ident") return false;
  if (isKeyword(prev, "as") || (prev?.kind === "op" && prev.value === ".")) return false;
  if (next?.kind === "op" && next.value === "(") return false;
  return true;
}

/** Names of CTEs whose own body refers to them — SQLite runs those recursively, with or without RECURSIVE. */
export function recursiveCtes(tokens: SqlToken[]): string[] {
  return cteDefinitions(tokens)
    .filter((c) => {
      for (let i = c.bodyStart; i < c.bodyEnd; i++) {
        if (tokens[i].value === c.name && canBeTableRef(tokens, i)) return true;
      }
      return false;
    })
    .map((c) => c.name);
}
