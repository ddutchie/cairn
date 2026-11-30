/**
 * Pure analysis behind the codebase map (docs/plans/codebase-map.md): split the
 * tree into parts, lay the parts out in dependency layers, and measure each
 * file (importers, imports, churn, hotspot score) to produce health findings.
 * No I/O and no model: `build.ts` gathers the inputs from the index and git.
 */

import * as path from "path";
import type {
  CodebaseAnnotation, CodebaseFinding, CodebaseMap, CodebaseMapEdge, CodebaseMapFile, CodebaseMapPart,
} from "../../../shared/types/codebase";
import { importLanguage } from "./imports";

/** Keep splitting parts until there are about this many. */
export const TARGET_PARTS = 24;
/** A part bigger than this gets split when it has subfolders. */
export const MAX_PART_FILES = 40;
/** Past the target, keep splitting any part bigger than this. */
const BIG_PART_FILES = 150;
/** Never split into more than this many parts. */
const HARD_MAX_PARTS = 36;
/** When a folder with many subfolders is split, subfolders smaller than this join its "(other)" part. */
const MIN_PART_FILES = 3;

export interface AnalyzeFileInput {
  /** Root-relative, posix. */
  path: string;
  /** Explicit module boundary when provided by the project. */
  module?: string;
  lines: number;
  symbols: number;
  shapeHash: string | null;
  /** Files this one imports (root-relative), deduplicated. */
  imports: string[];
  /** Packages it imports. */
  externals: string[];
}

export interface AnnotationRow {
  targetKind: "part" | "file";
  target: string;
  name: string | null;
  summary: string;
  shapeHash: string | null;
  source: "agent" | "user";
  updatedAt: string;
}

export interface AnalyzeInput {
  folder: string;
  files: AnalyzeFileInput[];
  /** Commits per file in the churn window, and the time of the last one. */
  churn: Map<string, { commits: number; last: string | null }> | null;
  churnDays: number;
  annotations: AnnotationRow[];
  now?: Date;
}

// ── Parts ────────────────────────────────────────────────────────────────────

function dirOf(p: string): string {
  const d = path.posix.dirname(p);
  return d === "." ? "" : d;
}

/** The id of the part holding a folder's loose files. */
export function looseId(dir: string): string {
  return dir ? `${dir}/.` : ".";
}

export function partLabel(id: string): string {
  if (id === ".") return "(root files)";
  if (id.endsWith("/.")) return `${id.slice(0, -2)} (other)`;
  return id;
}

/**
 * Split the tree into parts by folder. Starts from the top-level folders and
 * keeps splitting the largest part that has subfolders until there are about
 * TARGET_PARTS parts or none is over MAX_PART_FILES files, then keeps going on
 * parts over BIG_PART_FILES. A split folder's own files, and its tiny
 * subfolders when it has many, become its "(other)" part. Returns each file's
 * part id.
 */
export function assignParts(paths: string[]): Map<string, string> {
  // Folder tree: files under each folder (recursive), direct files, child folders.
  const under = new Map<string, number>();
  const direct = new Map<string, number>();
  const children = new Map<string, Set<string>>();
  for (const p of paths) {
    let d = dirOf(p);
    direct.set(d, (direct.get(d) ?? 0) + 1);
    while (true) {
      under.set(d, (under.get(d) ?? 0) + 1);
      if (d === "") break;
      const parent = dirOf(d);
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent)!.add(d);
      d = parent;
    }
  }

  // Dir parts are folder ids ("" = the whole root); loose parts use looseId().
  const dirParts = new Set<string>([""]);
  const looseParts = new Set<string>();
  /** Tiny subfolders folded into their parent's "(other)" part. */
  const folded = new Map<string, string>();
  const unsplittable = new Set<string>();
  const count = () => dirParts.size + looseParts.size;

  const foldable = (dir: string, child: string) => (children.get(dir)?.size ?? 0) >= 4 && (under.get(child) ?? 0) < MIN_PART_FILES;
  const newParts = (dir: string) => {
    const kids = [...(children.get(dir) ?? [])];
    const kept = kids.filter((c) => !foldable(dir, c)).length;
    const loose = (direct.get(dir) ?? 0) > 0 || kept < kids.length ? 1 : 0;
    return kept + loose;
  };
  const split = (dir: string) => {
    dirParts.delete(dir);
    let anyFolded = false;
    for (const c of children.get(dir) ?? []) {
      if (foldable(dir, c)) { folded.set(c, looseId(dir)); anyFolded = true; } else dirParts.add(c);
    }
    if ((direct.get(dir) ?? 0) > 0 || anyFolded) looseParts.add(looseId(dir));
  };

  // Always open the root so parts start at the top-level folders.
  if ((children.get("")?.size ?? 0) > 0) split("");

  while (true) {
    let best: string | null = null;
    for (const d of dirParts) {
      if (unsplittable.has(d) || (children.get(d)?.size ?? 0) === 0) continue;
      if ((under.get(d) ?? 0) <= MAX_PART_FILES) continue;
      if (best == null || (under.get(d) ?? 0) > (under.get(best) ?? 0)) best = d;
    }
    if (best == null) break;
    if (count() >= TARGET_PARTS && (under.get(best) ?? 0) <= BIG_PART_FILES) break;
    // Splitting a folder with one subfolder and no files of its own just renames it; that's fine.
    if (count() + newParts(best) - 1 > HARD_MAX_PARTS) { unsplittable.add(best); continue; }
    split(best);
  }

  const out = new Map<string, string>();
  for (const p of paths) {
    const d = dirOf(p);
    if (looseParts.has(looseId(d))) { out.set(p, looseId(d)); continue; }
    let cur: string | null = d;
    let found: string | null = null;
    while (cur != null) {
      if (dirParts.has(cur)) { found = cur; break; }
      if (folded.has(cur)) { found = folded.get(cur)!; break; }
      cur = cur === "" ? null : dirOf(cur);
    }
    out.set(p, found === "" || found == null ? "." : found);
  }
  return out;
}

// ── Graph helpers ────────────────────────────────────────────────────────────

/** Tarjan's strongly connected components (iterative, so deep chains can't overflow the stack). */
export function stronglyConnected(nodes: string[], adj: Map<string, Set<string>>): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];

  for (const start of nodes) {
    if (idx.has(start)) continue;
    const work: Array<{ node: string; it: Iterator<string> }> = [];
    const visit = (n: string) => {
      idx.set(n, index); low.set(n, index); index++;
      stack.push(n); onStack.add(n);
      work.push({ node: n, it: (adj.get(n) ?? new Set<string>()).values() });
    };
    visit(start);
    while (work.length) {
      const frame = work[work.length - 1];
      const next = frame.it.next();
      if (!next.done) {
        const w = next.value;
        if (!idx.has(w)) visit(w);
        else if (onStack.has(w)) low.set(frame.node, Math.min(low.get(frame.node)!, idx.get(w)!));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1].node;
        low.set(parent, Math.min(low.get(parent)!, low.get(frame.node)!));
      }
      if (low.get(frame.node) === idx.get(frame.node)) {
        const comp: string[] = [];
        let w: string;
        do { w = stack.pop()!; onStack.delete(w); comp.push(w); } while (w !== frame.node);
        out.push(comp);
      }
    }
  }
  return out;
}

/** Layer per node: 0 for nodes that depend on nothing, else one above the highest thing they depend on. Cycles share a layer. */
export function dependencyLayers(nodes: string[], adj: Map<string, Set<string>>): Map<string, number> {
  const comps = stronglyConnected(nodes, adj);
  const compOf = new Map<string, number>();
  comps.forEach((c, i) => c.forEach((n) => compOf.set(n, i)));
  // Tarjan emits components in reverse topological order: dependencies first.
  const compLayer: number[] = [];
  comps.forEach((comp, i) => {
    let layer = 0;
    for (const n of comp) {
      for (const t of adj.get(n) ?? []) {
        const j = compOf.get(t)!;
        if (j !== i) layer = Math.max(layer, compLayer[j] + 1);
      }
    }
    compLayer[i] = layer;
  });
  const out = new Map<string, number>();
  for (const n of nodes) out.set(n, compLayer[compOf.get(n)!] ?? 0);
  return out;
}

/** Shortest import chain from one file to another, or null. */
export function importPath(from: string, to: string, adj: Map<string, Set<string>>): string[] | null {
  if (from === to) return [from];
  const prev = new Map<string, string>([[from, from]]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const n of adj.get(cur) ?? []) {
      if (prev.has(n)) continue;
      prev.set(n, cur);
      if (n === to) {
        const chain = [to];
        let c = to;
        while (c !== from) { c = prev.get(c)!; chain.unshift(c); }
        return chain;
      }
      queue.push(n);
    }
  }
  return null;
}

// ── Findings ─────────────────────────────────────────────────────────────────

const TEST_RE = /(^|\/)(tests?|__tests__|__mocks__|spec|e2e|fixtures?|test-utils|test-support)\/|\.(test|spec|stories|e2e|bench)\.\w+$/;
const ENTRY_DIR_RE = /(^|\/)(scripts?|bin|examples?|docs?|migrations?|tools|app|pages|routes|plugins|workers?)\//;
const ENTRY_BASE_RE = /^(index|main|app|server|cli|preload|layout|page|route|loading|error|not-found|template|default|middleware|instrumentation|setup|conftest|__init__|__main__|manage|wsgi|asgi|lib|mod|build|worker|entry|bootstrap|_app|_document|_layout)\.\w+$/;

export function isTestFile(p: string): boolean {
  return TEST_RE.test(p);
}

/** Files that are usually loaded by a runtime, a config or a path rather than imported. */
export function looksLikeEntry(p: string): boolean {
  if (!p.includes("/")) return true; // root files: configs, scripts
  const base = path.posix.basename(p);
  return isTestFile(p) || ENTRY_DIR_RE.test(p) || ENTRY_BASE_RE.test(base) || /\.config\.\w+$/.test(base) || /\.d\.ts$/.test(base);
}

/** Only languages where every in-tree use is an import can say "nothing imports it". */
function importsAreComplete(p: string): boolean {
  const lang = importLanguage(path.posix.extname(p));
  return lang === "js" || lang === "py" || lang === "rs";
}

const fmt = (n: number) => n.toLocaleString("en-US");

function buildFindings(files: CodebaseMapFile[], adj: Map<string, Set<string>>, cycles: string[][], churnDays: number, hasGit: boolean): CodebaseFinding[] {
  const out: CodebaseFinding[] = [];

  if (hasGit) {
    const hot = files.filter((f) => f.churn >= 3 && f.hotspot > 0).sort((a, b) => b.hotspot - a.hotspot).slice(0, 6);
    for (const f of hot) {
      out.push({
        id: `hotspot:${f.path}`, kind: "hotspot", severity: f.hotspot >= 0.75 ? "warn" : "info",
        title: f.path,
        detail: `Changed in ${fmt(f.churn)} commits in the last ${churnDays} days, ${fmt(f.lines)} lines. Big files that change often are where bugs collect.`,
        files: [f.path],
      });
    }
  }

  for (const comp of cycles.slice(0, 8)) {
    // Order the files along a real loop where one exists, starting from the first path.
    const sorted = [...comp].sort();
    const inComp = new Set(comp);
    const sub = new Map<string, Set<string>>();
    for (const n of comp) sub.set(n, new Set([...(adj.get(n) ?? [])].filter((t) => inComp.has(t))));
    const first = sorted[0];
    let loop: string[] | null = null;
    for (const t of sub.get(first) ?? []) {
      const back = importPath(t, first, sub);
      if (back) { loop = [first, ...back.slice(0, -1)]; break; }
    }
    const shown = loop && loop.length === comp.length ? loop : sorted;
    out.push({
      id: `cycle:${first}`, kind: "cycle", severity: "warn",
      title: comp.length === 2 ? `${path.posix.basename(shown[0])} and ${path.posix.basename(shown[1])} import each other` : `Import cycle across ${comp.length} files`,
      detail: loop && loop.length === comp.length
        ? `${shown.map((p) => path.posix.basename(p)).join(" → ")} → ${path.posix.basename(shown[0])}. A change to any of them can affect all of them, and they can't be loaded or tested on their own.`
        : `These files reach each other through their imports. A change to any of them can affect all of them.`,
      files: shown,
    });
  }

  const large = files.filter((f) => f.lines > 1000 && !isTestFile(f.path)).sort((a, b) => b.lines - a.lines).slice(0, 8);
  for (const f of large) {
    out.push({
      id: `large:${f.path}`, kind: "large-file", severity: f.lines > 2000 ? "warn" : "info",
      title: f.path,
      detail: `${fmt(f.lines)} lines and ${fmt(f.symbols)} symbols. Consider splitting it by responsibility.`,
      files: [f.path],
    });
  }

  const hubMin = Math.max(15, Math.ceil(files.length * 0.05));
  const hubs = files.filter((f) => f.fanIn >= hubMin && !isTestFile(f.path)).sort((a, b) => b.fanIn - a.fanIn).slice(0, 5);
  for (const f of hubs) {
    out.push({
      id: `hub:${f.path}`, kind: "hub", severity: "info",
      title: f.path,
      detail: `Imported by ${fmt(f.fanIn)} files. A change here reaches all of them, so keep it stable and well tested.`,
      files: [f.path],
    });
  }

  const orphans = files.filter((f) => f.fanIn === 0 && importsAreComplete(f.path) && !looksLikeEntry(f.path)).map((f) => f.path).sort();
  if (orphans.length > 0) {
    out.push({
      id: "orphans", kind: "orphan", severity: "info",
      title: orphans.length === 1 ? "1 file nothing imports" : `${fmt(orphans.length)} files nothing imports`,
      detail: "They may be loaded some way the map can't see (by path, by a config or by a framework), or they may be dead code.",
      files: orphans.slice(0, 40),
    });
  }

  return out;
}

// ── Map ──────────────────────────────────────────────────────────────────────

function toAnnotation(row: AnnotationRow | undefined, currentShape: string | null): CodebaseAnnotation | null {
  if (!row) return null;
  const stale = row.targetKind === "file" && row.shapeHash != null && currentShape != null && row.shapeHash !== currentShape;
  return { name: row.name, summary: row.summary, source: row.source, updatedAt: row.updatedAt, stale };
}

export function analyzeCodebase(input: AnalyzeInput): CodebaseMap {
  const { files: inFiles, churn, churnDays } = input;
  const paths = inFiles.map((f) => f.path).sort();
  const known = new Set(paths);
  const partOf = assignParts(inFiles.filter((file) => !file.module).map((file) => file.path).sort());
  for (const file of inFiles) if (file.module) partOf.set(file.path, file.module);

  const adj = new Map<string, Set<string>>();
  const rev = new Map<string, Set<string>>();
  for (const f of inFiles) {
    const targets = new Set(f.imports.filter((t) => known.has(t) && t !== f.path));
    adj.set(f.path, targets);
    for (const t of targets) {
      if (!rev.has(t)) rev.set(t, new Set());
      rev.get(t)!.add(f.path);
    }
  }

  const annotations = new Map<string, AnnotationRow>();
  for (const a of input.annotations) annotations.set(`${a.targetKind}\u0000${a.target}`, a);

  // Hotspot score: log(churn) × log(lines), scaled so the hottest file is 1.
  const raw = new Map<string, number>();
  let maxRaw = 0;
  for (const f of inFiles) {
    const c = churn?.get(f.path)?.commits ?? 0;
    const r = c > 0 ? Math.log1p(c) * Math.log1p(f.lines) : 0;
    raw.set(f.path, r);
    if (r > maxRaw) maxRaw = r;
  }

  const files: CodebaseMapFile[] = inFiles.map((f) => ({
    path: f.path,
    partId: partOf.get(f.path) ?? ".",
    lines: f.lines,
    symbols: f.symbols,
    fanIn: rev.get(f.path)?.size ?? 0,
    fanOut: adj.get(f.path)?.size ?? 0,
    churn: churn?.get(f.path)?.commits ?? 0,
    lastChanged: churn?.get(f.path)?.last ?? null,
    hotspot: maxRaw > 0 ? Math.round(((raw.get(f.path) ?? 0) / maxRaw) * 100) / 100 : 0,
    annotation: toAnnotation(annotations.get(`file\u0000${f.path}`), f.shapeHash),
  })).sort((a, b) => a.path.localeCompare(b.path));

  // Part rollups and part→part edges. Tests stay out of the edges: a shared
  // module's test importing app code doesn't make the module depend on the app.
  const partFiles = new Map<string, CodebaseMapFile[]>();
  for (const f of files) {
    if (!partFiles.has(f.partId)) partFiles.set(f.partId, []);
    partFiles.get(f.partId)!.push(f);
  }
  const cycles = stronglyConnected(files.map((f) => f.path), adj)
    .filter((component) => component.length > 1)
    .sort((a, b) => b.length - a.length);
  const cycleOf = new Map<string, string[]>();
  for (const component of cycles) for (const file of component) cycleOf.set(file, component);
  const cycleEdges = new Set<string>();
  const edgeWeight = new Map<string, number>();
  const partAdj = new Map<string, Set<string>>();
  for (const [src, targets] of adj) {
    if (isTestFile(src)) continue;
    const sp = partOf.get(src)!;
    for (const t of targets) {
      const tp = partOf.get(t)!;
      if (sp === tp) continue;
      const key = `${sp}\u0000${tp}`;
      if (cycleOf.has(src) && cycleOf.get(src) === cycleOf.get(t)) cycleEdges.add(key);
      edgeWeight.set(key, (edgeWeight.get(key) ?? 0) + 1);
      if (!partAdj.has(sp)) partAdj.set(sp, new Set());
      partAdj.get(sp)!.add(tp);
    }
  }
  const partIds = [...partFiles.keys()].sort();
  const layers = dependencyLayers(partIds, partAdj);

  const externalsByPart = new Map<string, Map<string, number>>();
  for (const f of inFiles) {
    const pid = partOf.get(f.path)!;
    if (!externalsByPart.has(pid)) externalsByPart.set(pid, new Map());
    const m = externalsByPart.get(pid)!;
    for (const e of f.externals) m.set(e, (m.get(e) ?? 0) + 1);
  }

  const parts: CodebaseMapPart[] = partIds.map((id) => {
    const pf = partFiles.get(id)!;
    return {
      id,
      label: partLabel(id),
      layer: layers.get(id) ?? 0,
      files: pf.length,
      lines: pf.reduce((s, f) => s + f.lines, 0),
      hotspot: pf.reduce((m, f) => Math.max(m, f.hotspot), 0),
      externals: [...(externalsByPart.get(id) ?? new Map()).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([n]) => n),
      annotation: toAnnotation(annotations.get(`part\u0000${id}`), null),
      described: pf.filter((f) => f.annotation).length,
      stale: pf.filter((f) => f.annotation?.stale).length,
    };
  });

  const edges: CodebaseMapEdge[] = [...edgeWeight.entries()].map(([key, weight]) => {
    const [source, target] = key.split("\u0000");
    return { source, target, weight, mutual: edgeWeight.has(`${target}\u0000${source}`), cycle: cycleEdges.has(key) };
  }).sort((a, b) => b.weight - a.weight);

  const hasGit = churn != null;
  return {
    folder: input.folder,
    builtAt: (input.now ?? new Date()).toISOString(),
    hasGit,
    churnDays,
    parts,
    edges,
    files,
    findings: buildFindings(files, adj, cycles, churnDays, hasGit),
    coverage: {
      parts: parts.length,
      partsDescribed: parts.filter((p) => p.annotation).length,
      files: files.length,
      filesDescribed: files.filter((f) => f.annotation).length,
      filesStale: files.filter((f) => f.annotation?.stale).length,
    },
  };
}
