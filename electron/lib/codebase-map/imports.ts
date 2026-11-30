/**
 * Import extraction and resolution for the codebase map
 * (docs/plans/codebase-map.md). Specifiers come from the syntax tree where a
 * Lezer grammar covers the language (`syntax.ts`), else from the pattern
 * matching below (Ruby, and any file the parser gives up on). They resolve to
 * files in the index, so the map's links come from what a file actually
 * imports rather than from call names that happen to match.
 *
 * `extractImports` runs at index time and stores raw specifiers. Resolution runs
 * when the map is built (it needs the whole file set and the tsconfig aliases),
 * so reindexing one file never needs the rest of the tree.
 */

import * as path from "path";
import { builtinModules } from "module";
import { addPythonFrom, analyzeSource, expandRustUse, PY_CANDIDATE } from "./syntax";

import { buildCppIndex, CPP_ANGLED, CPP_EXTS, isGeneratedCppHeader, UNREAL_DEPENDENCY, unrealModuleName } from "./cpp";

import { withoutLuaComments, withoutSwiftComments } from "./script-comments";
import { workspaceTargets, type WorkspacePackage } from "./workspace-packages";

export { expandRustUse };

const MAX_SPECIFIERS = 500;

const NODE_BUILTINS = new Set(builtinModules);

/** Python standard-library modules common enough to keep out of a part's packages. */
const PY_STDLIB = new Set([
  "abc", "argparse", "asyncio", "base64", "collections", "concurrent", "contextlib", "copy", "csv", "dataclasses",
  "datetime", "decimal", "enum", "functools", "glob", "hashlib", "heapq", "http", "importlib", "inspect", "io",
  "itertools", "json", "logging", "math", "multiprocessing", "operator", "os", "pathlib", "pickle", "platform",
  "queue", "random", "re", "shutil", "signal", "socket", "sqlite3", "string", "struct", "subprocess", "sys",
  "tempfile", "textwrap", "threading", "time", "traceback", "types", "typing", "unittest", "urllib", "uuid",
  "warnings", "weakref", "xml", "zipfile", "__future__",
]);

const RUST_STD = new Set(["std", "core", "alloc", "self", "super", "crate"]);

const JS_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);

/** The language family that decides how a file's imports are read and resolved. */
export function importLanguage(ext: string): "js" | "py" | "go" | "rs" | "c" | "rb" | "java" | "swift" | "lua" | "html" | "css" | null {
  const e = ext.toLowerCase();
  if (JS_EXTS.has(e)) return "js";
  if (e === ".py") return "py";
  if (e === ".go") return "go";
  if (e === ".rs") return "rs";
  if (CPP_EXTS.has(e)) return "c";
  if (e === ".rb") return "rb";
  if (e === ".java") return "java";
  if (e === ".swift") return "swift";
  if (e === ".lua") return "lua";
  if (e === ".html" || e === ".htm") return "html";
  if (e === ".css") return "css";
  return null;
}

function pushAll(out: Set<string>, re: RegExp, text: string, group = 1): void {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null && out.size < MAX_SPECIFIERS) {
    const spec = m[group]?.trim();
    if (spec) out.add(spec);
  }
}

/** Drop block comments and whole-line `//` comments so commented-out imports don't count. */
function stripCComments(content: string): string {
  return content
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/\r?\n/)
    .filter((l) => !l.trimStart().startsWith("//"))
    .join("\n");
}

/**
 * Python source as logical lines, comments dropped: a parenthesised import
 * list or a backslash continuation becomes one line.
 */
function pythonLogicalLines(content: string): string[] {
  const out: string[] = [];
  let pending: string | null = null;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (pending != null) {
      pending += ` ${line.replace(/\\$/, "")}`;
      if (line.includes(")") || (!pending.includes("(") && !line.endsWith("\\"))) { out.push(pending); pending = null; }
      continue;
    }
    if (/^from\s+\S+\s+import\s*\(/.test(line) && !line.includes(")")) { pending = line; continue; }
    if (/^(?:from|import)\s/.test(line) && line.endsWith("\\")) { pending = line.slice(0, -1); continue; }
    out.push(line);
  }
  if (pending != null) out.push(pending);
  return out;
}

/** Raw import specifiers in a file, deduplicated, in source order. */
export function extractImports(content: string, ext: string, file?: string): string[] {
  if (file && unrealModuleName(file)) {
    const out = new Set<string>();
    const rules = stripCComments(content).replace(/\/\/[^\n]*/g, "");
    const declarations = /\b(?:Public|Private)DependencyModuleNames\s*\.\s*(?:Add|AddRange)\s*\(\s*("(?:\w+)"|new\s*(?:string\s*)?\[\s*\]\s*\{[\s\w",]+\})\s*\)/g;
    for (const declaration of rules.matchAll(declarations)) {
      for (const name of declaration[1].matchAll(/"([A-Za-z_][\w]*)"/g)) {
        if (out.size >= MAX_SPECIFIERS) return [...out];
        out.add(UNREAL_DEPENDENCY + name[1]);
      }
    }
    return [...out];
  }
  const lang = importLanguage(ext);
  if (!lang) return [];
  const tree = analyzeSource(content, ext);
  if (tree) return tree.imports;
  return scanImports(content, lang);
}

/** The line-scanner fallback for `extractImports`. */
export function scanImports(content: string, lang: NonNullable<ReturnType<typeof importLanguage>>): string[] {
  const out = new Set<string>();

  switch (lang) {
    case "js": {
      const text = stripCComments(content);
      // import x from "a"; import { a,\n b } from "a"; import "a"; export * from "a"; import type …
      pushAll(out, /(?:^|[^.\w$])(?:import|export)\s+(?:type\s+)?(?:[\w*${}\s,]+?\s+from\s*)?["']([^"'\n]+)["']/g, text);
      pushAll(out, /(?:^|[^.\w$])require\s*\(\s*["']([^"'\n]+)["']\s*\)/g, text);
      pushAll(out, /(?:^|[^.\w$])import\s*\(\s*["']([^"'\n]+)["']\s*\)/g, text);
      // Workers and assets loaded by URL: new Worker(new URL("./worker.ts", import.meta.url)).
      pushAll(out, /\bnew\s+URL\s*\(\s*["'](\.{1,2}\/[^"'\n]+)["']\s*,\s*import\.meta\.url/g, text);
      break;
    }
    case "py": {
      for (const line of pythonLogicalLines(content)) {
        const from = line.match(/^from\s+(\.*[\w.]*)\s+import\s+\(?([\w\s,*]+)\)?/);
        if (from) {
          addPythonFrom(out, from[1], from[2].split(",").map((name) => name.trim().split(/\s+as\s+/)[0] ?? ""));
          continue;
        }
        const imp = line.match(/^import\s+([\w.\s,]+)$/);
        if (imp) {
          for (const part of imp[1].split(",")) {
            const n = part.trim().split(/\s+as\s+/)[0]?.trim();
            if (n) out.add(n);
          }
        }
        if (out.size >= MAX_SPECIFIERS) break;
      }
      break;
    }
    case "go": {
      const text = stripCComments(content);
      const blockRe = /\bimport\s*\(([\s\S]*?)\)/g;
      let b: RegExpExecArray | null;
      while ((b = blockRe.exec(text)) !== null) pushAll(out, /["`]([^"`\n]+)["`]/g, b[1]);
      pushAll(out, /\bimport\s+(?:[\w.]+\s+)?["`]([^"`\n]+)["`]/g, text);
      break;
    }
    case "rs": {
      const text = stripCComments(content);
      pushAll(out, /^\s*(?:pub(?:\([\w\s]+\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/gm, text);
      // Prefix the `mod` specifiers so the resolver can tell them from `use` paths.
      const mods = [...out].map((m) => `mod:${m}`);
      out.clear();
      for (const m of mods) out.add(m);
      const useRe = /^\s*(?:pub(?:\([\w\s]+\))?\s+)?use\s+([^;]+);/gm;
      let u: RegExpExecArray | null;
      while ((u = useRe.exec(text)) !== null && out.size < MAX_SPECIFIERS) {
        for (const p of expandRustUse(u[1])) if (out.size < MAX_SPECIFIERS) out.add(p);
      }
      break;
    }
    case "c":
      const text = stripCComments(content);
      pushAll(out, /^[ \t]*#[ \t]*include[ \t]*"([^"\n]+)"/gm, text);
      for (const include of text.matchAll(/^[ \t]*#[ \t]*include[ \t]*<([^>\n]+)>/gm)) {
        if (out.size >= MAX_SPECIFIERS) break;
        out.add(CPP_ANGLED + include[1].trim());
      }
      break;
    case "rb":
      pushAll(out, /^\s*require_relative\s*\(?\s*["']([^"'\n]+)["']/gm, content);
      break;
    case "swift":
      pushAll(out, /^\s*(?:@[\w]+\s+)*(?:(?:public|internal|package|private|fileprivate)\s+)?import\s+(?:(?:typealias|struct|class|enum|protocol|let|var|func)\s+)?([A-Za-z_]\w*)/gm, withoutSwiftComments(content));
      break;
    case "lua": {
      // Skip string tokens so text containing a require is not a dependency.
      const tokens = /\[(=*)\[[\s\S]*?\]\1\]|(?<![.\w:])require\s*(?:\(\s*)?(?:"([\w./-]+)"|'([\w./-]+)')|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;
      for (const token of withoutLuaComments(content).matchAll(tokens)) {
        const specifier = token[2] ?? token[3];
        if (specifier) out.add(specifier);
        if (out.size >= MAX_SPECIFIERS) break;
      }
      break;
    }
    case "html": {
      const tags = /<!--[\s\S]*?-->|<(script|style)\b((?:"[^"]*"|'[^']*'|[^'">])*)>[\s\S]*?<\/\1\s*>|<(link)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
      for (const tag of content.matchAll(tags)) {
        const name = (tag[1] ?? tag[3])?.toLowerCase();
        if (name !== "script" && name !== "link") continue;
        const attrs = new Map<string, string>();
        for (const attr of (tag[2] ?? tag[4]).matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g)) {
          const name = attr[1].toLowerCase();
          if (!attrs.has(name)) attrs.set(name, attr[2] ?? attr[3] ?? attr[4] ?? "");
        }
        const stylesheet = attrs.get("rel")?.toLowerCase().split(/\s+/).includes("stylesheet");
        const specifier = name === "script" ? attrs.get("src") : stylesheet ? attrs.get("href") : null;
        if (specifier?.trim()) out.add(specifier.trim());
        if (out.size >= MAX_SPECIFIERS) break;
      }
      break;
    }
    case "css":
      pushAll(out, /@import\s+(?:url\(\s*)?["']([^"']+)["']/gi, content.replace(/\/\*[\s\S]*?\*\//g, ""));
      pushAll(out, /@import\s+url\(\s*([^\s"')]+)\s*\)/gi, content.replace(/\/\*[\s\S]*?\*\//g, ""));
      break;
    case "java": {
      const re = /^\s*import\s+(?:static\s+)?([\w.]+)\s*;/gm;
      let m: RegExpExecArray | null;
      while ((m = re.exec(content)) !== null && out.size < MAX_SPECIFIERS) out.add(`java:${m[1]}`);
      break;
    }
  }
  return [...out];
}

// ── Resolution ───────────────────────────────────────────────────────────────

/** `compilerOptions.paths` and `baseUrl` from one tsconfig, relative to the map root. */
export interface TsAliases {
  /** Folder that `paths` targets are relative to (baseUrl, else the tsconfig's folder). Root-relative, posix, "" for the root. */
  baseDir: string;
  /** Set when the tsconfig has a `baseUrl`, so bare specifiers can resolve under it. */
  hasBaseUrl: boolean;
  paths: Array<{ pattern: string; targets: string[] }>;
}

export interface ResolveContext {
  /** Every indexed file, root-relative, posix. */
  files: ReadonlySet<string>;
  /** Root-relative folder → files directly in it. */
  dirFiles: ReadonlyMap<string, string[]>;
  /** The tsconfig aliases that apply to a file, or null. */
  tsAliasesFor(fileRel: string): TsAliases | null;
  /** Go modules found in the tree: module path → the folder holding its go.mod. */
  goModules: ReadonlyArray<{ module: string; dir: string }>;
  /** Java files keyed by their path without extension (`com/acme/Foo`), for suffix lookup. */
  javaIndex: ReadonlyMap<string, string>;
  cpp?: ReturnType<typeof buildCppIndex>;
  workspacePackages?: ReadonlyMap<string, WorkspacePackage | null>;
  swiftModules?: ReadonlyMap<string, string | null>;
}

export interface Resolved {
  /** Files in the index the import points at. */
  files: string[];
  /** Package name when it points outside the tree. */
  external?: string;
}

const NONE: Resolved = { files: [] };

function norm(p: string): string | null {
  const n = path.posix.normalize(p).replace(/^\.\//, "");
  if (n === ".." || n.startsWith("../") || path.posix.isAbsolute(n)) return null;
  return n === "." ? "" : n;
}

function join(dir: string, rel: string): string | null {
  return norm(dir ? `${dir}/${rel}` : rel);
}

const TS_TRY_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".d.ts"];

function tryJsFile(candidate: string | null, files: ReadonlySet<string>): string | null {
  if (candidate == null) return null;
  if (files.has(candidate)) return candidate;
  // ESM TypeScript imports name the emitted `.js`.
  const swapped = candidate.match(/^(.*)\.(mjs|cjs|js|jsx)$/);
  if (swapped) {
    const ext = swapped[2];
    const alternatives = ext === "mjs" ? [".mts"] : ext === "cjs" ? [".cts"] : [".ts", ".tsx", ".mts"];
    for (const replacement of alternatives) if (files.has(swapped[1] + replacement)) return swapped[1] + replacement;
  }
  for (const e of TS_TRY_EXTS) if (files.has(candidate + e)) return candidate + e;
  for (const e of TS_TRY_EXTS) if (files.has(`${candidate}/index${e}`)) return `${candidate}/index${e}`;
  return null;
}

function packageName(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function resolveJs(fromRel: string, spec: string, ctx: ResolveContext): Resolved {
  const fromDir = path.posix.dirname(fromRel) === "." ? "" : path.posix.dirname(fromRel);
  if (spec.startsWith(".")) {
    const hit = tryJsFile(join(fromDir, spec), ctx.files);
    return hit ? { files: [hit] } : NONE;
  }
  if (spec.startsWith("node:") || NODE_BUILTINS.has(spec) || NODE_BUILTINS.has(spec.split("/")[0])) return NONE;
  const aliases = ctx.tsAliasesFor(fromRel);
  if (aliases) {
    for (const { pattern, targets } of aliases.paths) {
      const star = pattern.indexOf("*");
      let captured: string | null = null;
      if (star === -1) captured = pattern === spec ? "" : null;
      else {
        const pre = pattern.slice(0, star), post = pattern.slice(star + 1);
        if (spec.startsWith(pre) && spec.endsWith(post) && spec.length >= pre.length + post.length) {
          captured = spec.slice(pre.length, spec.length - post.length);
        }
      }
      if (captured == null) continue;
      for (const t of targets) {
        const hit = tryJsFile(join(aliases.baseDir, t.replace("*", captured)), ctx.files);
        if (hit) return { files: [hit] };
      }
      // An alias matched but nothing exists: it's ours, not a package.
      return NONE;
    }
    if (aliases.hasBaseUrl) {
      const hit = tryJsFile(join(aliases.baseDir, spec), ctx.files);
      if (hit) return { files: [hit] };
    }
  }
  if (/^[@~#]\//.test(spec) || spec.startsWith("#")) return NONE;
  const name = packageName(spec);
  const pkg = ctx.workspacePackages?.get(name);
  if (pkg) {
    const targets = workspaceTargets(pkg, spec.slice(name.length + 1));
    for (const target of targets) {
      const relative = norm(target);
      if (relative == null) continue;
      const file = tryJsFile(join(pkg.dir, relative), ctx.files);
      if (file) return { files: [file] };
    }
    return NONE;
  }
  return { files: [], external: name };
}

function resolvePy(fromRel: string, spec: string, ctx: ResolveContext): Resolved {
  if (spec.startsWith(PY_CANDIDATE)) {
    // A name imported from a module: a submodule file, or just a symbol (never a package of its own).
    const r = resolvePy(fromRel, spec.slice(PY_CANDIDATE.length), ctx);
    return r.files.length ? { files: r.files } : NONE;
  }
  const tryModule = (baseDir: string, dotted: string): string | null => {
    const rel = dotted.split(".").filter(Boolean).join("/");
    if (!rel) {
      const init = join(baseDir, "__init__.py");
      return init && ctx.files.has(init) ? init : null;
    }
    for (const c of [`${rel}.py`, `${rel}/__init__.py`]) {
      const p = join(baseDir, c);
      if (p && ctx.files.has(p)) return p;
    }
    return null;
  };
  const fromDir = path.posix.dirname(fromRel) === "." ? "" : path.posix.dirname(fromRel);
  const dots = spec.match(/^\.+/)?.[0].length ?? 0;
  if (dots > 0) {
    let base: string | null = fromDir;
    for (let i = 1; i < dots && base != null; i++) base = base ? norm(`${base}/..`) : null;
    if (base == null) return NONE;
    const hit = tryModule(base, spec.slice(dots));
    return hit ? { files: [hit] } : NONE;
  }
  for (const base of ["", "src", fromDir]) {
    const hit = tryModule(base, spec);
    if (hit) return { files: [hit] };
  }
  const top = spec.split(".")[0];
  return PY_STDLIB.has(top) ? NONE : { files: [], external: top };
}

function resolveGo(spec: string, ctx: ResolveContext): Resolved {
  for (const { module, dir } of ctx.goModules) {
    if (spec !== module && !spec.startsWith(`${module}/`)) continue;
    const sub = spec === module ? "" : spec.slice(module.length + 1);
    const pkgDir = join(dir, sub) ?? "";
    const files = (ctx.dirFiles.get(pkgDir) ?? []).filter((f) => f.endsWith(".go") && !f.endsWith("_test.go"));
    return { files };
  }
  const first = spec.split("/")[0];
  if (!first.includes(".")) return NONE; // standard library
  return { files: [], external: spec.split("/").slice(0, 3).join("/") };
}

function resolveRust(fromRel: string, spec: string, ctx: ResolveContext): Resolved {
  const fromDir = path.posix.dirname(fromRel) === "." ? "" : path.posix.dirname(fromRel);
  const base = path.posix.basename(fromRel);
  if (spec.startsWith("mod:")) {
    const name = spec.slice(4);
    const modDir = ["main.rs", "lib.rs", "mod.rs"].includes(base) ? fromDir : join(fromDir, base.replace(/\.rs$/, "")) ?? "";
    for (const c of [`${name}.rs`, `${name}/mod.rs`]) {
      const p = join(modDir, c);
      if (p && ctx.files.has(p)) return { files: [p] };
    }
    return NONE;
  }
  const segs = spec.split("::").filter(Boolean);
  if (segs[0] === "crate") {
    // The crate root is the closest folder above the file that holds lib.rs or main.rs.
    let dir: string | null = fromDir;
    let crateDir: string | null = null;
    while (dir != null) {
      if (ctx.files.has(join(dir, "lib.rs") ?? "") || ctx.files.has(join(dir, "main.rs") ?? "")) { crateDir = dir; break; }
      dir = dir ? (path.posix.dirname(dir) === "." ? "" : path.posix.dirname(dir)) : null;
    }
    if (crateDir == null) return NONE;
    for (let n = segs.length - 1; n >= 1; n--) {
      const rel = segs.slice(1, n + 1).join("/");
      for (const c of [`${rel}.rs`, `${rel}/mod.rs`]) {
        const p = join(crateDir, c);
        if (p && ctx.files.has(p)) return { files: [p] };
      }
    }
    return NONE;
  }
  return RUST_STD.has(segs[0]) ? NONE : { files: [], external: segs[0] };
}

function resolveC(fromRel: string, spec: string, ctx: ResolveContext): Resolved {
  const angled = spec.startsWith(CPP_ANGLED);
  const include = (angled ? spec.slice(CPP_ANGLED.length) : spec).replace(/\\/g, "/");
  if (path.posix.isAbsolute(include) || /^[A-Za-z]:/.test(include) || isGeneratedCppHeader(include)) return NONE;
  const fromDir = path.posix.dirname(fromRel);
  const moduleDir = ctx.cpp?.moduleFor(fromRel);
  const local = [...(angled ? [] : [fromDir]), ...(moduleDir ? [`${moduleDir}/Private`, `${moduleDir}/Public`, `${moduleDir}/Classes`, moduleDir] : [])];
  for (const base of [...local, "", "include", "src"]) {
    const file = join(base, include);
    if (file && ctx.files.has(file)) return { files: [file] };
  }
  const normalized = norm(include);
  const candidates = normalized ? ctx.cpp?.includes.get(normalized) ?? [] : [];
  if (moduleDir && ctx.cpp && candidates.length > 1) {
    const { dependencies, moduleFor } = ctx.cpp;
    const declared = dependencies.get(moduleDir);
    const matching = candidates.filter((file) => {
      const dir = moduleFor(file);
      return dir && declared?.has(path.posix.basename(dir));
    });
    if (matching.length === 1) return { files: matching };
  }
  return candidates.length === 1 ? { files: candidates } : NONE;
}

function resolveRuby(fromRel: string, spec: string, ctx: ResolveContext): Resolved {
  const fromDir = path.posix.dirname(fromRel) === "." ? "" : path.posix.dirname(fromRel);
  const p = join(fromDir, spec.endsWith(".rb") ? spec : `${spec}.rb`);
  return p && ctx.files.has(p) ? { files: [p] } : NONE;
}

function resolveJava(spec: string, ctx: ResolveContext): Resolved {
  const dotted = spec.slice("java:".length);
  if (dotted.endsWith(".*")) return NONE;
  const parts = dotted.split(".");
  // `import static a.b.C.method` names a member: try the longest path that is a file.
  for (let n = parts.length; n >= 2; n--) {
    const hit = ctx.javaIndex.get(parts.slice(0, n).join("/"));
    if (hit) return { files: [hit] };
  }
  return NONE;
}

function resolveLua(fromRel: string, spec: string, ctx: ResolveContext): Resolved {
  const modulePath = spec.endsWith(".lua") ? spec.slice(0, -4) : spec.replace(/\./g, "/");
  for (const base of [path.posix.dirname(fromRel), "", "frontend", "common"]) {
    for (const filename of [`${modulePath}.lua`, `${modulePath}/init.lua`]) {
      const file = join(base, filename);
      if (file && ctx.files.has(file)) return { files: [file] };
    }
  }
  return NONE;
}

function resolveWeb(fromRel: string, spec: string, ctx: ResolveContext): Resolved {
  if (/^(?:[A-Za-z][A-Za-z\d+.-]*:|\/\/|#)/.test(spec)) return NONE;
  let resource: string;
  try { resource = decodeURIComponent(spec.split(/[?#]/, 1)[0]); }
  catch { return NONE; }
  if (!resource || resource.includes("\\")) return NONE;
  const file = resource.startsWith("/") ? norm(resource.slice(1)) : join(path.posix.dirname(fromRel), resource);
  return file && ctx.files.has(file) ? { files: [file] } : NONE;
}

/** Use only an unambiguous, named target entry as the module's file anchor. */
export function buildSwiftIndex(files: Iterable<string>): Map<string, string | null> {
  const modules = new Map<string, string | null>();
  for (const file of files) {
    const entry = file.match(/(?:^|\/)Sources\/([^/]+)\/\1\.swift$/);
    if (entry) modules.set(entry[1], modules.has(entry[1]) ? null : file);
  }
  return modules;
}

/** Resolve one stored specifier from `fromRel` to files in the index (or a package name). */
export function resolveImport(fromRel: string, spec: string, ctx: ResolveContext): Resolved {
  if (spec.startsWith(UNREAL_DEPENDENCY) && unrealModuleName(fromRel)) {
    const name = spec.slice(UNREAL_DEPENDENCY.length);
    const rules = ctx.cpp?.rules.get(name);
    return rules ? { files: [rules] } : ctx.cpp?.rules.has(name) ? NONE : { files: [], external: name };
  }
  switch (importLanguage(path.posix.extname(fromRel))) {
    case "js": return resolveJs(fromRel, spec, ctx);
    case "py": return resolvePy(fromRel, spec, ctx);
    case "go": return resolveGo(spec, ctx);
    case "rs": return resolveRust(fromRel, spec, ctx);
    case "c": return resolveC(fromRel, spec, ctx);
    case "rb": return resolveRuby(fromRel, spec, ctx);
    case "java": return resolveJava(spec, ctx);
    case "lua": return resolveLua(fromRel, spec, ctx);
    case "swift": {
      const file = ctx.swiftModules?.get(spec);
      return file ? { files: [file] } : { files: [], external: spec };
    }
    case "html": case "css": return resolveWeb(fromRel, spec, ctx);
    default: return NONE;
  }
}

/** Index of java files by path without extension, keyed by every suffix that starts at a folder boundary. */
export function buildJavaIndex(files: Iterable<string>): Map<string, string> {
  const index = new Map<string, string>();
  for (const f of files) {
    if (!f.endsWith(".java")) continue;
    const segs = f.slice(0, -".java".length).split("/");
    for (let i = 0; i < segs.length; i++) {
      const key = segs.slice(i).join("/");
      if (!index.has(key)) index.set(key, f);
    }
  }
  return index;
}

/** Parse tsconfig/jsconfig text (JSON with comments and trailing commas). */
export function parseJsonc(text: string): unknown {
  let out = "";
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], next = text[i + 1];
    if (inStr) {
      out += ch;
      if (ch === "\\") { out += next ?? ""; i++; }
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; out += ch; continue; }
    if (ch === "/" && next === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue; }
    if (ch === "/" && next === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i++; continue; }
    out += ch;
  }
  return JSON.parse(out.replace(/,\s*([}\]])/g, "$1"));
}

/**
 * Aliases from a parsed tsconfig living in `configDirRel`. `extendsAliases` is
 * what the config it extends defines, used when this one sets no `paths`.
 */
export function tsAliasesFrom(config: unknown, configDirRel: string, extendsAliases: TsAliases | null): TsAliases | null {
  const opts = (config as { compilerOptions?: { baseUrl?: unknown; paths?: unknown } } | null)?.compilerOptions;
  const baseUrl = typeof opts?.baseUrl === "string" ? opts.baseUrl : null;
  const rawPaths = opts?.paths && typeof opts.paths === "object" ? opts.paths as Record<string, unknown> : null;
  if (!baseUrl && !rawPaths) return extendsAliases;
  // Paths resolve against baseUrl (this config's, else an inherited one), else against the config that sets them.
  const baseDir = baseUrl != null
    ? (join(configDirRel, baseUrl) ?? configDirRel)
    : extendsAliases?.hasBaseUrl ? extendsAliases.baseDir : configDirRel;
  const paths = rawPaths
    ? Object.entries(rawPaths).map(([pattern, targets]) => ({
      pattern,
      targets: Array.isArray(targets) ? targets.filter((t): t is string => typeof t === "string") : [],
    }))
    : extendsAliases?.paths ?? [];
  // Exact patterns first, then the longest prefix before `*`, as TypeScript does.
  const prefixLen = (p: string) => (p.includes("*") ? p.indexOf("*") : Number.MAX_SAFE_INTEGER);
  paths.sort((a, b) => prefixLen(b.pattern) - prefixLen(a.pattern));
  return { baseDir, hasBaseUrl: baseUrl != null || (extendsAliases?.hasBaseUrl ?? false), paths };
}
