/**
 * Symbols, shape and imports read from real syntax trees (docs/plans/codebase-map.md).
 *
 * The Lezer grammars (the ones the notes editor highlights with) parse JS/TS,
 * Python, Go, Rust, Java and C/C++. They are pure JS and error-tolerant, so they
 * run in the Electron main process and inside the standalone `cairn-mcp` binary
 * with nothing native to ship. Other languages (Ruby, C#, shell) and files the
 * parser can't make sense of fall back to the line scanners in
 * `codebase-index.ts` and `imports.ts`.
 *
 * The shape is one entry per declaration a reader of the file can see: top-level
 * declarations and the members of classes, traits and impls. Each entry is the
 * declaration without its body or value, rebuilt from the tree, so comments drop
 * out, whitespace collapses and string literals stay exactly as written.
 * Interfaces, enums, structs and type aliases keep their members.
 */

import type { SyntaxNode, Tree } from "@lezer/common";
import type { LRParser } from "@lezer/lr";
import { parser as jsParser } from "@lezer/javascript";
import { parser as pyParser } from "@lezer/python";
import { parser as goParser } from "@lezer/go";
import { parser as rustParser } from "@lezer/rust";
import { parser as javaParser } from "@lezer/java";
import { parser as cppParser } from "@lezer/cpp";
import { CPP_ANGLED, CPP_EXTS } from "./cpp";
import type { ExtractedSymbol } from "../codebase-index";

type Kind = ExtractedSymbol["kind"];
type Lang = "js" | "py" | "go" | "rs" | "java" | "cpp";

export interface SourceAnalysis {
  symbols: ExtractedSymbol[];
  /** One line per visible declaration, unsorted. */
  shape: string[];
  /** Raw import specifiers in source order, as `extractImports` returns them. */
  imports: string[];
}

/** Bigger files go to the line scanners: a parse this size would stall the indexer. */
const MAX_PARSE_BYTES = 1_500_000;
/**
 * A tree with more error nodes than this, and more than one per ERROR_LINES
 * lines, is a guess (the wrong dialect, a language extension the grammar lacks);
 * use the scanners instead. Requiring both keeps an ordinary file with a few
 * unparsed constructs on the tree, so small edits don't flip its shape between
 * the two readers.
 */
const MAX_ERROR_NODES = 25;
const ERROR_LINES = 10;
const MAX_SPECIFIERS = 500;

const parsers = new Map<string, LRParser>();
function parserFor(ext: string): { lang: Lang; parser: LRParser } | null {
  const e = ext.toLowerCase();
  const pick = (key: string, lang: Lang, make: () => LRParser) => {
    let p = parsers.get(key);
    if (!p) { p = make(); parsers.set(key, p); }
    return { lang, parser: p };
  };
  switch (e) {
    case ".ts": case ".mts": case ".cts": return pick("ts", "js", () => jsParser.configure({ dialect: "ts" }));
    case ".tsx": return pick("tsx", "js", () => jsParser.configure({ dialect: "ts jsx" }));
    case ".js": case ".jsx": case ".mjs": case ".cjs": return pick("jsx", "js", () => jsParser.configure({ dialect: "jsx" }));
    case ".py": return pick("py", "py", () => pyParser);
    case ".go": return pick("go", "go", () => goParser);
    case ".rs": return pick("rs", "rs", () => rustParser);
    case ".java": return pick("java", "java", () => javaParser);
    default: return CPP_EXTS.has(ext.toLowerCase()) ? pick("cpp", "cpp", () => cppParser) : null;
  }
}

const LITERALS = new Set([
  "String", "TemplateString", "RawString", "FormatString", "StringLiteral", "CharacterLiteral",
  "TextBlock", "CharLiteral", "Character", "Char", "Rune", "RegExp", "SystemLibString",
]);
const isComment = (name: string) => name.endsWith("Comment");

// The indexer asks for symbols, then the map data, then the imports of the same
// file. Keep the last analysis so the file is parsed once.
let memo: { content: string; ext: string; result: SourceAnalysis | null } | null = null;

/** Symbols, shape and imports for a file, or null when no grammar covers it or the parse is unusable. */
export function analyzeSource(content: string, ext: string): SourceAnalysis | null {
  if (memo && memo.content === content && memo.ext === ext) return memo.result;
  let result: SourceAnalysis | null = null;
  const p = content.length <= MAX_PARSE_BYTES ? parserFor(ext) : null;
  if (p) {
    try {
      result = new Walker(content, p.lang, p.parser.parse(content)).run();
    } catch (err) {
      console.warn(`[codebase-indexer] syntax tree failed for a ${ext} file, using the line scanner:`, err);
      result = null;
    }
  }
  memo = { content, ext, result };
  return result;
}

// ── Text from the tree ──────────────────────────────────────────────────────

/** Whitespace that can't change meaning: runs collapse and none sits next to punctuation. */
function squash(t: string): string {
  return t.replace(/\s+/g, " ").replace(/ ?([^\w\s$]) ?/g, "$1").trim();
}

function children(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
}

function child(node: SyntaxNode, ...names: string[]): SyntaxNode | null {
  for (let c = node.firstChild; c; c = c.nextSibling) if (names.includes(c.name)) return c;
  return null;
}

/** Comment text without its markers, one line per comment line. */
function commentText(raw: string): string {
  return raw
    .replace(/^\/\*\*?/, "")
    .replace(/\*\/$/, "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:\/\/+!?|#+|\*(?!\/))\s?/, "").trim())
    .join("\n")
    .trim();
}

interface Scope {
  /** Declarations here are part of the file's shape. */
  shape: boolean;
  /** Directly inside a class, trait, impl or interface body. */
  inClass: boolean;
  /** Somewhere inside a function body. */
  inFunction: boolean;
}

const TOP: Scope = { shape: true, inClass: false, inFunction: false };
const HIDDEN = (s: Scope): Scope => ({ ...s, shape: false });
const BODY: Scope = { shape: false, inClass: false, inFunction: true };

interface Emit {
  kind: Kind | "field" | "impl" | "export" | "decl";
  name: string;
  /** Where the name sits: the symbol's line and signature. */
  nameNode: SyntaxNode | null;
  /** The declaration, including export/decorator wrappers. Comments before it are the docstring. */
  outer: SyntaxNode;
  /** The head text: `from`..`to` without these ranges. */
  from: number;
  to: number;
  cut?: Array<SyntaxNode | null | undefined>;
  /** Node types removed wherever they appear inside the head (method bodies inside a struct). */
  deepCut?: ReadonlySet<string>;
  /** Index it as a symbol (else it only counts toward the shape). */
  symbol: boolean;
  scope: Scope;
  docstring?: string | null;
  /** Head text already built (multi-declarator `const a = 1, b = 2`). */
  head?: string;
}

class Walker {
  private readonly symbols: ExtractedSymbol[] = [];
  private readonly shape: string[] = [];
  private readonly imports = new Set<string>();
  /** Rust `mod x;` specifiers; listed before `use` paths. */
  private readonly rustMods: string[] = [];
  private readonly lineStarts: number[] = [0];

  constructor(private readonly src: string, private readonly lang: Lang, private readonly tree: Tree) {
    for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) this.lineStarts.push(i + 1);
  }

  run(): SourceAnalysis | null {
    // Count over the whole tree: the walk skips the insides of statements it reads whole.
    let errors = 0;
    const cursor = this.tree.cursor();
    do if (cursor.type.isError) errors++; while (cursor.next());
    if (errors > MAX_ERROR_NODES && errors * ERROR_LINES > this.lineStarts.length) return null;
    this.visitChildren(this.tree.topNode, TOP);
    const imports = this.lang === "rs" ? [...this.rustMods.map((m) => `mod:${m}`), ...this.imports] : [...this.imports];
    return { symbols: this.symbols, shape: this.shape, imports: [...new Set(imports)].slice(0, MAX_SPECIFIERS) };
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private text(n: SyntaxNode | null | undefined): string {
    return n ? this.src.slice(n.from, n.to) : "";
  }

  private lineOf(pos: number): number {
    let lo = 0, hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid] <= pos) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  private addImport(spec: string): void {
    const s = spec.trim();
    if (s && this.imports.size < MAX_SPECIFIERS) this.imports.add(s);
  }

  /** A string literal's contents, or null for template strings with substitutions and multi-line strings. */
  private unquote(n: SyntaxNode | null): string | null {
    if (!n) return null;
    const t = this.text(n);
    if (t.length < 2 || t.includes("\n") || (t.startsWith("`") && t.includes("${"))) return null;
    return t.slice(1, -1);
  }

  /**
   * The text of `from`..`to` without the given ranges and comments, whitespace
   * squashed and string literals kept exactly.
   */
  private head(from: number, to: number, cut: Array<SyntaxNode | null | undefined> = [], deepCut?: ReadonlySet<string>): string {
    const cuts: Array<[number, number]> = [];
    for (const c of cut) if (c && c.to > from && c.from < to) cuts.push([c.from, c.to]);
    // Comments and deep cuts found on the way; returning false already skips what's inside them.
    const ex: Array<[number, number]> = [...cuts];
    const lits: Array<[number, number]> = [];
    const inside = (a: number, b: number) => cuts.some(([x, y]) => a >= x && b <= y);
    this.tree.iterate({
      from,
      to,
      enter: (n) => {
        if (n.to <= from || n.from >= to) return false;
        if (n.from >= from && n.to <= to) {
          if (inside(n.from, n.to)) return false;
          const name = n.name;
          if (isComment(name) || deepCut?.has(name)) { ex.push([n.from, n.to]); return false; }
          if (LITERALS.has(name)) { lits.push([n.from, n.to]); return false; }
        }
        return undefined;
      },
    });
    const marks = [
      ...ex.map(([a, b]) => ({ a, b, lit: false })),
      ...lits.map(([a, b]) => ({ a, b, lit: true })),
    ].sort((x, y) => x.a - y.a || y.b - x.b);
    const kept: string[] = [];
    let out = "";
    let pos = from;
    for (const m of marks) {
      if (m.a < pos) continue;
      const b = Math.min(m.b, to);
      out += this.src.slice(pos, m.a);
      out += m.lit ? `\u0001${kept.push(this.src.slice(m.a, b)) - 1}\u0001` : " ";
      pos = b;
    }
    out += this.src.slice(pos, to);
    return squash(out).replace(/\u0001(\d+)\u0001/g, (_, i: string) => kept[Number(i)]);
  }

  /** Comments directly before a declaration, markers stripped. */
  private docBefore(outer: SyntaxNode): string | null {
    const parts: string[] = [];
    for (let p = outer.prevSibling; p; p = p.prevSibling) {
      if (!isComment(p.name)) break;
      parts.unshift(commentText(this.text(p)));
    }
    const doc = parts.join("\n").trim();
    return doc || null;
  }

  private emit(e: Emit): void {
    if (e.symbol && e.nameNode && e.name) {
      const line = this.lineOf(e.nameNode.from);
      const end = line + 1 < this.lineStarts.length ? this.lineStarts[line + 1] : this.src.length;
      this.symbols.push({
        name: e.name,
        kind: e.kind as Kind,
        line: line + 1,
        signature: this.src.slice(this.lineStarts[line], end).trim().slice(0, 300),
        docstring: e.docstring !== undefined ? e.docstring : this.docBefore(e.outer),
      });
    }
    if (e.scope.shape) {
      const head = e.head ?? this.head(e.from, e.to, e.cut, e.deepCut);
      this.shape.push(`${e.kind}:${e.name}:${head}`);
    }
  }

  /** The declaration with any export, declare, decorator or template wrappers around it. */
  private outer(node: SyntaxNode): SyntaxNode {
    let n = node;
    while (n.parent && OUTER_WRAPPERS.has(n.parent.name)) n = n.parent;
    return n;
  }

  private visitChildren(node: SyntaxNode, scope: Scope): void {
    for (let c = node.firstChild; c; c = c.nextSibling) this.visit(c, scope);
  }

  private visit(node: SyntaxNode, scope: Scope): void {
    let handled = false;
    switch (this.lang) {
      case "js": handled = this.js(node, scope); break;
      case "py": handled = this.py(node, scope); break;
      case "go": handled = this.go(node, scope); break;
      case "rs": handled = this.rs(node, scope); break;
      case "java": handled = this.java(node, scope); break;
      case "cpp": handled = this.cpp(node, scope); break;
    }
    if (!handled && node.firstChild) this.visitChildren(node, HIDDEN(scope));
  }

  /** A declaration with a name and a body: the head stops before the body, which is walked for nested symbols. */
  private declWithBody(node: SyntaxNode, scope: Scope, kind: Kind, nameNode: SyntaxNode | null, body: SyntaxNode | null, bodyScope: Scope, extraCut: Array<SyntaxNode | null> = []): void {
    const outer = this.outer(node);
    this.emit({
      kind, name: this.text(nameNode), nameNode, outer, from: outer.from, to: node.to,
      cut: [body, ...extraCut], symbol: true, scope,
    });
    this.visitParts(node, body, bodyScope, scope);
  }

  /** Walk a declaration's body with `bodyScope` and its other parts (parameters, types) as hidden. */
  private visitParts(node: SyntaxNode, body: SyntaxNode | null, bodyScope: Scope, scope: Scope): void {
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (body && c.from === body.from && c.to === body.to) this.visitChildren(c, bodyScope);
      else if (c.firstChild) this.visit(c, HIDDEN(scope));
    }
  }

  /** A declaration whose whole text (members included) is its shape. */
  private declWhole(node: SyntaxNode, scope: Scope, kind: Kind, nameNode: SyntaxNode | null, deepCut?: ReadonlySet<string>, symbol = true): void {
    const outer = this.outer(node);
    this.emit({ kind, name: this.text(nameNode), nameNode, outer, from: outer.from, to: node.to, deepCut, symbol, scope });
    // Walk inside for nested symbols (methods in a struct, functions in an enum); the head already covers them.
    this.visitChildren(node, { ...HIDDEN(scope), inClass: true });
  }

  // ── JavaScript / TypeScript ───────────────────────────────────────────────

  private js(node: SyntaxNode, scope: Scope): boolean {
    switch (node.name) {
      case "ExportDeclaration": {
        if (child(node, "from")) {
          this.addImport(this.unquote(child(node, "String")) ?? "");
          // `export { a } from "./a"` and `export * from` are part of what the file offers.
          this.emit({ kind: "export", name: "", nameNode: null, outer: node, from: node.from, to: node.to, symbol: false, scope });
          return true;
        }
        if (child(node, "ExportGroup")) {
          this.emit({ kind: "export", name: "", nameNode: null, outer: node, from: node.from, to: node.to, symbol: false, scope });
          return true;
        }
        this.visitChildren(node, scope);
        return true;
      }
      case "AmbientDeclaration":
        this.visitChildren(node, scope);
        return true;
      case "ImportDeclaration":
        this.addImport(this.unquote(child(node, "String")) ?? "");
        return true;
      case "DynamicImport":
      case "ImportType":
        this.addImport(this.unquote(child(node, "String")) ?? "");
        this.visitChildren(node, HIDDEN(scope));
        return true;
      case "CallExpression": {
        const callee = node.firstChild;
        if (callee?.name === "VariableName" && this.text(callee) === "require") {
          const args = child(node, "ArgList");
          const first = args ? children(args).find((k) => k.name !== "(") : null;
          if (first?.name === "String") this.addImport(this.unquote(first) ?? "");
        }
        return false;
      }
      case "NewExpression": {
        // Workers and assets loaded by URL: new Worker(new URL("./worker.ts", import.meta.url)).
        const callee = child(node, "VariableName");
        const args = child(node, "ArgList");
        if (callee && args && this.text(callee) === "URL") {
          const kids = children(args).filter((k) => k.name !== "(" && k.name !== ")" && k.name !== ",");
          const spec = kids[0]?.name === "String" ? this.unquote(kids[0]) : null;
          if (spec && /^\.{1,2}\//.test(spec) && kids[1] && this.text(kids[1]).replace(/\s+/g, "") === "import.meta.url") this.addImport(spec);
        }
        return false;
      }
      case "String":
        if (this.recoveredSpecifier(node)) this.addImport(this.unquote(node) ?? "");
        return true;
      case "FunctionDeclaration":
        this.declWithBody(node, scope, "function", child(node, "VariableDefinition"), child(node, "Block"), BODY);
        return true;
      case "ClassDeclaration":
        this.declWithBody(node, scope, "class", child(node, "VariableDefinition"), child(node, "ClassBody"), { ...scope, inClass: true });
        return true;
      case "InterfaceDeclaration":
        this.declWhole(node, scope, "interface", child(node, "TypeDefinition"));
        return true;
      case "TypeAliasDeclaration":
        this.declWhole(node, scope, "type", child(node, "TypeDefinition"));
        return true;
      case "EnumDeclaration":
        this.declWhole(node, scope, "enum", child(node, "TypeDefinition"));
        return true;
      case "NamespaceDeclaration":
      case "ModuleDeclaration": {
        const name = child(node, "VariableDefinition", "Identifier");
        if (!name) return false;
        this.declWithBody(node, scope, "module", name, child(node, "Block"), { ...scope, inClass: false });
        return true;
      }
      case "MethodDeclaration":
        this.declWithBody(node, scope, "method", child(node, "PropertyDefinition", "PrivatePropertyDefinition"), child(node, "Block"), BODY);
        return true;
      case "PropertyDeclaration": {
        if (!scope.inClass) return false;
        const name = child(node, "PropertyDefinition", "PrivatePropertyDefinition");
        const eq = child(node, "Equals");
        const value = eq?.nextSibling ?? null;
        const fn = value && (value.name === "ArrowFunction" || value.name === "FunctionExpression") ? value : null;
        const to = fn ? this.fnHeadEnd(fn) : eq ? eq.from : node.to;
        this.emit({ kind: fn ? "method" : "field", name: this.text(name), nameNode: name, outer: node, from: node.from, to, symbol: !!fn, scope });
        for (const k of children(node)) if (k !== name && k.firstChild) this.visit(k, k === value ? BODY : HIDDEN(scope));
        return true;
      }
      case "Property": {
        // Object literal methods: `{ run(a) { … } }`.
        const name = child(node, "PropertyDefinition");
        const body = child(node, "Block");
        if (name && body && child(node, "ParamList")) {
          this.declWithBody(node, HIDDEN(scope), "method", name, body, BODY);
          return true;
        }
        return false;
      }
      case "VariableDeclaration":
        this.jsVariables(node, scope);
        return true;
      default:
        return false;
    }
  }

  /**
   * Error recovery can split an import or re-export the grammar doesn't know
   * (`export { type A, type B } from "x"`, which @lezer/javascript 1.5 can't
   * parse) and leave its specifier as a bare string statement. Read it as an
   * import only when the token before it is a `from` that follows a `}` or `*`
   * token (not text in a comment or string).
   */
  private recoveredSpecifier(str: SyntaxNode): boolean {
    const from = this.tokenBefore(str.from);
    if (!from || this.text(from).trim() !== "from") return false;
    const before = this.tokenBefore(from.from);
    return before != null && (before.name === "}" || before.name === "*" || before.name === "Star");
  }

  /** The innermost node holding the last non-space character before `pos`. */
  private tokenBefore(pos: number): SyntaxNode | null {
    let p = pos - 1;
    while (p >= 0 && /\s/.test(this.src[p])) p--;
    if (p < 0) return null;
    const n = this.tree.resolveInner(p + 1, -1);
    return isComment(n.name) || LITERALS.has(n.name) ? null : n;
  }

  /** Where a function expression's head ends: before the arrow of an arrow function, or before its block. */
  private fnHeadEnd(fn: SyntaxNode): number {
    if (fn.name === "ArrowFunction") return child(fn, "Arrow")?.from ?? fn.to;
    return child(fn, "Block")?.from ?? fn.to;
  }

  private jsVariables(node: SyntaxNode, scope: Scope): void {
    const kids = children(node);
    const keyword = kids[0];
    const outer = this.outer(node);
    const exported = outer !== node;
    // `const a = 1, b = () => 2`: split at the top-level commas.
    const groups: SyntaxNode[][] = [];
    let cur: SyntaxNode[] = [];
    for (const k of kids.slice(1)) {
      if (k.name === ",") { groups.push(cur); cur = []; } else if (k.name !== ";") cur.push(k);
    }
    groups.push(cur);
    for (const g of groups) {
      const def = g.find((k) => k.name === "VariableDefinition") ?? null;
      const eq = g.find((k) => k.name === "Equals") ?? null;
      const value = eq?.nextSibling ?? null;
      const fn = value && (value.name === "ArrowFunction" || value.name === "FunctionExpression") ? value : null;
      if (def) {
        const end = fn ? this.fnHeadEnd(fn) : eq ? eq.from : g[g.length - 1].to;
        const symbol = fn != null || (exported && scope.shape);
        if (symbol) {
          const head = `${this.head(outer.from, keyword.to)} ${this.head(def.from, end)}`;
          this.emit({
            kind: fn ? "function" : "variable", name: this.text(def), nameNode: def, outer,
            from: outer.from, to: end, symbol: true, scope, head,
          });
        }
      }
      for (const k of g) if (k !== def && k.firstChild) this.visit(k, k === value ? BODY : HIDDEN(scope));
    }
  }

  // ── Python ────────────────────────────────────────────────────────────────

  private py(node: SyntaxNode, scope: Scope): boolean {
    switch (node.name) {
      case "DecoratedStatement":
        this.visitChildren(node, scope);
        return true;
      case "FunctionDefinition": {
        const body = child(node, "Body");
        const outer = this.outer(node);
        const name = child(node, "VariableName");
        this.emit({
          kind: scope.inClass || scope.inFunction ? "method" : "function", name: this.text(name), nameNode: name, outer,
          from: outer.from, to: node.to, cut: [body], symbol: true, scope,
          docstring: this.docBefore(outer) ?? this.pyDocstring(body),
        });
        this.visitParts(node, body, BODY, scope);
        return true;
      }
      case "ClassDefinition": {
        const body = child(node, "Body");
        const outer = this.outer(node);
        const name = child(node, "VariableName");
        this.emit({
          kind: "class", name: this.text(name), nameNode: name, outer, from: outer.from, to: node.to,
          cut: [body], symbol: true, scope, docstring: this.docBefore(outer) ?? this.pyDocstring(body),
        });
        this.visitParts(node, body, { shape: scope.shape, inClass: true, inFunction: false }, scope);
        return true;
      }
      case "AssignStatement": {
        // Annotated class fields (`name: str = ""`) are part of a class's shape.
        if (!scope.inClass || !scope.shape || !child(node, "TypeDef")) return false;
        const name = child(node, "VariableName");
        const op = child(node, "AssignOp");
        this.emit({ kind: "field", name: this.text(name), nameNode: name, outer: node, from: node.from, to: op ? op.from : node.to, symbol: false, scope });
        return true;
      }
      case "ImportStatement":
        this.pyImport(node);
        return true;
      default:
        return false;
    }
  }

  /** The string that opens a function or class body. */
  private pyDocstring(body: SyntaxNode | null): string | null {
    const first = body ? children(body).find((k) => k.name !== ":" && !isComment(k.name)) : null;
    const str = first?.name === "ExpressionStatement" && first.firstChild?.name === "String" && !first.firstChild.nextSibling ? first.firstChild : null;
    if (!str) return null;
    const doc = this.text(str).replace(/^[rRuUbB]*("""|'''|"|')/, "").replace(/("""|'''|"|')$/, "").trim();
    return doc ? doc.split(/\r?\n/).map((l) => l.trim()).join("\n") : null;
  }

  private pyImport(node: SyntaxNode): void {
    const kids = children(node).filter((k) => !isComment(k.name) && k.name !== "(" && k.name !== ")");
    // Dotted names separated by `,`, each optionally `as alias`.
    const names = (list: SyntaxNode[]): string[] => {
      const out: string[] = [];
      let cur = "";
      let alias = false;
      for (const k of list) {
        if (k.name === ",") { if (cur) out.push(cur); cur = ""; alias = false; continue; }
        if (k.name === "as") { alias = true; continue; }
        if (!alias) cur += this.text(k);
      }
      if (cur) out.push(cur);
      return out;
    };
    const imp = kids.findIndex((k) => k.name === "import");
    if (imp === -1) return;
    if (kids[0]?.name === "from") {
      const mod = kids.slice(1, imp).map((k) => this.text(k)).join("");
      addPythonFrom(this.imports, mod, names(kids.slice(imp + 1)));
    } else {
      for (const n of names(kids.slice(imp + 1))) this.addImport(n);
    }
  }

  // ── Go ────────────────────────────────────────────────────────────────────

  private go(node: SyntaxNode, scope: Scope): boolean {
    switch (node.name) {
      case "ImportDecl":
        this.tree.iterate({
          from: node.from, to: node.to,
          enter: (n) => {
            if (n.name === "ImportSpec") {
              const s = n.node.getChild("String");
              const spec = this.unquote(s);
              if (spec) this.addImport(spec);
              return false;
            }
            return undefined;
          },
        });
        return true;
      case "FunctionDecl":
        this.declWithBody(node, scope, "function", child(node, "DefName"), child(node, "Block"), BODY);
        return true;
      case "MethodDecl":
        this.declWithBody(node, scope, "method", child(node, "FieldName"), child(node, "Block"), BODY);
        return true;
      case "VarDecl":
      case "ConstDecl": {
        // Package-level names and types are shape; initialisers aren't.
        if (!scope.shape) return false;
        const list = child(node, "SpecList");
        const keyword = this.text(node.firstChild);
        for (const spec of (list ? children(list) : children(node)).filter((k) => k.name === "VarSpec" || k.name === "ConstSpec")) {
          const eq = child(spec, "=");
          const names = children(spec).filter((k) => k.name === "DefName");
          const to = eq ? eq.from : spec.to;
          this.emit({
            kind: "variable", name: names.map((n) => this.text(n)).join(","), nameNode: names[0] ?? null, outer: list ? spec : node,
            from: spec.from, to, symbol: false, scope, head: `${keyword} ${this.head(spec.from, to)}`,
          });
        }
        return true;
      }
      case "TypeDecl": {
        const list = child(node, "SpecList");
        const specs = (list ? children(list) : children(node)).filter((k) => k.name === "TypeSpec");
        for (const spec of specs) {
          const name = child(spec, "DefName");
          const kind: Kind = child(spec, "StructType") ? "struct" : child(spec, "InterfaceType") ? "interface" : "type";
          this.emit({
            kind, name: this.text(name), nameNode: name, outer: specs.length === 1 ? node : spec,
            from: spec.from, to: spec.to, symbol: true, scope, head: `type ${this.head(spec.from, spec.to)}`,
          });
        }
        return true;
      }
      default:
        return false;
    }
  }

  // ── Rust ──────────────────────────────────────────────────────────────────

  private rs(node: SyntaxNode, scope: Scope): boolean {
    switch (node.name) {
      case "AttributeItem":
        this.visitChildren(node, scope);
        return true;
      case "UseDeclaration": {
        const use = child(node, "use");
        const semi = child(node, ";");
        if (use) for (const p of expandRustUse(this.head(use.to, semi ? semi.from : node.to))) this.addImport(p);
        return true;
      }
      case "FunctionItem":
        this.declWithBody(node, scope, scope.inClass ? "method" : "function", child(node, "BoundIdentifier"), child(node, "Block"), BODY);
        return true;
      case "StructItem":
      case "UnionItem":
        this.declWhole(node, scope, "struct", child(node, "TypeIdentifier"));
        return true;
      case "EnumItem":
        this.declWhole(node, scope, "enum", child(node, "TypeIdentifier"));
        return true;
      case "TypeItem":
        this.declWhole(node, scope, "type", child(node, "TypeIdentifier"));
        return true;
      case "TraitItem":
        this.declWithBody(node, scope, "interface", child(node, "TypeIdentifier"), child(node, "DeclarationList"), { ...scope, inClass: true });
        return true;
      case "ImplItem": {
        const body = child(node, "DeclarationList");
        this.emit({ kind: "impl", name: "", nameNode: null, outer: node, from: node.from, to: node.to, cut: [body], symbol: false, scope });
        this.visitParts(node, body, { ...scope, inClass: true }, scope);
        return true;
      }
      case "ModItem": {
        const name = child(node, "BoundIdentifier");
        const body = child(node, "DeclarationList");
        if (!body) {
          if (name && this.rustMods.length < MAX_SPECIFIERS) this.rustMods.push(this.text(name));
          this.emit({ kind: "module", name: this.text(name), nameNode: name, outer: node, from: node.from, to: node.to, symbol: false, scope });
          return true;
        }
        this.declWithBody(node, scope, "module", name, body, { ...scope, inClass: false });
        return true;
      }
      case "ConstItem":
      case "StaticItem": {
        const name = child(node, "BoundIdentifier");
        const eq = child(node, "=");
        this.emit({ kind: "variable", name: this.text(name), nameNode: name, outer: node, from: node.from, to: eq ? eq.from : node.to, symbol: scope.shape, scope });
        return true;
      }
      default:
        return false;
    }
  }

  // ── Java ──────────────────────────────────────────────────────────────────

  private java(node: SyntaxNode, scope: Scope): boolean {
    switch (node.name) {
      case "ImportDeclaration": {
        const m = this.head(node.from, node.to).match(/^import\s+(?:static\s+)?([\w.]+)\s*;?$/);
        if (m) this.addImport(`java:${m[1]}`);
        return true;
      }
      case "ClassDeclaration":
        this.declWithBody(node, scope, "class", child(node, "Definition"), child(node, "ClassBody"), { ...scope, inClass: true });
        return true;
      case "RecordDeclaration":
        this.declWithBody(node, scope, "class", child(node, "Definition"), child(node, "RecordBody"), { ...scope, inClass: true });
        return true;
      case "InterfaceDeclaration":
      case "AnnotationTypeDeclaration":
        this.declWithBody(node, scope, "interface", child(node, "Definition"), child(node, "InterfaceBody", "AnnotationTypeBody"), { ...scope, inClass: true });
        return true;
      case "EnumDeclaration":
        this.declWhole(node, scope, "enum", child(node, "Definition"), JAVA_BODIES);
        return true;
      case "MethodDeclaration":
        this.declWithBody(node, scope, scope.inClass ? "method" : "function", child(node, "Definition"), child(node, "Block"), BODY);
        return true;
      case "ConstructorDeclaration":
        this.declWithBody(node, scope, "method", child(node, "Definition"), child(node, "ConstructorBody"), BODY);
        return true;
      case "FieldDeclaration": {
        if (!scope.shape) return false;
        // Drop each declarator's initialiser: `= …` to the end of the declarator.
        const cut: SyntaxNode[] = [];
        for (const d of children(node)) {
          if (d.name !== "VariableDeclarator") continue;
          const eq = child(d, "AssignOp");
          if (eq) cut.push(...children(d).filter((k) => k.from >= eq.from));
        }
        const name = child(child(node, "VariableDeclarator") ?? node, "Definition");
        this.emit({ kind: "field", name: this.text(name), nameNode: name, outer: node, from: node.from, to: node.to, cut, symbol: false, scope });
        return true;
      }
      default:
        return false;
    }
  }

  // ── C / C++ ───────────────────────────────────────────────────────────────

  private cpp(node: SyntaxNode, scope: Scope): boolean {
    switch (node.name) {
      case "PreprocDirective": {
        if (child(node, "#include")) {
          const quoted = this.unquote(child(node, "String"));
          const angled = child(node, "SystemLibString");
          const spec = quoted ?? (angled ? CPP_ANGLED + this.text(angled).slice(1, -1).trim() : null);
          if (spec) this.addImport(spec);
        }
        return true;
      }
      case "TemplateDeclaration":
        this.visitChildren(node, scope);
        return true;
      case "LinkageSpecification": {
        // `extern "C" { … }` or a single `extern "C" int f() { … }`.
        for (let c = node.firstChild; c; c = c.nextSibling) {
          if (c.name === "CompoundStatement" || c.name === "DeclarationList") this.visitChildren(c, scope);
          else if (c.firstChild) this.visit(c, scope);
        }
        return true;
      }
      case "FunctionDefinition": {
        const decl = findDeclarator(node);
        const name = decl ? child(decl, "Identifier", "ScopedIdentifier", "FieldIdentifier", "DestructorName", "OperatorName", "QualifiedIdentifier", "TemplateFunction") : null;
        const text = this.text(name);
        const kind: Kind = text.includes("::") || scope.inClass ? "method" : "function";
        this.declWithBody(node, scope, kind, name, child(node, "CompoundStatement"), BODY, [child(node, "FieldInitializerList")]);
        return true;
      }
      case "ClassSpecifier":
      case "StructSpecifier":
      case "UnionSpecifier": {
        if (!child(node, "FieldDeclarationList")) return false;
        this.declWhole(node, scope, node.name === "ClassSpecifier" ? "class" : "struct", child(node, "TypeIdentifier", "ScopedTypeIdentifier"), CPP_BODIES);
        return true;
      }
      case "EnumSpecifier": {
        if (!child(node, "EnumeratorList")) return false;
        this.declWhole(node, scope, "enum", child(node, "TypeIdentifier", "ScopedTypeIdentifier"));
        return true;
      }
      case "NamespaceDefinition": {
        const body = child(node, "CompoundStatement", "DeclarationList");
        this.declWithBody(node, scope, "module", child(node, "Identifier", "NamespaceIdentifier"), body, { ...scope, inClass: false });
        return true;
      }
      case "TypeDefinition": {
        const names = children(node).filter((k) => k.name === "TypeIdentifier");
        this.declWhole(node, scope, "type", names[names.length - 1] ?? null, CPP_BODIES);
        return true;
      }
      case "Declaration": {
        // Prototypes in a header are its shape.
        if (scope.shape && child(node, "FunctionDeclarator")) {
          this.emit({ kind: "decl", name: "", nameNode: null, outer: node, from: node.from, to: node.to, symbol: false, scope });
          return true;
        }
        return false;
      }
      default:
        if (node.name.startsWith("Preproc")) {
          this.visitChildren(node, scope);
          return true;
        }
        return false;
    }
  }
}

/** Nodes around a declaration that belong to it: `export`, `declare`, decorators, Rust attributes, C++ templates. */
const OUTER_WRAPPERS = new Set(["ExportDeclaration", "AmbientDeclaration", "DecoratedStatement", "AttributeItem", "TemplateDeclaration"]);
const JAVA_BODIES = new Set(["Block", "ConstructorBody"]);
const CPP_BODIES = new Set(["CompoundStatement", "FieldInitializerList"]);

/** The FunctionDeclarator of a C/C++ definition, looking through pointer and reference declarators. */
function findDeclarator(node: SyntaxNode): SyntaxNode | null {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.name === "FunctionDeclarator") return c;
    if (c.name.endsWith("Declarator")) {
      const inner = findDeclarator(c);
      if (inner) return inner;
    }
  }
  return null;
}

// ── Shared with the line scanners in imports.ts ─────────────────────────────

/** Prefix for a Python `from pkg import name` candidate that may be a submodule or just a symbol. */
export const PY_CANDIDATE = "?";

/** Specifiers for `from <mod> import <names>`: the module, then each name as a possible submodule. */
export function addPythonFrom(out: Set<string>, mod: string, names: string[]): void {
  if (mod && /[\w]/.test(mod)) out.add(mod);
  // `from pkg import sub` may name a submodule. Mark it as a candidate:
  // the resolver keeps it only when it is a file, never as a package.
  for (const raw of names) {
    const n = raw.trim();
    if (!n || n === "*") continue;
    out.add(`${PY_CANDIDATE}${mod.endsWith(".") ? `${mod}${n}` : `${mod}.${n}`}`);
  }
}

/**
 * The paths in a Rust `use` tree: `crate::{a::B, c::{D, E}}` gives `crate::a::B`,
 * `crate::c::D` and `crate::c::E`. `self` in a group means the prefix itself.
 */
export function expandRustUse(tree: string): string[] {
  const t = tree.replace(/\s+as\s+\w+/g, "").replace(/\s+/g, "");
  const open = t.indexOf("{");
  if (open === -1) {
    const p = t.replace(/::\*?$/, "");
    return p ? [p] : [];
  }
  const prefix = t.slice(0, open);
  const inner = t.slice(open + 1, t.lastIndexOf("}") === -1 ? t.length : t.lastIndexOf("}"));
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= inner.length; i++) {
    const c = inner[i];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if ((c === "," || i === inner.length) && depth === 0) {
      const item = inner.slice(start, i);
      if (item) items.push(item);
      start = i + 1;
    }
  }
  const out: string[] = [];
  for (const item of items) {
    if (item === "self") {
      const p = prefix.replace(/::$/, "");
      if (p) out.push(p);
    } else {
      out.push(...expandRustUse(prefix + item));
    }
  }
  return out;
}
