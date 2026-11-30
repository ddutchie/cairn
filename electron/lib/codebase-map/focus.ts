/**
 * Part focus for the codebase map: one part, or a folder inside it, laid out
 * the way a reader asks about it. What uses it, what's inside it and how the
 * pieces inside connect, and what it uses (other parts and packages). Big
 * scopes show their subfolders as groups you can open, so a 400-file part
 * reads as a dozen boxes instead of a wall of files.
 */

import * as path from "path";
import type {
  CodebaseFocus, CodebaseFocusEdge, CodebaseFocusNode, CodebaseFocusOuter, CodebaseMapFile, CodebaseMapPart,
} from "../../../shared/types/codebase";
import { dependencyLayers, isTestFile } from "./analyze";
import type { BuiltCodebaseMap } from "./build";

/** Show files one by one up to this many; past it, group by subfolder. */
const MAX_FILES_UNGROUPED = 16;
/** Never show more boxes than this inside the scope. */
const MAX_NODES = 28;
/** Packages listed under "Uses". */
const MAX_PACKAGES = 6;
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

function partTitle(p: CodebaseMapPart): string {
  return p.annotation?.name || p.label;
}

function partDir(partId: string): string {
  if (partId === ".") return "";
  return partId.endsWith("/.") ? partId.slice(0, -2) : partId;
}

export class UnknownFocusError extends Error {}

export function buildCodebaseFocus(built: BuiltCodebaseMap, partId: string, folderPath?: string | null, now = new Date()): CodebaseFocus {
  const { map, imports, importedBy, externals } = built;
  const part = map.parts.find((p) => p.id === partId);
  if (!part) throw new UnknownFocusError(`No part "${partId}"`);
  const byPath = new Map(map.files.map((f) => [f.path, f]));
  const partFiles = map.files.filter((f) => f.partId === partId);

  let scopeDir = folderPath ?? partDir(partId);
  const members = folderPath
    ? partFiles.filter((f) => f.path.startsWith(`${folderPath}/`))
    : partFiles;
  if (folderPath && members.length === 0) throw new UnknownFocusError(`No files under "${folderPath}" in part "${partId}"`);

  const segOf = (dir: string, p: string): string | null => {
    const rel = dir ? p.slice(dir.length + 1) : p;
    const i = rel.indexOf("/");
    return i === -1 ? null : rel.slice(0, i);
  };

  // A scope that is one subfolder deep and nothing else just opens that subfolder.
  let drilled = folderPath ?? null;
  for (let guard = 0; guard < 8 && members.length > MAX_FILES_UNGROUPED; guard++) {
    const segs = new Set(members.map((f) => segOf(scopeDir, f.path)));
    if (segs.size !== 1 || segs.has(null)) break;
    scopeDir = scopeDir ? `${scopeDir}/${[...segs][0]}` : [...segs][0]!;
    drilled = scopeDir;
  }

  // ── Inside nodes ──
  const nodeOf = new Map<string, string>();
  const nodes: CodebaseFocusNode[] = [];
  const recent = (f: CodebaseMapFile) => f.lastChanged != null && now.getTime() - Date.parse(f.lastChanged) < RECENT_MS;
  const fileNode = (f: CodebaseMapFile): CodebaseFocusNode => ({
    id: `n:${f.path}`, kind: "file", path: f.path, label: path.posix.basename(f.path),
    name: f.annotation?.name ?? null, summary: f.annotation?.summary ?? null, stale: f.annotation?.stale ?? false,
    files: 1, lines: f.lines, hotspot: f.hotspot, changedRecently: recent(f), layer: 0,
  });

  if (members.length <= MAX_FILES_UNGROUPED) {
    for (const f of members) { const n = fileNode(f); nodes.push(n); nodeOf.set(f.path, n.id); }
  } else {
    const groups = new Map<string, CodebaseMapFile[]>();
    const loose: CodebaseMapFile[] = [];
    for (const f of members) {
      const seg = segOf(scopeDir, f.path);
      if (seg == null) { loose.push(f); continue; }
      if (!groups.has(seg)) groups.set(seg, []);
      groups.get(seg)!.push(f);
    }
    for (const [seg, fs] of groups) {
      if (fs.length === 1) { loose.push(fs[0]); continue; }
      const p = scopeDir ? `${scopeDir}/${seg}` : seg;
      const n: CodebaseFocusNode = {
        id: `n:${p}`, kind: "group", path: p, label: seg, name: null, summary: null,
        stale: fs.some((f) => f.annotation?.stale), files: fs.length,
        lines: fs.reduce((s, f) => s + f.lines, 0), hotspot: fs.reduce((m, f) => Math.max(m, f.hotspot), 0),
        changedRecently: fs.some(recent), layer: 0,
      };
      nodes.push(n);
      for (const f of fs) nodeOf.set(f.path, n.id);
    }
    // Loose files fill the remaining room, the riskiest and most used first.
    const room = Math.max(0, MAX_NODES - nodes.length);
    const ranked = [...loose].sort((a, b) => (b.hotspot + b.fanIn / 20) - (a.hotspot + a.fanIn / 20) || a.path.localeCompare(b.path));
    for (const f of ranked.slice(0, room)) { const n = fileNode(f); nodes.push(n); nodeOf.set(f.path, n.id); }
  }
  nodes.sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind === "group" ? -1 : 1));
  const shownFiles = new Set(nodeOf.keys());
  const memberSet = new Set(members.map((f) => f.path));

  // ── Outside ──
  const parts = new Map(map.parts.map((p) => [p.id, p]));
  const outer = new Map<string, CodebaseFocusOuter>();
  const outerFor = (file: string): CodebaseFocusOuter | null => {
    const f = byPath.get(file);
    if (!f) return null;
    if (isTestFile(file)) return { id: "t:tests", kind: "tests", label: "Tests" };
    if (f.partId === partId) return { id: `r:${partId}`, kind: "rest", label: `Rest of ${partTitle(part)}`, partId };
    const p = parts.get(f.partId);
    return p ? { id: `p:${p.id}`, kind: "part", label: partTitle(p), partId: p.id } : null;
  };

  const weights = new Map<string, number>();
  const add = (s: string, t: string) => { const k = `${s}\u0000${t}`; weights.set(k, (weights.get(k) ?? 0) + 1); };
  const usedBy = new Set<string>();
  const uses = new Set<string>();
  const pkgCount = new Map<string, number>();

  for (const m of members) {
    const nm = nodeOf.get(m.path);
    if (!nm) continue;
    for (const t of imports.get(m.path) ?? []) {
      if (memberSet.has(t)) {
        const nt = nodeOf.get(t);
        if (nt && nt !== nm) add(nm, nt);
        continue;
      }
      const o = outerFor(t);
      if (!o || o.kind === "tests") continue;
      outer.set(o.id, o); uses.add(o.id); add(nm, o.id);
    }
    for (const s of importedBy.get(m.path) ?? []) {
      if (memberSet.has(s)) continue;
      const o = outerFor(s);
      if (!o) continue;
      outer.set(o.id, o); usedBy.add(o.id); add(o.id, nm);
    }
    for (const x of externals.get(m.path) ?? []) pkgCount.set(x, (pkgCount.get(x) ?? 0) + 1);
  }
  const topPkgs = [...pkgCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_PACKAGES).map(([x]) => x);
  for (const x of topPkgs) {
    const id = `x:${x}`;
    outer.set(id, { id, kind: "package", label: x });
    uses.add(id);
    for (const m of members) {
      const nm = nodeOf.get(m.path);
      if (nm && externals.get(m.path)?.has(x)) add(nm, id);
    }
  }

  const order = (ids: Set<string>) => [...ids].map((id) => outer.get(id)!).sort((a, b) => {
    const rank = (o: CodebaseFocusOuter) => (o.kind === "part" ? 0 : o.kind === "rest" ? 1 : o.kind === "tests" ? 2 : 3);
    return rank(a) - rank(b) || a.label.localeCompare(b.label);
  });

  const edges: CodebaseFocusEdge[] = [...weights.entries()].map(([k, weight]) => {
    const [source, target] = k.split("\u0000");
    return { source, target, weight };
  });

  // Columns inside the scope: each node sits left of what it uses.
  const inside = new Set(nodes.map((n) => n.id));
  const adj = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!inside.has(e.source) || !inside.has(e.target)) continue;
    if (!adj.has(e.source)) adj.set(e.source, new Set());
    adj.get(e.source)!.add(e.target);
  }
  const layers = dependencyLayers(nodes.map((n) => n.id), adj);
  for (const n of nodes) n.layer = layers.get(n.id) ?? 0;

  const base = partDir(partId);
  const crumbs: CodebaseFocus["crumbs"] = [{ label: partTitle(part), path: null }];
  if (drilled) {
    const rest = base ? drilled.slice(base.length + 1) : drilled;
    let acc = base;
    for (const seg of rest.split("/").filter(Boolean)) {
      acc = acc ? `${acc}/${seg}` : seg;
      crumbs.push({ label: seg, path: acc });
    }
  }

  return {
    folder: map.folder,
    partId,
    path: drilled,
    title: drilled ? `${partTitle(part)} / ${drilled.slice(base ? base.length + 1 : 0)}` : partTitle(part),
    summary: drilled ? null : part.annotation?.summary ?? null,
    crumbs,
    nodes,
    usedBy: order(usedBy),
    uses: order(uses),
    edges,
    hiddenFiles: members.length - shownFiles.size,
  };
}
