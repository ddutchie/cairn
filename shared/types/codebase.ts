/**
 * Codebase index views (Architecture tab) shared by the main-process queries
 * (`electron/db/codebase-queries.ts`), the typed IPC contract and the renderer.
 * Row fields keep their snake_case SQLite names.
 */

export interface CodebaseSymbol {
  id: string;
  file_id: string;
  name: string;
  kind: string;
  line: number;
  signature: string;
  docstring: string | null;
  file_path: string;
  root_path: string;
}

export interface CodebaseOverviewFile {
  id: string;
  file_path: string;
  root_path: string;
  indexed_at: string;
  symbol_count: number;
  relation_count: number;
}

export interface CodebaseOverview {
  folder: string;
  roots: string[];
  fileCount: number;
  totalSymbols: number;
  totalRelations: number;
  lastIndexedAt: string | null;
  kinds: Array<{ kind: string; count: number }>;
  files: CodebaseOverviewFile[];
}

export interface CodebaseRelationEdge {
  type: string;
  target_name: string;
  source_name: string;
  source_file: string;
}

export interface CodebaseRelations {
  incoming: CodebaseRelationEdge[];
  outgoing: CodebaseRelationEdge[];
}

export interface CodebaseGraphNode {
  id: string;
  file_path: string;
  root_path: string;
  symbol_count: number;
}

export interface CodebaseGraphEdge {
  source: string;
  target: string;
  weight: number;
}

/** File-level dependency graph. */
export interface CodebaseGraph {
  folder: string;
  nodes: CodebaseGraphNode[];
  edges: CodebaseGraphEdge[];
}

export interface CodebaseModuleNode {
  id: string;
  label: string;
  fileCount: number;
  symbolCount: number;
  internalRefs: number;
}

/** Files grouped into directory modules `depth` levels deep. */
export interface CodebaseModuleGraph {
  folder: string;
  depth: number;
  grouping: "directory";
  nodes: CodebaseModuleNode[];
  edges: CodebaseGraphEdge[];
}

// ── Codebase map (docs/plans/codebase-map.md) ──────────────────────────────

/** Where a description came from. People's edits are kept over the agent's. */
export type CodebaseAnnotationSource = "agent" | "user";

/** A name and one-line summary for a part or file. */
export interface CodebaseAnnotation {
  name: string | null;
  summary: string;
  source: CodebaseAnnotationSource;
  updatedAt: string;
  /** The file's shape changed since this was written (files only). */
  stale: boolean;
}

export interface CodebaseMapFile {
  /** Path relative to the map's root, with forward slashes. */
  path: string;
  partId: string;
  lines: number;
  symbols: number;
  /** Files that import this one. */
  fanIn: number;
  /** Files this one imports. */
  fanOut: number;
  /** Commits that touched it in the churn window (0 without git). */
  churn: number;
  /** ISO time of its last commit, or null. */
  lastChanged: string | null;
  /** 0–1, changed often and large. 0 when it never changed in the window. */
  hotspot: number;
  annotation: CodebaseAnnotation | null;
}

export interface CodebaseMapPart {
  /** Stable folder id: `electron/agent`, `electron/lib/.` for a folder's loose files, `.` for root files. */
  id: string;
  /** The folder label shown when the part has no name. */
  label: string;
  /** 0 = foundations (depends on no other part); higher layers depend on lower ones. */
  layer: number;
  files: number;
  lines: number;
  /** Highest file hotspot score in the part. */
  hotspot: number;
  /** Package names this part imports, most used first. */
  externals: string[];
  annotation: CodebaseAnnotation | null;
  /** Files in the part with a description / with a stale one. */
  described: number;
  stale: number;
}

export interface CodebaseMapEdge {
  source: string;
  target: string;
  /** Import statements behind the link. */
  weight: number;
  /** The target also depends on the source. */
  mutual: boolean;
}

export type CodebaseFindingKind = "hotspot" | "cycle" | "large-file" | "hub" | "orphan";

export interface CodebaseFinding {
  id: string;
  kind: CodebaseFindingKind;
  severity: "warn" | "info";
  title: string;
  detail: string;
  /** Relative paths, most relevant first. */
  files: string[];
}

export interface CodebaseMap {
  folder: string;
  builtAt: string;
  /** Git history was read for churn. */
  hasGit: boolean;
  churnDays: number;
  parts: CodebaseMapPart[];
  edges: CodebaseMapEdge[];
  files: CodebaseMapFile[];
  findings: CodebaseFinding[];
  coverage: { parts: number; partsDescribed: number; files: number; filesDescribed: number; filesStale: number };
}

/** One description to save. Give `path` (a file) or `part` (a part id). */
export interface CodebaseAnnotationInput {
  path?: string;
  part?: string;
  name?: string | null;
  summary: string;
}

export interface CodebaseAnnotateResult {
  saved: number;
  skipped: Array<{ target: string; reason: string }>;
}
