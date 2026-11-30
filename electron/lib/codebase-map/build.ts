/**
 * Build the codebase map for an indexed folder (docs/plans/codebase-map.md):
 * read the index rows, resolve each file's stored import specifiers against the
 * file set and its tsconfig aliases, read churn from git, then hand it all to the
 * pure `analyzeCodebase`. Also saves descriptions (`annotateCodebase`).
 *
 * No model calls. Built maps are cached per root until the index, the
 * descriptions or git HEAD change.
 */

import * as fs from "fs";
import * as path from "path";
import type Database from "better-sqlite3";
import * as q from "../../db/queries";
import { gitSafe } from "../git-exec";
import type { CodebaseAnnotateResult, CodebaseAnnotationInput, CodebaseAnnotationSource, CodebaseMap } from "../../../shared/types/codebase";
import { buildCppIndex, CPP_ANGLED, CPP_EXTS, isGeneratedCppHeader } from "./cpp";
import { analyzeCodebase, type AnalyzeFileInput } from "./analyze";
import {
  buildJavaIndex, buildSwiftIndex, parseJsonc, resolveImport, tsAliasesFrom, type ResolveContext, type TsAliases,
} from "./imports";

import { readWorkspacePackages } from "./workspace-packages";

export const CHURN_DAYS = 180;
const MAX_SUMMARY = 400;
const MAX_NAME = 80;

/** File types that are part of the index but not of the map (docs aren't code). */
const MAP_EXCLUDED_EXTS = new Set([".md"]);

export interface BuiltCodebaseMap {
  map: CodebaseMap;
  root: string;
  /** File → files it imports, root-relative. */
  imports: Map<string, Set<string>>;
  /** File → files that import it. */
  importedBy: Map<string, Set<string>>;
  /** File → packages it imports. */
  externals: Map<string, Set<string>>;
}

const cache = new Map<string, { key: string; at: number; built: BuiltCodebaseMap }>();
/** Rebuild at least this often, so the churn window rolls forward without a new commit. */
const CACHE_MAX_AGE_MS = 60 * 60 * 1000;

export function toRel(root: string, abs: string): string {
  return path.relative(root, abs).split(path.sep).join("/");
}

/** Turn an absolute or root-relative path into a root-relative posix path, or null if it's outside the root. */
export function relWithinRoot(root: string, p: string): string | null {
  const abs = path.isAbsolute(p) ? path.resolve(p) : path.resolve(root, p);
  const rel = toRel(root, abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return rel;
}

// ── tsconfig and go.mod discovery ────────────────────────────────────────────

function makeTsAliasLoader(root: string): (fileRel: string) => TsAliases | null {
  const byDir = new Map<string, TsAliases | null>();
  const byConfig = new Map<string, TsAliases | null>();

  const loadConfig = (absConfig: string, depth: number): TsAliases | null => {
    if (byConfig.has(absConfig)) return byConfig.get(absConfig)!;
    byConfig.set(absConfig, null); // guards extends loops
    let result: TsAliases | null = null;
    try {
      const parsed = parseJsonc(fs.readFileSync(absConfig, "utf-8")) as { extends?: unknown };
      let parent: TsAliases | null = null;
      const ext = typeof parsed?.extends === "string" ? parsed.extends : null;
      if (ext && ext.startsWith(".") && depth < 4) {
        const target = path.resolve(path.dirname(absConfig), ext.endsWith(".json") ? ext : `${ext}.json`);
        if (fs.existsSync(target)) parent = loadConfig(target, depth + 1);
      }
      const dirRel = toRel(root, path.dirname(absConfig));
      result = tsAliasesFrom(parsed, dirRel.startsWith("..") ? "" : dirRel, parent);
    } catch {
      result = null;
    }
    byConfig.set(absConfig, result);
    return result;
  };

  const forDir = (dirRel: string): TsAliases | null => {
    if (byDir.has(dirRel)) return byDir.get(dirRel)!;
    let result: TsAliases | null = null;
    let found = false;
    for (const name of ["tsconfig.json", "jsconfig.json"]) {
      const abs = path.join(root, dirRel, name);
      if (fs.existsSync(abs)) { result = loadConfig(abs, 0); found = true; break; }
    }
    // The nearest config wins even without aliases: configs only inherit through `extends`.
    if (!found && dirRel !== "") {
      const parent = path.posix.dirname(dirRel);
      result = forDir(parent === "." ? "" : parent);
    }
    byDir.set(dirRel, result);
    return result;
  };

  return (fileRel) => {
    const d = path.posix.dirname(fileRel);
    return forDir(d === "." ? "" : d);
  };
}

function findGoModules(root: string, dirs: Iterable<string>): Array<{ module: string; dir: string }> {
  const seen = new Map<string, string | null>();
  const out: Array<{ module: string; dir: string }> = [];
  for (const start of dirs) {
    let d: string | null = start;
    while (d != null) {
      if (seen.has(d)) break;
      let mod: string | null = null;
      try {
        const text = fs.readFileSync(path.join(root, d, "go.mod"), "utf-8");
        mod = text.match(/^\s*module\s+(\S+)/m)?.[1] ?? null;
      } catch { /* no go.mod here */ }
      seen.set(d, mod);
      if (mod) { out.push({ module: mod, dir: d }); break; }
      d = d === "" ? null : (path.posix.dirname(d) === "." ? "" : path.posix.dirname(d));
    }
  }
  // Longest module path first so nested modules win.
  return out.sort((a, b) => b.module.length - a.module.length);
}

// ── Git churn ────────────────────────────────────────────────────────────────

/**
 * Git still C-quotes a path with a quote, backslash or control character in it
 * even with `core.quotePath=false`: `"a\"b.ts"`, octal escapes for raw bytes.
 */
export function unquoteGitPath(name: string): string {
  if (name.length < 2 || !name.startsWith('"') || !name.endsWith('"')) return name;
  const body = name.slice(1, -1);
  const bytes: number[] = [];
  const simple: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
  for (let i = 0; i < body.length; i++) {
    const c = String.fromCodePoint(body.codePointAt(i)!);
    if (c !== "\\" || i === body.length - 1) {
      bytes.push(...Buffer.from(c, "utf-8"));
      i += c.length - 1;
      continue;
    }
    const n = body[i + 1];
    if (/[0-7]/.test(n) && /^[0-7]{3}$/.test(body.slice(i + 1, i + 4))) {
      bytes.push(parseInt(body.slice(i + 1, i + 4), 8));
      i += 3;
    } else if (n in simple) {
      bytes.push(simple[n]);
      i += 1;
    } else {
      bytes.push(92);
    }
  }
  return Buffer.from(bytes).toString("utf-8");
}

async function readHead(root: string): Promise<string | null> {
  const head = await gitSafe(["rev-parse", "HEAD"], root, 5_000);
  return head.status === 0 && head.stdout ? head.stdout.trim() : null;
}

async function readChurn(root: string): Promise<Map<string, { commits: number; last: string | null }> | null> {
  const log = await gitSafe(
    ["-c", "core.quotePath=false", "log", `--since=${CHURN_DAYS}.days`, "--no-merges", "--format=%x1e%ct", "--name-only", "--relative", "--", "."],
    root,
    30_000,
  );
  if (log.status !== 0) return null;
  const churn = new Map<string, { commits: number; last: string | null }>();
  for (const record of log.stdout.split("\x1e")) {
    // File names keep their spaces; only the line ending goes.
    const lines = record.split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l !== "");
    if (lines.length < 2) continue;
    const when = new Date(Number(lines[0].trim()) * 1000).toISOString();
    for (const file of lines.slice(1).map(unquoteGitPath)) {
      const cur = churn.get(file);
      if (cur) { cur.commits += 1; if (!cur.last || when > cur.last) cur.last = when; }
      else churn.set(file, { commits: 1, last: when });
    }
  }
  return churn;
}

// ── Build ────────────────────────────────────────────────────────────────────

export class CodebaseNotIndexedError extends Error {
  constructor(folder: string) {
    super(`"${folder}" isn't indexed yet. Run codebase_reindex on it first.`);
    this.name = "CodebaseNotIndexedError";
  }
}

export async function buildCodebaseMap(db: Database.Database, folder: string, opts: { force?: boolean } = {}): Promise<BuiltCodebaseMap> {
  const root = q.findCodebaseRoot(db, folder);
  if (!root) throw new CodebaseNotIndexedError(folder);

  // Only HEAD is read for the cache key; the history scan waits for a miss.
  const head = await readHead(root);
  const key = `${q.getCodebaseMapStamp(db, root)}:${head ?? "nogit"}`;
  const hit = cache.get(root);
  if (!opts.force && hit && hit.key === key && Date.now() - hit.at < CACHE_MAX_AGE_MS) return hit.built;
  const churn = head ? await readChurn(root) : null;

  const { files: rows, imports: importRows } = q.getCodebaseMapRows(db, root);
  const byId = new Map<string, { rel: string; row: (typeof rows)[number] }>();
  for (const row of rows) {
    if (MAP_EXCLUDED_EXTS.has(path.extname(row.file_path).toLowerCase())) continue;
    const rel = toRel(root, row.file_path);
    if (!rel || rel.startsWith("..")) continue;
    byId.set(row.id, { rel, row });
  }
  const fileSet = new Set([...byId.values()].map((v) => v.rel));
  const dirFiles = new Map<string, string[]>();
  for (const rel of fileSet) {
    const d = path.posix.dirname(rel) === "." ? "" : path.posix.dirname(rel);
    if (!dirFiles.has(d)) dirFiles.set(d, []);
    dirFiles.get(d)!.push(rel);
  }
  const goDirs = [...dirFiles.entries()].filter(([, fs_]) => fs_.some((f) => f.endsWith(".go"))).map(([d]) => d);
  const specsByFile = new Map<string, string[]>();
  for (const { file_id, specifier } of importRows) {
    const f = byId.get(file_id);
    if (!f) continue;
    if (!specsByFile.has(f.rel)) specsByFile.set(f.rel, []);
    specsByFile.get(f.rel)!.push(specifier);
  }

  const cpp = buildCppIndex(fileSet, specsByFile);
  const ctx: ResolveContext = {
    cpp,
    files: fileSet,
    dirFiles,
    tsAliasesFor: makeTsAliasLoader(root),
    goModules: goDirs.length ? findGoModules(root, goDirs) : [],
    javaIndex: buildJavaIndex(fileSet),
    swiftModules: buildSwiftIndex(fileSet),
    workspacePackages: readWorkspacePackages(root, dirFiles.keys()),
  };

  const imports = new Map<string, Set<string>>();
  const importedBy = new Map<string, Set<string>>();
  const externalsByFile = new Map<string, Set<string>>();
  const inputs: AnalyzeFileInput[] = [];
  const cppIncludes: NonNullable<CodebaseMap["cppIncludes"]> = { resolved: 0, unresolved: 0, examples: [] };
  for (const { rel, row } of byId.values()) {
    const targets = new Set<string>();
    const isCpp = CPP_EXTS.has(path.posix.extname(rel).toLowerCase());
    const externals = new Set<string>();
    for (const spec of specsByFile.get(rel) ?? []) {
      const r = resolveImport(rel, spec, ctx);
      if (isCpp && !isGeneratedCppHeader(spec)) {
        if (r.files.length) {
          cppIncludes.resolved++;
        } else if (!spec.startsWith(CPP_ANGLED)) {
          cppIncludes.unresolved++;
          if (cppIncludes.examples.length < 20) cppIncludes.examples.push({ from: rel, include: spec });
        }
      }
      for (const t of r.files) if (t !== rel) targets.add(t);
      if (r.external) externals.add(r.external);
    }
    imports.set(rel, targets);
    externalsByFile.set(rel, externals);
    for (const t of targets) {
      if (!importedBy.has(t)) importedBy.set(t, new Set());
      importedBy.get(t)!.add(rel);
    }
    inputs.push({
      path: rel, lines: row.line_count, symbols: row.symbol_count, shapeHash: row.shape_hash,
      imports: [...targets], externals: [...externals], module: cpp.moduleFor(rel) ?? undefined,
    });
  }

  const annotations = q.getCodebaseAnnotations(db, root).map((a) => ({
    targetKind: a.target_kind, target: a.target, name: a.name, summary: a.summary,
    shapeHash: a.shape_hash, source: a.source, updatedAt: a.updated_at,
  }));

  const map = analyzeCodebase({ folder: root, files: inputs, churn, churnDays: CHURN_DAYS, annotations });
  if (cppIncludes.resolved || cppIncludes.unresolved) map.cppIncludes = cppIncludes;
  const built: BuiltCodebaseMap = { map, root, imports, importedBy, externals: externalsByFile };
  cache.set(root, { key, at: Date.now(), built });
  return built;
}

/** Test hook. */
export function clearCodebaseMapCache(root?: string): void {
  if (root) cache.delete(root);
  else cache.clear();
}

// ── Descriptions ─────────────────────────────────────────────────────────────

/**
 * Save names and summaries for parts and files. An agent's write never replaces
 * a description a person wrote unless the file's shape has changed since. An
 * empty summary from a person clears the description.
 */
export async function annotateCodebase(
  db: Database.Database,
  folder: string,
  items: CodebaseAnnotationInput[],
  source: CodebaseAnnotationSource,
): Promise<CodebaseAnnotateResult> {
  const { root, map } = await buildCodebaseMap(db, folder);
  const partIds = new Set(map.parts.map((p) => p.id));
  const mapFiles = new Set(map.files.map((f) => f.path));
  const result: CodebaseAnnotateResult = { saved: 0, skipped: [] };

  db.transaction(() => {
    for (const item of items) {
      const isPart = typeof item.part === "string" && item.part.length > 0;
      const label = isPart ? item.part! : item.path ?? "";
      const summary = (item.summary ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SUMMARY);

      let kind: "part" | "file";
      let target: string;
      let shapeHash: string | null = null;
      if (isPart) {
        if (!partIds.has(item.part!)) { result.skipped.push({ target: label, reason: "no part with that id; call codebase_map overview for the ids" }); continue; }
        kind = "part"; target = item.part!;
      } else if (item.path) {
        const rel = relWithinRoot(root, item.path);
        const row = rel ? q.getCodebaseFileByPath(db, path.join(root, ...rel.split("/"))) : undefined;
        if (!rel || !row || !mapFiles.has(rel)) { result.skipped.push({ target: label, reason: "not a code file in the map under this folder" }); continue; }
        kind = "file"; target = rel; shapeHash = row.shape_hash ?? null;
      } else {
        result.skipped.push({ target: "(none)", reason: "give path or part" });
        continue;
      }

      if (!summary) {
        if (source === "user") { q.deleteCodebaseAnnotation(db, root, kind, target); result.saved += 1; }
        else result.skipped.push({ target, reason: "summary is empty" });
        continue;
      }

      const existing = q.getCodebaseAnnotation(db, root, kind, target);
      // Leaving the name out keeps the one already saved; null or "" clears it.
      const name = item.name === undefined
        ? existing?.name ?? null
        : typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || null : null;
      if (source === "agent" && existing?.source === "user") {
        const shapeMoved = kind === "file" && existing.shape_hash != null && shapeHash != null && existing.shape_hash !== shapeHash;
        if (!shapeMoved) { result.skipped.push({ target, reason: "kept the description a person wrote" }); continue; }
      }
      q.upsertCodebaseAnnotation(db, { root_path: root, target_kind: kind, target, name, summary, shape_hash: shapeHash, source });
      result.saved += 1;
    }
  })();

  return result;
}
