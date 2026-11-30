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
import { analyzeCodebase, type AnalyzeFileInput } from "./analyze";
import {
  buildJavaIndex, parseJsonc, resolveImport, tsAliasesFrom, type ResolveContext, type TsAliases,
} from "./imports";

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
}

const cache = new Map<string, { key: string; built: BuiltCodebaseMap }>();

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
    for (const name of ["tsconfig.json", "jsconfig.json"]) {
      const abs = path.join(root, dirRel, name);
      if (fs.existsSync(abs)) { result = loadConfig(abs, 0); break; }
    }
    if (result == null && dirRel !== "") {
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

async function readChurn(root: string): Promise<{ head: string; churn: Map<string, { commits: number; last: string | null }> } | null> {
  const head = await gitSafe(["rev-parse", "HEAD"], root, 5_000);
  if (head.status !== 0 || !head.stdout) return null;
  const log = await gitSafe(
    ["log", `--since=${CHURN_DAYS}.days`, "--no-merges", "--format=%x1e%ct", "--name-only", "--relative", "--", "."],
    root,
    30_000,
  );
  if (log.status !== 0) return null;
  const churn = new Map<string, { commits: number; last: string | null }>();
  for (const record of log.stdout.split("\x1e")) {
    const lines = record.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const when = new Date(Number(lines[0]) * 1000).toISOString();
    for (const file of lines.slice(1)) {
      const cur = churn.get(file);
      if (cur) { cur.commits += 1; if (!cur.last || when > cur.last) cur.last = when; }
      else churn.set(file, { commits: 1, last: when });
    }
  }
  return { head: head.stdout.trim(), churn };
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

  const git = await readChurn(root);
  const key = `${q.getCodebaseMapStamp(db, root)}:${git?.head ?? "nogit"}`;
  const hit = cache.get(root);
  if (!opts.force && hit && hit.key === key) return hit.built;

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
  const ctx: ResolveContext = {
    files: fileSet,
    dirFiles,
    tsAliasesFor: makeTsAliasLoader(root),
    goModules: goDirs.length ? findGoModules(root, goDirs) : [],
    javaIndex: buildJavaIndex(fileSet),
  };

  const specsByFile = new Map<string, string[]>();
  for (const { file_id, specifier } of importRows) {
    const f = byId.get(file_id);
    if (!f) continue;
    if (!specsByFile.has(f.rel)) specsByFile.set(f.rel, []);
    specsByFile.get(f.rel)!.push(specifier);
  }

  const imports = new Map<string, Set<string>>();
  const importedBy = new Map<string, Set<string>>();
  const inputs: AnalyzeFileInput[] = [];
  for (const { rel, row } of byId.values()) {
    const targets = new Set<string>();
    const externals = new Set<string>();
    for (const spec of specsByFile.get(rel) ?? []) {
      const r = resolveImport(rel, spec, ctx);
      for (const t of r.files) if (t !== rel) targets.add(t);
      if (r.external) externals.add(r.external);
    }
    imports.set(rel, targets);
    for (const t of targets) {
      if (!importedBy.has(t)) importedBy.set(t, new Set());
      importedBy.get(t)!.add(rel);
    }
    inputs.push({
      path: rel, lines: row.line_count, symbols: row.symbol_count, shapeHash: row.shape_hash,
      imports: [...targets], externals: [...externals],
    });
  }

  const annotations = q.getCodebaseAnnotations(db, root).map((a) => ({
    targetKind: a.target_kind, target: a.target, name: a.name, summary: a.summary,
    shapeHash: a.shape_hash, source: a.source, updatedAt: a.updated_at,
  }));

  const map = analyzeCodebase({ folder: root, files: inputs, churn: git?.churn ?? null, churnDays: CHURN_DAYS, annotations });
  const built: BuiltCodebaseMap = { map, root, imports, importedBy };
  cache.set(root, { key, built });
  return built;
}

/** Test hook. */
export function clearCodebaseMapCache(): void {
  cache.clear();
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
  const result: CodebaseAnnotateResult = { saved: 0, skipped: [] };

  db.transaction(() => {
    for (const item of items) {
      const isPart = typeof item.part === "string" && item.part.length > 0;
      const label = isPart ? item.part! : item.path ?? "";
      const summary = (item.summary ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SUMMARY);
      const name = typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || null : null;

      let kind: "part" | "file";
      let target: string;
      let shapeHash: string | null = null;
      if (isPart) {
        if (!partIds.has(item.part!)) { result.skipped.push({ target: label, reason: "no part with that id; call codebase_map overview for the ids" }); continue; }
        kind = "part"; target = item.part!;
      } else if (item.path) {
        const rel = relWithinRoot(root, item.path);
        const row = rel ? q.getCodebaseFileByPath(db, path.join(root, ...rel.split("/"))) : undefined;
        if (!rel || !row) { result.skipped.push({ target: label, reason: "not an indexed file under this folder" }); continue; }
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
