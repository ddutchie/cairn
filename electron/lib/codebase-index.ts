import * as fs from "fs";
import * as path from "path";
import type Database from "better-sqlite3";
import * as q from "../db/queries";
import { newId } from "../db/utils";
import { resolveWithinRoot } from "../ipc/path-safety";
import { createHash } from "crypto";
import { extractImports } from "./codebase-map/imports";
import { CPP_EXTENSIONS, CPP_EXTS } from "./codebase-map/cpp";
import { withoutLuaComments, withoutSwiftComments } from "./codebase-map/script-comments";
import { analyzeSource } from "./codebase-map/syntax";
import { gitSafe } from "./git-exec";
import type { CodebaseIndexProgress } from "../../shared/types/codebase";
import { clearCodebaseMapCache, toRel } from "./codebase-map/build";

/**
 * Bump when the symbol/relation EXTRACTION logic changes (new kinds, regex
 * fixes, etc.). The per-file cache key folds this in, so a parser upgrade
 * invalidates every previously-indexed file on the next reindex — otherwise
 * files whose content (size+mtime) hasn't changed keep symbols parsed by the
 * OLD binary and `codebase_reindex` silently no-ops them.
 *   v2: capture exported const/let/var (variable), type-alias, enum.
 *   v3: store import specifiers, line count and shape hash (codebase map).
 *   v4: shape hash edge cases (literals, arrow bodies, object return types).
 *   v5: symbols, shape and imports from Lezer syntax trees where a grammar exists.
 */
//   v8: distinguish angle includes and skip nested Swift and Lua comments.
const PARSER_VERSION = 8;

// Supported file extensions for codebase indexing
const SUPPORTED_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts",
  ".swift", ".lua", ".py", ".rs", ".go", ".rb",
  ".java", ...CPP_EXTENSIONS,
  ".cs", ".sh", ".md", ".html", ".htm", ".css"
]);

// Ignored directory names (exact match). Covers VCS, dependency, build/output,
// cache and editor/tool dirs across the ecosystems we index.
const IGNORED_DIRS = new Set([
  // VCS / editor / tooling
  ".git", ".hg", ".svn", ".idea", ".vscode", ".vs",
  // JS/TS deps + build output + caches
  "node_modules", ".next", "out", "build", ".turbo", ".cache",
  ".parcel-cache", ".svelte-kit", ".nuxt", ".expo", ".vercel", ".output",
  "coverage", ".nyc_output", "storybook-static",
  // Native / packaging
  "Pods", ".gradle", "DerivedData",
  // Python
  ".venv", "venv", "env", ".env", "__pycache__", ".pytest_cache",
  ".mypy_cache", ".ruff_cache", ".tox", "site-packages",
  // Rust / Go / JVM / C#
  "target", "bin", "obj", "vendor",
  // Agent-generated artifact output (community plugins write here — e.g.
  // engine-visualize renders cards to viz/<slug>-<hash>.html). Never source.
  "viz",
  // Cairn chat-artifact dir (.chat/viz/…) + app dir inside a workspace (skills).
  ".chat", ".cairn",
  // Agent tool folders: .claude/worktrees holds whole extra checkouts of the repo.
  ".claude", ".worktrees",
]);

// Ignored directory PREFIXES. Packaged/build output in this repo (and many
// others) lives in dist-prefixed folders — `dist`, `dist-app` (a full .app
// bundle with thousands of minified JS files), `dist-electron`, `dist-mcp`,
// `dist-web`, etc. Exact-name matching missed those, so the walker descended
// into the packaged app and indexed its bundles. Prefix-match `dist` to catch
// them all while still allowing legitimately-named source dirs.
const IGNORED_DIR_PREFIXES = ["dist"];

/** True if a directory entry name should be skipped by the walker. */
export function isIgnoredDir(name: string): boolean {
  if (IGNORED_DIRS.has(name)) return true;
  // Any macOS/iOS app bundle (packaged output) — never source.
  if (name.endsWith(".app") || name.endsWith(".framework") || name.endsWith(".xcarchive")) return true;
  return IGNORED_DIR_PREFIXES.some((p) => name === p || name.startsWith(`${p}-`));
}

// Filename patterns for generated / vendored / minified files that should never
// be treated as source (their mangled identifiers collide with real symbols and
// turn the graph into a hairball). `mermaid-assets.ts` etc. are the motivating
// case, but this generalises to bundles and minified drops.
const IGNORED_FILE_SUFFIXES = [
  "-assets.ts", "-assets.js",           // our generated webview asset bundles
  ".min.js", ".min.css", ".min.ts",
  ".bundle.js", ".bundle.ts",
  ".generated.ts", ".generated.js", ".generated.h", ".gen.cpp",
  ".d.ts",                               // type decls — not implementation
];

/**
 * True if a file looks generated/vendored/minified and should be skipped, based
 * on (1) its name, or (2) a cheap content sniff of the first chunk: an explicit
 * "@generated" / "AUTO-GENERATED" marker, or minification (very long lines with
 * almost no line breaks). Reading only the first ~4KB keeps this fast.
 */
export function isGeneratedOrMinifiedSource(filePath: string): boolean {
  const base = path.basename(filePath).toLowerCase();
  if (IGNORED_FILE_SUFFIXES.some((s) => base.endsWith(s))) return true;
  let head = "";
  try {
    const fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    head = buf.toString("utf-8", 0, n);
  } catch {
    return false;
  }
  // Explicit generated markers (checked case-insensitively).
  const lower = head.toLowerCase();
  if (lower.includes("@generated") || lower.includes("auto-generated") || lower.includes("do not edit")) {
    return true;
  }
  // Minified heuristic: the longest line in the head is huge and there are very
  // few newlines (typical of a single-line bundle).
  const newlines = (head.match(/\n/g) || []).length;
  const longestLine = head.split("\n").reduce((m, l) => Math.max(m, l.length), 0);
  if (longestLine > 1000 && newlines < 5) return true;
  return false;
}

// Keywords and built-ins to ignore — both as relation targets AND as symbol
// names (a construct whose parsed name lands here is dropped, so keywords like
// `function`/`return`/`string` never pollute the index or the call graph).
const REJECTED_RELATION_TARGETS = new Set([
  // Control flow / declarations
  "if", "for", "while", "switch", "catch", "try", "using", "lock", "synchronized",
  "with", "function", "class", "def", "struct", "interface", "module", "import", "export",
  "return", "break", "continue", "default", "else", "elif", "except", "finally", "let", "var",
  "const", "enum", "namespace", "package", "public", "private", "protected", "static",
  "abstract", "readonly", "extends", "implements", "typeof", "instanceof", "in", "of", "as",
  "new", "delete", "throw", "void", "yield", "await", "async", "do", "goto", "case",
  // Common calls / logging
  "print", "println", "console", "log", "error", "warn", "info", "debug", "len", "range",
  "isinstance", "type", "require",
  // Primitive / built-in type names (TS/JS, Python, Rust, Go, C-family)
  "int", "float", "double", "long", "short", "byte", "char", "str", "string", "number",
  "bool", "boolean", "object", "any", "unknown", "never", "symbol", "bigint",
  "list", "dict", "set", "map", "tuple", "array", "vec", "option", "result",
  // Literals / this-likes
  "true", "false", "null", "undefined", "nil", "none", "self", "this", "super",
]);

export interface ExtractedSymbol {
  name: string;
  kind: "class" | "function" | "method" | "struct" | "interface" | "module" | "type" | "enum" | "variable";
  line: number;
  signature: string;
  docstring: string | null;
}

/** Kinds whose members are part of their shape (an interface's fields, an enum's values). */
const MEMBER_KINDS = new Set<ExtractedSymbol["kind"]>(["interface", "enum", "struct"]);
/** Never read further than this past a declaration looking for its closing brace. */
const MAX_MEMBER_LINES = 400;

/** Whitespace that can't change meaning: runs collapse, and none sits next to punctuation. */
/** String literals on one line: "…", '…' and `…`, with escapes. */
const LITERAL_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g;

/** Whitespace that can't change meaning: runs collapse and none sits next to punctuation. String literals stay as written. */
function canonical(text: string): string {
  const squash = (t: string) => t.replace(/\s+/g, " ").replace(/ ?([^\w\s$]) ?/g, "$1").trim();
  let out = "";
  let last = 0;
  for (const m of text.matchAll(LITERAL_RE)) {
    out += squash(text.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + squash(text.slice(last));
}

/** The text with each string literal's contents blanked, same length, so braces inside strings don't count. */
function maskLiterals(text: string): string {
  return text.replace(LITERAL_RE, (m) => m[0] + "_".repeat(m.length - 2) + m[m.length - 1]);
}

/**
 * A declaration line without its body or value: `function run(a: number): string`
 * from `function run(a: number): string { return ""; }`, `const limit` from
 * `const limit = 5`, and the parameters and return type of an arrow function
 * (`const f = (a: number): number` from `const f = (a: number): number => a + 1`).
 * A brace that follows `:`, `|`, `&` or `,` starts an object type, not the body.
 */
export function declarationHead(signature: string, kind: ExtractedSymbol["kind"]): string {
  const sig = signature;
  // An arrow outside any brackets ends the head, whatever the kind.
  let depth = 0;
  let arrow = -1;
  let assign = -1;
  for (let i = 0; i < sig.length; i++) {
    const c = sig[i];
    if (c === "=" && sig[i + 1] === ">") {
      // Only an assigned arrow function ends here; in `function f(): () => string` the arrow is part of the type.
      if (depth === 0 && assign !== -1) { arrow = i; break; }
      i++;
      continue;
    }
    if ("([{<".includes(c)) depth++;
    else if (")]}>".includes(c)) depth = Math.max(0, depth - 1);
    else if (c === "=" && depth === 0 && assign === -1 && !"=!<>".includes(sig[i - 1] ?? "") && sig[i + 1] !== "=") assign = i;
  }
  let head = arrow !== -1 ? sig.slice(0, arrow) : kind === "variable" && assign !== -1 ? sig.slice(0, assign) : sig;
  if (kind !== "type") {
    // The body starts at the first brace outside brackets that isn't an object type.
    depth = 0;
    for (let i = 0; i < head.length; i++) {
      const c = head[i];
      if (c === "=" && head[i + 1] === ">") { i++; continue; }
      if (c === "{" && depth === 0) {
        const prefix = head.slice(0, i).trimEnd();
        const before = prefix.slice(-1);
        // After `:`, `|`, `=>` and the like a brace opens an object type, as in `(): () => { value: string }`.
        const typeStart = prefix.endsWith("=>") || (before !== "" && ":|&,<=(".includes(before));
        if (!typeStart) { head = head.slice(0, i); break; }
        depth++;
      } else if ("([{<".includes(c)) depth++;
      else if (")]}>".includes(c)) depth = Math.max(0, depth - 1);
    }
  }
  return canonical(head);
}

/**
 * A line without its comments, leaving string literals alone (`"https://a"` keeps
 * its `//`). `inComment` carries an open block comment to the next line.
 */
function stripLineComments(line: string, inComment: boolean): { text: string; inComment: boolean } {
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inComment) {
      if (c === "*" && line[i + 1] === "/") { inComment = false; i++; }
      continue;
    }
    if (quote) {
      out += c;
      if (c === "\\") { out += line[i + 1] ?? ""; i++; } else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; out += c; continue; }
    if (c === "/" && line[i + 1] === "*") { inComment = true; i++; continue; }
    if ((c === "/" && line[i + 1] === "/") || c === "#") break;
    out += c;
  }
  return { text: out, inComment };
}

/** The member lines of a braced declaration starting at `line` (1-based), comments dropped. */
function declarationMembers(lines: string[], line: number): string {
  const out: string[] = [];
  let depth = 0;
  let opened = false;
  let inComment = false;
  for (let i = line - 1; i < lines.length && i < line - 1 + MAX_MEMBER_LINES; i++) {
    const stripped = stripLineComments(lines[i], inComment);
    inComment = stripped.inComment;
    let t = stripped.text.trim();
    if (!opened) {
      // The body opens on the declaration line or the next one (not `struct Unit;`).
      const brace = maskLiterals(t).indexOf("{");
      if (brace === -1) {
        if (i === line - 1) continue;
        if (t) return "";
        continue;
      }
      t = t.slice(brace);
    }
    for (const c of maskLiterals(t)) {
      if (c === "{") { depth++; opened = true; } else if (c === "}") depth--;
    }
    if (t) out.push(t);
    if (opened && depth <= 0) break;
    if (!opened && i > line) return "";
  }
  return canonical(out.join(" "));
}

/**
 * What the codebase map stores per file. The shape hash covers each symbol's
 * kind, name and declaration (without bodies or values), plus the members of
 * interfaces, enums and structs. Line numbers and whitespace don't count, so a
 * description goes stale when the file's public shape changes, not on every edit.
 */
export function fileMapData(content: string, ext: string, symbols: ExtractedSymbol[], file?: string): { lineCount: number; shapeHash: string; imports: string[] } {
  const lines = content.split(/\r?\n/);
  // From the syntax tree when a grammar covers the file, else from the scanned symbols.
  const tree = analyzeSource(content, ext);
  const shape = tree ? [...tree.shape].sort().join("\n") : scannedShape(lines, symbols);
  return {
    lineCount: content.length === 0 ? 0 : lines.length,
    shapeHash: createHash("sha1").update(shape).digest("hex").slice(0, 16),
    imports: extractImports(content, ext, file),
  };
}

/** The shape from the line scanner's symbols: each declaration head, plus members of braced types. */
function scannedShape(lines: string[], symbols: ExtractedSymbol[]): string {
  return symbols
    .map((s) => {
      const head = `${s.kind}:${s.name}:${declarationHead(s.signature, s.kind)}`;
      const members = MEMBER_KINDS.has(s.kind) || s.kind === "type" ? declarationMembers(lines, s.line) : "";
      return members ? `${head} ${members}` : head;
    })
    .sort()
    .join("\n");
}

export async function walkDir(dir: string, fileList: string[] = []): Promise<string[]> {
  let files: string[];
  try {
    files = await fs.promises.readdir(dir);
  } catch {
    return fileList;
  }
  for (const file of files) {
    if (isIgnoredDir(file)) continue;
    const filePath = path.join(dir, file);
    let stat: fs.Stats;
    try {
      stat = await fs.promises.lstat(filePath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      await walkDir(filePath, fileList);
    } else if (stat.isFile()) {
      const ext = path.extname(file).toLowerCase();
      if (SUPPORTED_EXTENSIONS.has(ext) && !isGeneratedOrMinifiedSource(filePath)) {
        fileList.push(filePath);
      }
    }
  }
  return fileList;
}

export function parseFile(filePath: string): ExtractedSymbol[] {
  const content = fs.readFileSync(filePath, "utf-8");
  return parseFileContent(content, path.extname(filePath).toLowerCase());
}

const JS_EXTS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

export function parseFileContent(content: string, ext: string): ExtractedSymbol[] {
  const tree = analyzeSource(content, ext);
  if (tree) return tree.symbols.filter((s) => !REJECTED_RELATION_TARGETS.has(s.name));
  return scanSymbols(content, ext);
}

/** The line-scanner fallback for languages without a grammar (Ruby, C#, shell) and unusable parses. */
export function scanSymbols(content: string, ext: string): ExtractedSymbol[] {
  const source = ext === ".swift" ? withoutSwiftComments(content) : ext === ".lua" ? withoutLuaComments(content) : content;
  const lines = source.split(/\r?\n/);

  const symbols: ExtractedSymbol[] = [];
  let commentBuffer: string[] = [];
  let inBlockComment = false;
  let currentClass: string | null = null;
  let braceDepth = 0;
  let classStartDepth: number | null = null;
  
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i];
    const trimmed = line.trim();
    
    // Comment parsing
    if (ext === ".py" || ext === ".rb" || ext === ".sh") {
      if (trimmed.startsWith("#")) {
        commentBuffer.push(trimmed.slice(1).trim());
        continue;
      }
    } else if (ext === ".go" || ext === ".rs" || CPP_EXTS.has(ext) || ext === ".cs" || ext === ".java" || ext === ".swift" || JS_EXTS.has(ext)) {
      if (trimmed.startsWith("//")) {
        commentBuffer.push(trimmed.slice(2).trim());
        continue;
      }
      if (JS_EXTS.has(ext) || ext === ".java" || ext === ".cs") {
        if (trimmed.startsWith("/**") || trimmed.startsWith("/*")) {
          inBlockComment = true;
          const c = trimmed.replace(/^\/\*\*?/, "").replace(/\*\/$/, "").trim();
          if (c) commentBuffer.push(c);
          if (trimmed.endsWith("*/")) inBlockComment = false;
          continue;
        }
        if (inBlockComment) {
          if (trimmed.endsWith("*/")) {
            inBlockComment = false;
            const c = trimmed.replace(/\*\/$/, "").replace(/^\s*\*\s?/, "").trim();
            if (c) commentBuffer.push(c);
          } else {
            const c = trimmed.replace(/^\s*\*\s?/, "").trim();
            commentBuffer.push(c);
          }
          continue;
        }
      }
    }
    
    if (!trimmed) {
      continue;
    }
    
    let matched = false;
    let name = "";
    let kind: ExtractedSymbol["kind"] = "function";
    const signature = trimmed;
    
    if (ext === ".swift") {
      const declaration = trimmed.match(/^(?:(?:[\w]+|@\w+)\s+)*(class|struct|actor|enum|protocol|typealias|func)\s+([A-Za-z_]\w*)/);
      if (declaration) {
        matched = true;
        name = declaration[2];
        kind = declaration[1] === "func" ? "function" : declaration[1] === "protocol" ? "interface"
          : declaration[1] === "enum" ? "enum" : declaration[1] === "typealias" ? "type" : declaration[1] === "struct" ? "struct" : "class";
      }
    }
    if (ext === ".lua") {
      const declaration = trimmed.match(/^(?:local\s+)?function\s+(?:[\w]+[.:])*([A-Za-z_]\w*)\s*\(/);
      if (declaration) {
        matched = true;
        name = declaration[1];
      }
    }

    // TS/JS Parsing
    if (JS_EXTS.has(ext)) {
      const classMatch = trimmed.match(/(?:export\s+)?(?:default\s+)?class\s+([a-zA-Z0-9_$]+)/);
      if (classMatch) {
        name = classMatch[1];
        kind = "class";
        matched = true;
      } else {
        const funcMatch = trimmed.match(/(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([a-zA-Z0-9_$]+)\s*\(/);
        if (funcMatch) {
          name = funcMatch[1];
          kind = "function";
          matched = true;
        } else {
          const arrowMatch = trimmed.match(/(?:export\s+)?(?:const|let|var)\s+([a-zA-Z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/);
          if (arrowMatch) {
            name = arrowMatch[1];
            kind = "function";
            matched = true;
          } else {
            const intMatch = trimmed.match(/(?:export\s+)?interface\s+([a-zA-Z0-9_$]+)/);
            if (intMatch) {
              name = intMatch[1];
              kind = "interface";
              matched = true;
            } else {
              const typeMatch = trimmed.match(/(?:export\s+)?type\s+([a-zA-Z0-9_$]+)\s*[=<]/);
              if (typeMatch) {
                name = typeMatch[1];
                kind = "type";
                matched = true;
              } else {
                const enumMatch = trimmed.match(/(?:export\s+)?(?:const\s+)?enum\s+([a-zA-Z0-9_$]+)/);
                if (enumMatch) {
                  name = enumMatch[1];
                  kind = "enum";
                  matched = true;
                } else {
                  // Top-level EXPORTED const/let/var bindings that aren't arrow
                  // functions (object literals, arrays, primitives) — e.g.
                  // `export const TOOL_SCHEMAS = {`. Restricted to `export` so
                  // local bindings inside function bodies don't flood the index.
                  // Arrow functions were already captured above.
                  const varMatch = trimmed.match(/^export\s+(?:const|let|var)\s+([a-zA-Z0-9_$]+)\s*(?::[^=]+)?=/);
                  if (varMatch) {
                    name = varMatch[1];
                    kind = "variable";
                    matched = true;
                  } else {
                    const methodMatch = trimmed.match(/^\s*(?:(?:public|private|protected|async|static|get|set)\s+)*([a-zA-Z0-9_$]+)\s*\([^)]*\)\s*[:{]/);
                    if (methodMatch) {
                      const possibleName = methodMatch[1];
                      const keywords = new Set(["if", "for", "while", "switch", "catch", "with", "function"]);
                      if (!keywords.has(possibleName)) {
                        name = possibleName;
                        kind = "method";
                        matched = true;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    
    // Python Parsing
    if (ext === ".py") {
      const classMatch = trimmed.match(/^class\s+([a-zA-Z0-9_]+)/);
      if (classMatch) {
        name = classMatch[1];
        kind = "class";
        matched = true;
      } else {
        const defMatch = line.match(/^(\s*)def\s+([a-zA-Z0-9_]+)\s*\(/);
        if (defMatch) {
          name = defMatch[2];
          const indent = defMatch[1].length;
          kind = indent > 0 ? "method" : "function";
          matched = true;
        }
      }
    }
    
    // Go Parsing
    if (ext === ".go") {
      const structMatch = trimmed.match(/^type\s+([a-zA-Z0-9_]+)\s+struct/);
      if (structMatch) {
        name = structMatch[1];
        kind = "struct";
        matched = true;
      } else {
        const intMatch = trimmed.match(/^type\s+([a-zA-Z0-9_]+)\s+interface/);
        if (intMatch) {
          name = intMatch[1];
          kind = "interface";
          matched = true;
        } else {
          const methodMatch = trimmed.match(/^func\s*\([^)]+\)\s*([a-zA-Z0-9_]+)\s*\(/);
          if (methodMatch) {
            name = methodMatch[1];
            kind = "method";
            matched = true;
          } else {
            const funcMatch = trimmed.match(/^func\s+([a-zA-Z0-9_]+)\s*\(/);
            if (funcMatch) {
              name = funcMatch[1];
              kind = "function";
              matched = true;
            }
          }
        }
      }
    }
    
    // Rust Parsing
    if (ext === ".rs") {
      const structMatch = trimmed.match(/^(?:pub\s+)?struct\s+([a-zA-Z0-9_]+)/);
      if (structMatch) {
        name = structMatch[1];
        kind = "struct";
        matched = true;
      } else {
        const enumMatch = trimmed.match(/^(?:pub\s+)?enum\s+([a-zA-Z0-9_]+)/);
        if (enumMatch) {
          name = enumMatch[1];
          kind = "struct";
          matched = true;
        } else {
          const traitMatch = trimmed.match(/^(?:pub\s+)?trait\s+([a-zA-Z0-9_]+)/);
          if (traitMatch) {
            name = traitMatch[1];
            kind = "interface";
            matched = true;
          } else {
            const fnMatch = trimmed.match(/^(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z0-9_]+)/);
            if (fnMatch) {
              name = fnMatch[1];
              kind = "function";
              matched = true;
            }
          }
        }
      }
    }
    
    // C++ Parsing
    if (CPP_EXTS.has(ext)) {
      const classMatch = trimmed.match(/^(?:class|struct)\s+([a-zA-Z0-9_]+)/);
      if (classMatch) {
        name = classMatch[1];
        kind = trimmed.startsWith("struct") ? "struct" : "class";
        currentClass = name;
        matched = true;
      } else {
        if (trimmed.includes("};")) {
          currentClass = null;
        }
        const fnMatch = trimmed.match(/^(?:[a-zA-Z0-9_::<>*&]+\s+)+([a-zA-Z0-9_]+(?:::[a-zA-Z0-9_]+)?)\s*\([^)]*\)\s*(?:const\s*)?{/);
        if (fnMatch) {
          const possibleName = fnMatch[1];
          const baseName = possibleName.includes("::") ? possibleName.split("::").pop() : possibleName;
          const keywords = new Set(["if", "for", "while", "switch", "catch"]);
          if (baseName && !keywords.has(baseName)) {
            name = possibleName;
            kind = (possibleName.includes("::") || currentClass !== null) ? "method" : "function";
            matched = true;
          }
        }
      }
    }

    // Java and C# Parsing
    if (ext === ".java" || ext === ".cs") {
      const openBraces = (line.match(/{/g) || []).length;
      const closeBraces = (line.match(/}/g) || []).length;
      if (classStartDepth !== null && braceDepth - closeBraces < classStartDepth) {
        currentClass = null;
        classStartDepth = null;
      }
      
      const classMatch = trimmed.match(/^(?:public|private|protected|internal|static|abstract|final|sealed|partial)*\s*(class|interface|struct|record)\s+([a-zA-Z0-9_]+)/);
      if (classMatch) {
        name = classMatch[2];
        const matchKind = classMatch[1];
        kind = matchKind === "interface" ? "interface" : matchKind === "struct" ? "struct" : "class";
        currentClass = name;
        classStartDepth = braceDepth + openBraces;
        matched = true;
      } else {
        const fnMatch = trimmed.match(/^(?:[a-zA-Z0-9_::<>*&\[\]]+\s+)+([a-zA-Z0-9_]+)\s*\([^)]*\)\s*(?:throws\s+[a-zA-Z0-9_,\s]+)?\s*{/);
        if (fnMatch) {
          const possibleName = fnMatch[1];
          const keywords = new Set(["if", "for", "while", "switch", "catch", "try", "using", "lock", "synchronized"]);
          if (possibleName && !keywords.has(possibleName)) {
            name = possibleName;
            kind = currentClass !== null ? "method" : "function";
            matched = true;
          }
        }
      }
      
      braceDepth += openBraces - closeBraces;
    }

    // Ruby Parsing
    if (ext === ".rb") {
      const classMatch = trimmed.match(/^(?:class|module)\s+([a-zA-Z0-9_::]+)/);
      if (classMatch) {
        name = classMatch[1];
        kind = trimmed.startsWith("module") ? "module" : "class";
        currentClass = name;
        matched = true;
      } else {
        const defMatch = trimmed.match(/^def\s+([a-zA-Z0-9_!?=.]+)/);
        if (defMatch) {
          name = defMatch[1];
          kind = "method";
          matched = true;
        }
      }
    }

    // Shell Parsing
    if (ext === ".sh") {
      const fnMatch = trimmed.match(/^(?:function\s+)?([a-zA-Z0-9_-]+)\s*(?:\(\s*\))?\s*{/);
      if (fnMatch) {
        name = fnMatch[1];
        kind = "function";
        matched = true;
      }
    }
    
    if (matched && name && !REJECTED_RELATION_TARGETS.has(name)) {
      const docstring = commentBuffer.length > 0 ? commentBuffer.join("\n").trim() : null;
      symbols.push({
        name,
        kind,
        line: lineNum,
        signature: signature.slice(0, 300),
        docstring
      });
      commentBuffer = [];
    } else {
      if (trimmed.length > 3 && !trimmed.startsWith("}") && !trimmed.startsWith("]")) {
        commentBuffer = [];
      }
    }
  }
  
  return symbols;
}

/**
 * The shape hash a file's descriptions should move to: set when the file's
 * content is unchanged (same size and mtime) and only the parser version moved,
 * so a parser upgrade doesn't mark every description out of date.
 */
function parserOnlyChange(previous: { hash: string; shape_hash?: string | null } | undefined, stat: fs.Stats): string | null {
  if (!previous?.shape_hash) return null;
  return previous.hash.startsWith(`${stat.size}-${stat.mtimeMs}-p`) ? previous.shape_hash : null;
}

function carryAnnotations(db: Database.Database, root: string, filePath: string, fromHash: string | null, toHash: string): void {
  if (fromHash && fromHash !== toHash) q.carryCodebaseAnnotationShape(db, root, toRel(root, filePath), fromHash, toHash);
}

function gitWorktree(dir: string): string | null {
  for (;;) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

async function discoverFiles(root: string): Promise<string[]> {
  const [tracked, untracked] = await Promise.all([
    gitSafe(["-c", "core.fsmonitor=false", "ls-files", "-z", "--stage", "--", "."], root),
    gitSafe(["-c", "core.fsmonitor=false", "ls-files", "-z", "--others", "--exclude-standard", "--", "."], root),
  ]);
  if (tracked.status !== 0 || untracked.status !== 0) {
    if (!gitWorktree(root)) return walkDir(root);
    throw new Error("Could not list source files in the Git working tree. The previous index was kept.");
  }

  const files = new Set(untracked.stdout.split("\0"));
  const submodules = new Set<string>();
  for (const entry of tracked.stdout.split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const relative = entry.slice(tab + 1);
    if (entry.startsWith("160000 ")) submodules.add(relative);
    else files.add(relative);
  }
  const candidates = [...files].filter((file) => SUPPORTED_EXTENSIONS.has(path.extname(file).toLowerCase())
    && !file.split("/").some(isIgnoredDir)).map((file) => path.join(root, file));
  for (const relative of submodules) {
    if (relative.split("/").some(isIgnoredDir)) continue;
    const dir = resolveWithinRoot(root, relative);
    if (!dir) continue;
    const stat = await fs.promises.lstat(dir).catch(() => null);
    if (stat?.isDirectory() && fs.existsSync(path.join(dir, ".git"))) {
      candidates.push(...await discoverFiles(dir));
    }
  }
  return candidates;
}

type IndexOptions = { force?: boolean; onProgress?: (progress: CodebaseIndexProgress) => void };

const indexWrites = new WeakMap<Database.Database, Promise<void>>();

// Overlapping roots can share file rows and symbol relations.
async function queueIndexWrite<T>(db: Database.Database, run: () => Promise<T>): Promise<T> {
  const result = (indexWrites.get(db) ?? Promise.resolve()).then(run);
  const tail = result.then(() => {}, () => {});
  indexWrites.set(db, tail);
  try {
    return await result;
  } finally {
    if (indexWrites.get(db) === tail) indexWrites.delete(db);
  }
}

export function indexCodebase(db: Database.Database, rootPath: string, opts: IndexOptions = {}): Promise<void> {
  const root = path.resolve(rootPath);
  return queueIndexWrite(db, async () => {
    await scanCodebase(db, root, opts);
    clearCodebaseMapCache(root);
  });
}

async function scanCodebase(db: Database.Database, absoluteRoot: string, opts: IndexOptions): Promise<void> {
  
  // 1. Walk files
  opts.onProgress?.({ phase: "discovering" });
  const files = await discoverFiles(absoluteRoot);
  const filePathsSet = new Set(files);
  const realRoot = files.length > 0 ? await fs.promises.realpath(absoluteRoot) : absoluteRoot;
  
  // The parent overview includes nested indexes, so reconcile those paths too.
  const dbFiles = q.getCodebaseFilesByRoot(db, absoluteRoot, true);
  const previous = new Map(dbFiles.map((file) => [file.file_path, file]));
  db.transaction(() => {
    for (const file of dbFiles) {
      if (!filePathsSet.has(file.file_path)) q.deleteCodebaseFile(db, file.id);
    }
  })();

  const filesToScan: string[] = [];
  
  const saveFileSymbolsTx = db.transaction((filePath: string, hash: string, symbols: ExtractedSymbol[], mapData: ReturnType<typeof fileMapData>, carryFrom: string | null) => {
    const { id: fileId } = q.upsertCodebaseFile(db, {
      id: newId(), rootPath: absoluteRoot, filePath, hash,
    });
    q.clearCodebaseFileData(db, fileId);
    for (const sym of symbols) {
      q.insertCodebaseSymbol(db, {
        id: newId(),
        fileId,
        name: sym.name,
        kind: sym.kind,
        line: sym.line,
        signature: sym.signature,
        docstring: sym.docstring
      });
    }
    q.setCodebaseFileMapData(db, fileId, mapData);
    carryAnnotations(db, absoluteRoot, filePath, carryFrom, mapData.shapeHash);
  });
  
  // 3. Process each file on disk
  let nextUpdate = 0;
  for (const [completed, filePath] of files.entries()) {
    if (opts.onProgress && Date.now() >= nextUpdate) {
      opts.onProgress({ phase: "indexing", completed, total: files.length });
      nextUpdate = Date.now() + 100;
    }
    let stat: fs.Stats;
    let realFile: string;
    try {
      stat = await fs.promises.lstat(filePath);
      realFile = await fs.promises.realpath(filePath);
    } catch (error) {
      const missing = previous.get(filePath);
      const code = (error as NodeJS.ErrnoException).code;
      if (missing && (code === "ENOENT" || code === "ENOTDIR")) q.deleteCodebaseFile(db, missing.id);
      continue;
    }
    // Git can list a tracked path whose working-tree parent became a symlink.
    if (!stat.isFile() || realFile !== path.resolve(realRoot, path.relative(absoluteRoot, filePath))
      || isGeneratedOrMinifiedSource(realFile)) {
      const removed = previous.get(filePath);
      if (removed) q.deleteCodebaseFile(db, removed.id);
      continue;
    }
    
    const hash = `${stat.size}-${stat.mtimeMs}-p${PARSER_VERSION}`;
    const dbFile = previous.get(filePath);
    
    if (opts.force || dbFile?.hash !== hash) {
      try {
        const content = await fs.promises.readFile(filePath, "utf-8");
        const ext = path.extname(filePath).toLowerCase();
        const symbols = parseFileContent(content, ext);
        saveFileSymbolsTx(filePath, hash, symbols, fileMapData(content, ext, symbols, toRel(absoluteRoot, filePath)), parserOnlyChange(previous.get(filePath), stat));
        filesToScan.push(filePath);
      } catch (err) {
        console.error(`[codebase-indexer] Failed to index file ${filePath}:`, err);
      }
    }

    // Yield to the event loop after every single file to guarantee Electron responsiveness
    await new Promise(resolve => setImmediate(resolve));
  }
  
  opts.onProgress?.({ phase: "linking" });
  // 4. Resolve Relations (Call Graph)
  const knownSymbolNames = new Set(q.getCodebaseSymbolNames(db, absoluteRoot));

  const saveFileRelationsTx = db.transaction((relations: Array<{ sourceId: string; targetName: string }>) => {
    for (const rel of relations) {
      q.insertCodebaseRelation(db, {
        sourceId: rel.sourceId,
        targetName: rel.targetName,
        type: "calls"
      });
    }
  });
  
  for (const filePath of filesToScan) {
    const dbFile = q.getCodebaseFileByPath(db, filePath);
    if (dbFile?.root_path !== absoluteRoot) continue;
    
    const fileSymbols = q.getCodebaseFileSymbols(db, filePath);
    if (fileSymbols.length === 0) continue;
    
    let content: string;
    try {
      content = await fs.promises.readFile(filePath, "utf-8");
    } catch {
      continue;
    }
    
    const lines = content.split(/\r?\n/);
    const fileRelations: Array<{ sourceId: string; targetName: string }> = [];
    
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const line = lines[i];
      
      let enclosingSymbol: typeof fileSymbols[0] | null = null;
      for (const sym of fileSymbols) {
        if (sym.line <= lineNum) {
          if (!enclosingSymbol || sym.line > enclosingSymbol.line) {
            enclosingSymbol = sym;
          }
        }
      }
      
      if (!enclosingSymbol) continue;

      // Only treat a name as a CALL/reference when it's actually invoked —
      // i.e. followed by `(` (optionally with whitespace). This excludes bare
      // variables, property values, type annotations and stray identifiers
      // that merely happen to share a name with a symbol (which previously
      // exploded the graph with false edges — e.g. `.status`, `row`, `p`, or
      // the vitest global `it`). We still guard against keywords and require a
      // known symbol name that isn't the enclosing symbol itself.
      const callRe = /([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
      let m: RegExpExecArray | null;
      while ((m = callRe.exec(line)) !== null) {
        const token = m[1];
        if (token.length < 3) continue; // skip 1–2 char names (p, b, ts, on…)
        if (REJECTED_RELATION_TARGETS.has(token)) continue;
        if (knownSymbolNames.has(token) && token !== enclosingSymbol.name) {
          fileRelations.push({
            sourceId: enclosingSymbol.id,
            targetName: token,
          });
        }
      }
    }
    
    if (fileRelations.length > 0) {
      try {
        saveFileRelationsTx(fileRelations);
      } catch (err) {
        console.error(`[codebase-indexer] Failed to save relations for ${filePath}:`, err);
      }
    }
    
    // Yield to the event loop after every single relation file scanned
    await new Promise(resolve => setImmediate(resolve));
  }
}

/** Extract this file's outgoing relations (call syntax → known symbol names). */
function extractFileRelations(
  content: string,
  fileSymbols: Array<{ id: string; name: string; line: number }>,
  knownSymbolNames: Set<string>,
): Array<{ sourceId: string; targetName: string }> {
  const lines = content.split(/\r?\n/);
  const out: Array<{ sourceId: string; targetName: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    let enclosing: { id: string; name: string; line: number } | null = null;
    for (const sym of fileSymbols) {
      if (sym.line <= lineNum && (!enclosing || sym.line > enclosing.line)) enclosing = sym;
    }
    if (!enclosing) continue;
    const callRe = /([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = callRe.exec(lines[i])) !== null) {
      const token = m[1];
      if (token.length < 3) continue;
      if (REJECTED_RELATION_TARGETS.has(token)) continue;
      if (knownSymbolNames.has(token) && token !== enclosing.name) {
        out.push({ sourceId: enclosing.id, targetName: token });
      }
    }
  }
  return out;
}

/**
 * Incrementally re-index a SINGLE file (used by the debounced auto-reindex on
 * save/change). Re-parses the file's symbols and its outgoing relations without
 * re-walking the whole tree — cheap enough to run on every save. Skipped for
 * ignored/generated files and unsupported extensions. Returns true if the file
 * was (re)indexed.
 */
export function reindexFile(db: Database.Database, rootPath: string, filePath: string): Promise<boolean> {
  const root = path.resolve(rootPath);
  const file = path.resolve(filePath);
  if (resolveWithinRoot(root, file) === null) return Promise.resolve(false);
  return queueIndexWrite(db, () => {
    const owner = q.getCodebaseFileByPath(db, file)?.root_path ?? root;
    return scanFile(db, owner, file);
  });
}

async function scanFile(db: Database.Database, absoluteRoot: string, absFile: string): Promise<boolean> {
  const ext = path.extname(absFile).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(ext)) return false;

  const relative = path.relative(absoluteRoot, absFile);
  if (resolveWithinRoot(absoluteRoot, relative) === null) return false;
  const existing = q.getCodebaseFileByPath(db, absFile);
  if (existing && existing.root_path !== absoluteRoot) return false;

  let stat: fs.Stats;
  try {
    stat = await fs.promises.lstat(absFile);
    const realRoot = await fs.promises.realpath(absoluteRoot);
    const realFile = await fs.promises.realpath(absFile);
    if (!stat.isFile() || realFile !== path.resolve(realRoot, relative)) {
      if (existing) q.deleteCodebaseFile(db, existing.id);
      return false;
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (existing && (code === "ENOENT" || code === "ENOTDIR")) q.deleteCodebaseFile(db, existing.id);
    return false;
  }

  const gitRoot = gitWorktree(path.dirname(absFile));
  const ignoreResult = gitRoot
    ? await gitSafe(["-c", "core.fsmonitor=false", "check-ignore", "-q", "--", `./${toRel(gitRoot, absFile)}`], gitRoot)
    : null;
  if (ignoreResult && ignoreResult.status !== 0 && ignoreResult.status !== 1) return false;
  const ignored = relative.split(path.sep).some(isIgnoredDir) || ignoreResult?.status === 0;
  if (ignored || isGeneratedOrMinifiedSource(absFile)) {
    if (existing) q.deleteCodebaseFile(db, existing.id);
    return false;
  }

  let content: string;
  try {
    content = await fs.promises.readFile(absFile, "utf-8");
  } catch {
    return false;
  }

  const symbols = parseFileContent(content, ext);
  const hash = `${stat.size}-${stat.mtimeMs}-p${PARSER_VERSION}`;
  const mapData = fileMapData(content, ext, symbols, toRel(absoluteRoot, absFile));
  const carryFrom = existing?.root_path === absoluteRoot ? parserOnlyChange(existing, stat) : null;

  db.transaction(() => {
    const { id: fileId } = q.upsertCodebaseFile(db, { id: newId(), rootPath: absoluteRoot, filePath: absFile, hash });
    q.clearCodebaseFileData(db, fileId); // clears this file's symbols (+ cascades its relations)
    for (const sym of symbols) {
      q.insertCodebaseSymbol(db, {
        id: newId(), fileId, name: sym.name, kind: sym.kind,
        line: sym.line, signature: sym.signature, docstring: sym.docstring,
      });
    }
    q.setCodebaseFileMapData(db, fileId, mapData);
    carryAnnotations(db, absoluteRoot, absFile, carryFrom, mapData.shapeHash);
  })();

  // Recompute this file's outgoing relations against all known symbol names in
  // the root (so new calls to symbols elsewhere are captured).
  const allNames = new Set(
    (db.prepare(`
      SELECT DISTINCT s.name FROM codebase_symbols s
      JOIN codebase_files f ON s.file_id = f.id WHERE f.root_path = ?
    `).all(absoluteRoot) as Array<{ name: string }>).map((r) => r.name),
  );
  const fileSymbols = q.getCodebaseFileSymbols(db, absFile).map((s) => ({ id: s.id, name: s.name, line: s.line }));
  const relations = extractFileRelations(content, fileSymbols, allNames);
  if (relations.length > 0) {
    db.transaction(() => {
      for (const rel of relations) {
        q.insertCodebaseRelation(db, { sourceId: rel.sourceId, targetName: rel.targetName, type: "calls" });
      }
    })();
  }
  return true;
}
