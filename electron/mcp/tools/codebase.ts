import type Database from "better-sqlite3";
import * as q from "../../db/queries";
import { indexCodebase } from "../../lib/codebase-index";
import { annotateCodebase, buildCodebaseMap, CodebaseNotIndexedError, relWithinRoot } from "../../lib/codebase-map/build";
import { importPath } from "../../lib/codebase-map/analyze";
import type { CodebaseAnnotation, CodebaseAnnotationInput } from "../../../shared/types/codebase";

export async function codebase_reindex(db: Database.Database, args: { folder: string; force?: boolean }) {
  try {
    await indexCodebase(db, args.folder, { force: args.force === true });
    return { success: true, folder: args.folder, force: args.force === true };
  } catch (err) {
    return { error: `Failed to index codebase: ${(err as Error).message}` };
  }
}

export function codebase_search_symbols(db: Database.Database, args: { query: string; folder?: string; limit?: number }) {
  try {
    const results = q.searchCodebaseSymbols(db, {
      query: args.query,
      folder: args.folder,
      limit: args.limit
    });
    return results;
  } catch (err) {
    return { error: `Failed to search codebase symbols: ${(err as Error).message}` };
  }
}

export function codebase_get_symbol_definition(db: Database.Database, args: { name: string; folder?: string }) {
  try {
    const results = q.getCodebaseSymbolDefinition(db, args.name, args.folder);
    if (results.length === 0) {
      return { error: `Symbol "${args.name}" not found` };
    }
    return results;
  } catch (err) {
    return { error: `Failed to get symbol definition: ${(err as Error).message}` };
  }
}

export function codebase_get_references(db: Database.Database, args: { name: string; folder?: string }) {
  try {
    const relations = q.getCodebaseRelations(db, args.name, args.folder);
    return relations;
  } catch (err) {
    return { error: `Failed to get references: ${(err as Error).message}` };
  }
}

export function codebase_get_file_symbols(db: Database.Database, args: { filePath: string }) {
  try {
    const results = q.getCodebaseFileSymbols(db, args.filePath);
    return results;
  } catch (err) {
    return { error: `Failed to get file symbols: ${(err as Error).message}` };
  }
}

// ── Codebase map (docs/plans/codebase-map.md) ────────────────────────────────

type MapAction = "overview" | "part" | "file" | "path" | "findings";

function described<T extends { annotation: CodebaseAnnotation | null }>(x: T) {
  const a = x.annotation;
  if (!a) return {};
  return { ...(a.name ? { name: a.name } : {}), summary: a.summary, ...(a.stale ? { stale: true } : {}), ...(a.source === "user" ? { by: "user" } : {}) };
}

const MAX_LIST = 200;

/**
 * Read the codebase map: the parts of a codebase and how they depend on each
 * other, file metrics and health findings, and the descriptions agents and
 * people have written. Built without a model from the index and git history.
 */
export async function codebase_map(
  db: Database.Database,
  args: { action: MapAction; folder: string; part?: string; path?: string; to?: string },
) {
  try {
    const { map, root, imports, importedBy } = await buildCodebaseMap(db, args.folder);
    const partEdges = (id: string, dir: "out" | "in") =>
      map.edges
        .filter((e) => (dir === "out" ? e.source === id : e.target === id))
        .map((e) => ({ part: dir === "out" ? e.target : e.source, imports: e.weight, ...(e.mutual ? { mutual: true } : {}) }));

    switch (args.action) {
      case "overview": {
        const missing = map.coverage.files - map.coverage.filesDescribed;
        return {
          folder: root,
          parts: map.parts.map((p) => ({
            id: p.id,
            ...described(p),
            layer: p.layer,
            files: p.files,
            lines: p.lines,
            ...(p.hotspot >= 0.5 ? { hotspot: p.hotspot } : {}),
            uses: partEdges(p.id, "out").slice(0, 8).map((e) => e.part),
            usedBy: partEdges(p.id, "in").slice(0, 8).map((e) => e.part),
            ...(p.files - p.described > 0 ? { filesWithoutSummary: p.files - p.described } : {}),
            ...(p.stale > 0 ? { staleSummaries: p.stale } : {}),
          })),
          findings: map.findings.slice(0, 12).map((f) => ({ kind: f.kind, severity: f.severity, title: f.title, files: f.files.slice(0, 3) })),
          coverage: map.coverage,
          note: "Layer 0 parts depend on no other part; higher layers build on lower ones.",
          ...(missing > 0 || map.coverage.partsDescribed < map.coverage.parts
            ? { hint: "Some parts and files have no summary. When you have read one, describe it with codebase_annotate (one line: what it does and why it exists)." }
            : {}),
        };
      }
      case "part": {
        const part = map.parts.find((p) => p.id === args.part);
        if (!part) return { error: `No part "${args.part ?? ""}". Part ids: ${map.parts.map((p) => p.id).join(", ")}` };
        const files = map.files
          .filter((f) => f.partId === part.id)
          .sort((a, b) => b.hotspot - a.hotspot || a.path.localeCompare(b.path));
        return {
          id: part.id,
          ...described(part),
          layer: part.layer,
          uses: partEdges(part.id, "out"),
          usedBy: partEdges(part.id, "in"),
          packages: part.externals,
          files: files.slice(0, MAX_LIST).map((f) => ({
            path: f.path, ...described(f), lines: f.lines, importers: f.fanIn, imports: f.fanOut,
            ...(f.churn ? { commits: f.churn } : {}), ...(f.hotspot >= 0.5 ? { hotspot: f.hotspot } : {}),
          })),
          ...(files.length > MAX_LIST ? { truncated: files.length - MAX_LIST } : {}),
        };
      }
      case "file": {
        const rel = args.path ? relWithinRoot(root, args.path) : null;
        const file = rel ? map.files.find((f) => f.path === rel) : undefined;
        if (!file) return { error: `"${args.path ?? ""}" isn't a mapped file under ${root}` };
        return {
          path: file.path,
          part: file.partId,
          ...described(file),
          lines: file.lines,
          symbols: file.symbols,
          commits: file.churn,
          lastChanged: file.lastChanged,
          hotspot: file.hotspot,
          imports: [...(imports.get(file.path) ?? [])].sort(),
          importedBy: [...(importedBy.get(file.path) ?? [])].sort().slice(0, MAX_LIST),
          findings: map.findings.filter((f) => f.files.includes(file.path)).map((f) => ({ kind: f.kind, title: f.title, detail: f.detail })),
        };
      }
      case "path": {
        const from = args.path ? relWithinRoot(root, args.path) : null;
        const to = args.to ? relWithinRoot(root, args.to) : null;
        if (!from || !to) return { error: "Give path (from) and to, both files under the folder" };
        const known = new Set(map.files.map((f) => f.path));
        const missing = [from, to].filter((p) => !known.has(p));
        if (missing.length) return { error: `Not a code file in the map: ${missing.join(", ")}. Check the paths with codebase_map file or part.` };
        const chain = importPath(from, to, imports);
        if (chain) return { from, to, chain };
        const reverse = importPath(to, from, imports);
        return reverse
          ? { from, to, chain: null, reverse, note: `${from} doesn't reach ${to} through imports, but ${to} reaches ${from}.` }
          : { from, to, chain: null, note: "Neither file reaches the other through imports." };
      }
      case "findings":
        return { folder: root, hasGit: map.hasGit, findings: map.findings };
      default:
        return { error: `Unknown codebase_map action "${String(args.action)}"` };
    }
  } catch (err) {
    if (err instanceof CodebaseNotIndexedError) return { error: err.message };
    return { error: `Failed to build the codebase map: ${(err as Error).message}` };
  }
}

/** Save one-line descriptions for parts and files of the codebase map. */
export async function codebase_annotate(db: Database.Database, args: { folder: string; items: CodebaseAnnotationInput[] }) {
  try {
    if (!Array.isArray(args.items) || args.items.length === 0) return { error: "items is empty" };
    return await annotateCodebase(db, args.folder, args.items.slice(0, 50), "agent");
  } catch (err) {
    if (err instanceof CodebaseNotIndexedError) return { error: err.message };
    return { error: `Failed to save descriptions: ${(err as Error).message}` };
  }
}
