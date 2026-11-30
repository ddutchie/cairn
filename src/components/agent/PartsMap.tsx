"use client";

/**
 * PartsMap — the Architecture tab's default view (docs/plans/codebase-map.md).
 * The codebase as its main parts, laid out in dependency layers (foundations at
 * the bottom, each part above what it uses), with import links between them,
 * health findings beside, and the one-line descriptions coding agents and people
 * write. Everything structural comes from `agent:codebaseMap`, built without a
 * model from the index and git history.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight, FileCode, Pencil, X } from "lucide-react";
import type { CodebaseFinding, CodebaseFocus, CodebaseMap, CodebaseMapFile, CodebaseMapPart } from "../../../shared/types/codebase";
import { agentClient } from "@/lib/ipc/agent";
import { CairnEvents } from "@/lib/events";
import { useFontScale } from "@/lib/viz/hooks";
import { useCairnStore } from "@/store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { MicroLabel, SectionLabel } from "@/components/ui/labels";
import { RefreshSpin } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { PartFocus } from "./PartFocus";
import { assignPorts, Lanes, roundedPath, type Pt } from "./parts-routing";

interface Props {
  cwd: string;
  /** Bumped by the parent after a reindex so the map reloads. */
  refreshKey: number;
  onReindex: () => void;
  reindexing: boolean;
}

const CARD_W = 212;
const CARD_H = 104;
const GAP_X = 40;
const GAP_Y = 96;
const PAD = 24;
const PAD_Y = 48;
const MAX_PER_ROW = 6;

const fmt = (n: number) => n.toLocaleString("en-US");

function partTitle(p: CodebaseMapPart): string {
  return p.annotation?.name || p.label;
}

function hotspotColor(score: number): string | null {
  if (score >= 0.8) return "var(--danger)";
  if (score >= 0.5) return "var(--warning)";
  return null;
}

/** Absolute path for a root-relative file, using the root's separator. */
function absPath(root: string, rel: string): string {
  const sep = root.includes("\\") ? "\\" : "/";
  return `${root.replace(/[\\/]$/, "")}${sep}${rel.split("/").join(sep)}`;
}

function openFile(root: string, rel: string) {
  const abs = absPath(root, rel);
  useCairnStore.getState().openEditorFile(abs);
  window.dispatchEvent(CairnEvents.openFileAtLine(abs, 1));
}

// ── Layout ──────────────────────────────────────────────────────────────────

interface Placed { part: CodebaseMapPart; x: number; y: number; row: number; col: number }

/**
 * Rows from the highest layer down to layer 0. Within a layer, parts are
 * ordered by where the parts above that use them sit (one barycentre pass),
 * which keeps most links short and uncrossed. Long layers wrap.
 */
function layoutParts(map: CodebaseMap, cardH: number): { placed: Placed[]; width: number; height: number } {
  const byLayer = new Map<number, CodebaseMapPart[]>();
  for (const p of map.parts) {
    if (!byLayer.has(p.layer)) byLayer.set(p.layer, []);
    byLayer.get(p.layer)!.push(p);
  }
  const layers = [...byLayer.keys()].sort((a, b) => b - a);
  const usedBy = new Map<string, string[]>();
  for (const e of map.edges) {
    if (!usedBy.has(e.target)) usedBy.set(e.target, []);
    usedBy.get(e.target)!.push(e.source);
  }

  const xOf = new Map<string, number>();
  const placed: Placed[] = [];
  let y = PAD_Y;
  let width = 0;
  let rowIndex = 0;
  for (const layer of layers) {
    const parts = byLayer.get(layer)!;
    const score = (p: CodebaseMapPart) => {
      const xs = (usedBy.get(p.id) ?? []).map((s) => xOf.get(s)).filter((v): v is number => v != null);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Number.POSITIVE_INFINITY;
    };
    const ordered = [...parts].sort((a, b) => score(a) - score(b) || b.files - a.files || a.id.localeCompare(b.id));
    for (let i = 0; i < ordered.length; i += MAX_PER_ROW) {
      const row = ordered.slice(i, i + MAX_PER_ROW);
      row.forEach((part, j) => {
        const x = PAD + j * (CARD_W + GAP_X);
        xOf.set(part.id, x + CARD_W / 2);
        placed.push({ part, x, y, row: rowIndex, col: j });
        width = Math.max(width, x + CARD_W + PAD);
      });
      y += cardH + GAP_Y;
      rowIndex++;
    }
  }
  return { placed, width, height: y - GAP_Y + PAD_Y };
}

interface OverviewRoute { key: string; source: string; target: string; d: string; start: Pt; end: Pt; entersFromBelow: boolean; mutual: boolean; cycle: boolean; width: number }

/**
 * Right-angle links between rows: out of a port on the source's bottom, along
 * the gutter below its row, down a gap between columns when rows lie between
 * (or back up, for a link against the flow), along the gutter above the
 * target's row, and into a port on its top. Gutters and gaps hand out lanes so
 * parallel links don't draw over each other.
 */
export function routeOverview(map: CodebaseMap, placed: Placed[], cardH: number): OverviewRoute[] {
  const pos = new Map(placed.map((p) => [p.part.id, p]));
  const edges = map.edges.filter((e) => {
    const source = pos.get(e.source);
    const target = pos.get(e.target);
    if (!source || !target) return false;
    if (!e.mutual) return true;
    return source.row < target.row || (source.row === target.row && source.x < target.x);
  });
  const reverseEdges = new Map(map.edges.map((edge) => [`${edge.target}>${edge.source}`, edge]));
  const outEnds = new Map<string, Array<{ key: string; other: number }>>();
  const bottomEnds = new Map<string, Array<{ key: string; other: number }>>();
  const inEnds = new Map<string, Array<{ key: string; other: number }>>();
  for (const e of edges) {
    const s = pos.get(e.source)!, t = pos.get(e.target)!;
    const key = `${e.source}>${e.target}`;
    if (!outEnds.has(s.part.id)) outEnds.set(s.part.id, []);
    outEnds.get(s.part.id)!.push({ key, other: t.x });
    const targetEnds = s.row === t.row ? bottomEnds : inEnds;
    if (!targetEnds.has(t.part.id)) targetEnds.set(t.part.id, []);
    targetEnds.get(t.part.id)!.push({ key, other: s.x });
  }
  const outPort = new Map<string, number>();
  const inPort = new Map<string, number>();
  for (const [id, outgoing] of outEnds) {
    const bottom = assignPorts([...outgoing, ...(bottomEnds.get(id) ?? [])], pos.get(id)!.x, CARD_W);
    for (const { key } of outgoing) outPort.set(key, bottom.get(key)!);
    for (const { key } of bottomEnds.get(id) ?? []) inPort.set(key, bottom.get(key)!);
  }
  for (const [id, incoming] of bottomEnds) {
    if (outEnds.has(id)) continue;
    for (const [k, x] of assignPorts(incoming, pos.get(id)!.x, CARD_W)) inPort.set(k, x);
  }
  for (const [id, ends] of inEnds) for (const [k, x] of assignPorts(ends, pos.get(id)!.x, CARD_W)) inPort.set(k, x);

  const rowLanes = new Lanes(4, 8);
  const boundaryLanes = new Lanes(3, 5);
  const columnLanes = new Lanes(2, 7);
  const lastRow = placed.at(-1)?.row ?? 0;
  const gutterLane = (row: number) => {
    const boundary = row === -1 || row === lastRow;
    const gap = boundary ? PAD_Y : GAP_Y;
    const center = PAD_Y + row * (cardH + GAP_Y) + cardH + (row === -1 ? GAP_Y - gap / 2 : gap / 2);
    return center + (boundary ? boundaryLanes : rowLanes).next(`row${row}`);
  };
  /** x of the gap left of column `c` (0 is the left margin). */
  const gapX = (c: number) => c === 0 ? PAD / 2 : PAD + c * (CARD_W + GAP_X) - GAP_X / 2;

  return edges.map((e) => {
    const s = pos.get(e.source)!, t = pos.get(e.target)!;
    const key = `${e.source}>${e.target}`;
    const sx = outPort.get(key)!, sy = s.y + cardH;
    const sameRow = s.row === t.row;
    const tx = inPort.get(key)!, ty = t.y + (sameRow ? cardH : 0);
    let pts: Pt[];
    if (sameRow || t.row === s.row + 1) {
      const gy = gutterLane(s.row);
      pts = [[sx, sy], [sx, gy], [tx, gy], [tx, ty]];
    } else {
      const gy1 = gutterLane(s.row);
      const gy2 = gutterLane(t.row - 1);
      const c = Math.max(0, Math.round(((sx + tx) / 2 - PAD + GAP_X / 2) / (CARD_W + GAP_X)));
      const vx = gapX(c) + columnLanes.next(`col${c}`) * (c === 0 ? 0.65 : 1);
      pts = [[sx, sy], [sx, gy1], [vx, gy1], [vx, gy2], [tx, gy2], [tx, ty]];
    }
    return {
      key, source: e.source, target: e.target, d: roundedPath(pts, 7), start: [sx, sy], end: [tx, ty], entersFromBelow: sameRow, mutual: e.mutual,
      cycle: Boolean(e.cycle || (e.mutual && reverseEdges.get(key)?.cycle)),
      width: Math.min(2.5, 1 + Math.log2(e.weight + (e.mutual ? reverseEdges.get(key)?.weight ?? 0 : 0)) / 4),
    };
  });
}

// ── Component ───────────────────────────────────────────────────────────────

export function PartsMap({ cwd, refreshKey, onReindex, reindexing }: Props) {
  const fontScale = useFontScale();
  const [map, setMap] = useState<CodebaseMap | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  /** Folder inside the selected part the focus view has opened, or null for the whole part. */
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const [focusData, setFocusData] = useState<CodebaseFocus | null>(null);

  const selectPart = useCallback((id: string | null) => {
    setSelected(id);
    setFocusPath(null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setMap(await agentClient.codebaseMap(cwd));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reload when the folder changes or after a reindex
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!selected || !map) return;
    let cancelled = false;
    agentClient.codebaseFocus(cwd, selected, focusPath).then(
      (d) => { if (!cancelled) setFocusData(d); },
      (e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { cancelled = true; };
  }, [cwd, selected, focusPath, map]);

  /** Resolves true once saved, so an editor stays open with its text when saving fails. */
  const saveAnnotation = useCallback(async (item: { part?: string; path?: string; name?: string | null; summary: string }): Promise<boolean> => {
    try {
      const result = await agentClient.codebaseAnnotate(cwd, [item]);
      if (result.saved === 0) {
        // Skipped (say the part or file left the map): keep the draft and say why.
        setError(result.skipped[0] ? `Not saved: ${result.skipped[0].reason}.` : "Not saved.");
        return false;
      }
      setError(null);
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }, [cwd, load]);

  const cardH = Math.round(CARD_H * fontScale);
  const layout = useMemo(() => (map ? layoutParts(map, cardH) : null), [map, cardH]);
  const routes = useMemo(() => (map && layout ? routeOverview(map, layout.placed, cardH) : []), [map, layout, cardH]);
  const focus = hovered;
  const linked = useMemo(() => {
    const s = new Set<string>();
    if (!map || !focus) return s;
    for (const e of map.edges) {
      if (e.source === focus) s.add(e.target);
      if (e.target === focus) s.add(e.source);
    }
    return s;
  }, [map, focus]);

  if (loading && !map) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-[var(--text-tertiary)] gap-2">
        <RefreshSpin size={14} /> Building the map…
      </div>
    );
  }
  if (error && !map) {
    return <div className="flex-1 p-6 text-sm text-[var(--danger)]">{error}</div>;
  }
  if (!map || !layout) return null;
  if (map.parts.length === 0) {
    return <EmptyState icon={FileCode} title="No code files in the index" description="Reindex after adding code to see its parts here." />;
  }

  // An index built before the map existed has no imports or line counts yet.
  const needsReindex = map.files.length > 0 && map.files.every((f) => f.lines === 0);
  const selectedPart = selected ? map.parts.find((p) => p.id === selected) ?? null : null;
  // The last focus fetched for this part; a drill-in loads in the background over it.
  const shownFocus = selectedPart && focusData?.partId === selectedPart.id ? focusData : null;

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      <div className="flex-1 min-w-0 flex flex-col">
        {needsReindex && (
          <div className="flex items-center gap-3 px-4 py-2 text-xs border-b border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--warning)_8%,transparent)]">
            <span className="text-[var(--text-secondary)]">This index was built before the map, so it has no imports yet. Reindex to draw the links.</span>
            <Button size="xs" onClick={onReindex} disabled={reindexing} className="gap-1 ml-auto">
              <RefreshSpin size={12} spinning={reindexing} /> Reindex
            </Button>
          </div>
        )}
        {error && <div className="px-4 py-2 text-xs text-[var(--danger)] border-b border-[var(--border-subtle)]">{error}</div>}
        {selectedPart && (
          <nav aria-label="Map location" className="flex items-center gap-1 px-4 py-2 text-xs border-b border-[var(--border-subtle)] flex-shrink-0 min-w-0">
            <button type="button" className="text-[var(--accent)] hover:underline flex-shrink-0" onClick={() => selectPart(null)}>All parts</button>
            {(shownFocus ? shownFocus.crumbs : [{ label: partTitle(selectedPart), path: null }]).map((c, i, all) => (
              <span key={c.path ?? "."} className="flex items-center gap-1 min-w-0">
                <ChevronRight size={12} className="text-[var(--text-tertiary)] flex-shrink-0" />
                {i === all.length - 1 ? (
                  <span className="text-[var(--text-primary)] truncate">{c.label}</span>
                ) : (
                  <button type="button" className="text-[var(--accent)] hover:underline truncate" onClick={() => setFocusPath(c.path)}>{c.label}</button>
                )}
              </span>
            ))}
          </nav>
        )}
        {selectedPart ? (
          <div className="flex-1 min-h-0 overflow-auto">
            {shownFocus ? (
              <PartFocus
                focus={shownFocus}
                fontScale={fontScale}
                onOpenPart={(id) => (id === selectedPart.id ? setFocusPath(null) : selectPart(id))}
                onDrill={setFocusPath}
                onOpenFile={(p) => openFile(map.folder, p)}
              />
            ) : (
              <div className="p-6 flex items-center gap-2 text-sm text-[var(--text-tertiary)]">
                <RefreshSpin size={14} /> Opening {partTitle(selectedPart)}…
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-auto">
            <div className="relative" style={{ width: layout.width, height: layout.height }}>
              <svg className="absolute inset-0 pointer-events-none" width={layout.width} height={layout.height} aria-hidden>
                {routes.map((r) => {
                  const on = focus != null && (r.source === focus || r.target === focus);
                  const stroke = r.cycle ? "var(--danger)" : on ? "var(--accent)" : "var(--text-tertiary)";
                  const arrowBase = r.end[1] + (r.entersFromBelow ? 8 : -8);
                  return (
                    <g key={r.key} opacity={focus == null ? (r.cycle ? 0.55 : 0.3) : on ? 1 : 0.06}>
                      <path d={r.d} fill="none" stroke={stroke} strokeWidth={r.width} />
                      <polygon fill={stroke} points={`${r.end[0]},${r.end[1]} ${r.end[0] - 4},${arrowBase} ${r.end[0] + 4},${arrowBase}`} />
                      {r.mutual && <polygon fill={stroke} points={`${r.start[0]},${r.start[1]} ${r.start[0] - 4},${r.start[1] + 8} ${r.start[0] + 4},${r.start[1] + 8}`} />}
                    </g>
                  );
                })}
              </svg>
              {layout.placed.map(({ part, x, y }) => (
                <PartCard
                  key={part.id}
                  part={part}
                  x={x}
                  y={y}
                  height={cardH}
                  dimmed={focus != null && focus !== part.id && !linked.has(part.id)}
                  onHover={setHovered}
                  onSelect={selectPart}
                />
              ))}
            </div>
          </div>
        )}
        <div className="px-4 py-1.5 text-2xs text-[var(--text-tertiary)] border-t border-[var(--border-subtle)] flex-shrink-0">
          {selectedPart
            ? "Arrows point toward the imported files or parts. Hover or focus a card to trace its links."
            : map.edges.length
              ? "Arrows point toward dependencies. Two arrowheads mark reciprocal imports. Red marks a file-level import cycle."
              : map.files.some((file) => file.fanOut > 0)
                ? "Resolved dependencies stay within parts. Open a part to see its file links."
                : "No dependencies resolved between indexed files."}
        </div>
      </div>

      <aside className="w-80 flex-shrink-0 border-l border-[var(--border)] overflow-y-auto hidden md:block">
        {selectedPart ? (
          <PartPanel
            map={map}
            part={selectedPart}
            onClose={() => selectPart(null)}
            onSelectPart={selectPart}
            onSave={saveAnnotation}
          />
        ) : (
          <HealthPanel map={map} onSelectPart={selectPart} />
        )}
      </aside>
    </div>
  );
}

// ── Cards ───────────────────────────────────────────────────────────────────

function PartCard({ part, x, y, height, dimmed, onHover, onSelect }: {
  part: CodebaseMapPart; x: number; y: number; height: number; dimmed: boolean;
  onHover: (id: string | null) => void; onSelect: (id: string) => void;
}) {
  const heat = hotspotColor(part.hotspot);
  return (
    <button
      type="button"
      className={cn(
        "absolute text-left rounded-lg border px-3 py-2 flex flex-col gap-1 transition-[opacity,box-shadow,border-color]",
        "bg-[var(--surface-2)] shadow-elev-1 hover:shadow-elev-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
        "border-[var(--border-subtle)]",
        dimmed && "opacity-40",
      )}
      style={{ left: x, top: y, width: CARD_W, height }}
      onMouseEnter={() => onHover(part.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(part.id)}
      onBlur={() => onHover(null)}
      onClick={() => onSelect(part.id)}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="text-sm font-medium text-[var(--text-primary)] truncate">{partTitle(part)}</span>
        {heat && (
          <Tooltip content={`Hotspot: one of its files changes often and is large (${Math.round(part.hotspot * 100)}%)`}>
            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: heat }} />
          </Tooltip>
        )}
      </div>
      {part.annotation?.name && <span className="font-mono text-2xs text-[var(--text-tertiary)] truncate">{part.label}</span>}
      <span className={cn("text-xs line-clamp-2 leading-snug", part.annotation ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]")}>
        {part.annotation?.summary ?? "No description yet"}
      </span>
      <span className="mt-auto text-2xs text-[var(--text-tertiary)] tabular-nums flex items-center gap-2">
        <span>{fmt(part.files)} files</span>
        <span>{fmt(part.lines)} lines</span>
        {part.stale > 0 && <span className="text-[var(--warning)]">{part.stale} out of date</span>}
      </span>
    </button>
  );
}

// ── Side panels ─────────────────────────────────────────────────────────────

const FINDING_GROUPS: Array<{ kind: CodebaseFinding["kind"]; label: string }> = [
  { kind: "hotspot", label: "Hotspots" },
  { kind: "cycle", label: "Import cycles" },
  { kind: "large-file", label: "Large files" },
  { kind: "hub", label: "Hubs" },
  { kind: "orphan", label: "Nothing imports these" },
];

function HealthPanel({ map, onSelectPart }: { map: CodebaseMap; onSelectPart: (id: string) => void }) {
  const { coverage } = map;
  const partOf = useMemo(() => new Map(map.files.map((f) => [f.path, f.partId])), [map]);
  return (
    <div className="p-4 space-y-6">
      <section className="space-y-1.5">
        <SectionLabel>Descriptions</SectionLabel>
        <p className="text-xs text-[var(--text-secondary)] tabular-nums">
          {fmt(coverage.partsDescribed)} of {fmt(coverage.parts)} parts and {fmt(coverage.filesDescribed)} of {fmt(coverage.files)} files
          {coverage.filesStale > 0 ? `, ${fmt(coverage.filesStale)} out of date` : ""}.
        </p>
        <p className="text-2xs text-[var(--text-tertiary)] leading-relaxed">
          Coding agents describe the parts and files they read as they work. Click a part to read or edit its description.
        </p>
      </section>

      {map.cppIncludes && (
        <section className="space-y-1.5">
          <SectionLabel>C and C++ includes</SectionLabel>
          <p className="text-xs text-[var(--text-secondary)] tabular-nums">
            {fmt(map.cppIncludes.resolved)} linked · {fmt(map.cppIncludes.unresolved)} unresolved
          </p>
          {map.cppIncludes.unresolved > 0 && (
            <p className="text-2xs text-[var(--text-tertiary)]">
              Unresolved includes can point to engine or system headers, use custom include paths, or match multiple files.
            </p>
          )}
        </section>
      )}

      <section className="space-y-3">
        <SectionLabel>Health</SectionLabel>
        {!map.hasGit && <p className="text-2xs text-[var(--text-tertiary)]">No git history here, so hotspots aren&apos;t shown.</p>}
        {map.findings.length === 0 && <p className="text-xs text-[var(--text-tertiary)]">Nothing stands out.</p>}
        {FINDING_GROUPS.map(({ kind, label }) => {
          const items = map.findings.filter((f) => f.kind === kind);
          if (items.length === 0) return null;
          return (
            <div key={kind} className="space-y-1.5">
              <MicroLabel>{label}</MicroLabel>
              <ul className="space-y-2">
                {items.map((f) => (
                  <li key={f.id} className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2.5 py-2 space-y-1">
                    <div className="flex items-start gap-1.5">
                      <span
                        className="mt-1 w-1.5 h-1.5 rounded-full flex-shrink-0"
                        style={{ background: f.severity === "warn" ? "var(--warning)" : "var(--text-tertiary)" }}
                      />
                      <span className={cn("text-xs text-[var(--text-primary)] break-all", f.files.length === 1 && f.title === f.files[0] && "font-mono")}>
                        {f.title}
                      </span>
                    </div>
                    <p className="text-2xs text-[var(--text-tertiary)] leading-relaxed">{f.detail}</p>
                    {!(f.files.length === 1 && f.title === f.files[0]) && (
                      <div className="flex flex-col gap-0.5">
                        {f.files.slice(0, 8).map((p) => (
                          <FileLink key={p} root={map.folder} path={p} />
                        ))}
                        {f.files.length > 8 && <span className="text-2xs text-[var(--text-tertiary)]">and {f.files.length - 8} more</span>}
                      </div>
                    )}
                    <div className="flex gap-3">
                      <button type="button" className="text-2xs text-[var(--accent)] hover:underline" onClick={() => openFile(map.folder, f.files[0])}>
                        Open
                      </button>
                      {partOf.get(f.files[0]) && (
                        <button type="button" className="text-2xs text-[var(--accent)] hover:underline" onClick={() => onSelectPart(partOf.get(f.files[0])!)}>
                          Show part
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>
    </div>
  );
}

function FileLink({ root, path }: { root: string; path: string }) {
  return (
    <button type="button" className="text-left font-mono text-2xs text-[var(--text-secondary)] hover:text-[var(--accent)] truncate" onClick={() => openFile(root, path)}>
      {path}
    </button>
  );
}

function PartChips({ ids, map, onSelect }: { ids: Array<{ id: string; weight: number; mutual: boolean }>; map: CodebaseMap; onSelect: (id: string) => void }) {
  if (ids.length === 0) return <span className="text-2xs text-[var(--text-tertiary)]">None</span>;
  const byId = new Map(map.parts.map((p) => [p.id, p]));
  return (
    <div className="flex flex-wrap gap-1">
      {ids.map(({ id, weight, mutual }) => (
        <Tooltip key={id} content={`${fmt(weight)} import${weight === 1 ? "" : "s"}${mutual ? ", and it imports this part back" : ""}`}>
          <button
            type="button"
            onClick={() => onSelect(id)}
            className={cn(
              "rounded-md border px-1.5 py-0.5 text-2xs hover:border-[var(--accent)]",
              "border-[var(--border-subtle)] text-[var(--text-secondary)]",
            )}
          >
            {byId.get(id) ? partTitle(byId.get(id)!) : id}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

function AnnotationEditor({ initialName, initialSummary, withName, onSave, onCancel }: {
  initialName: string; initialSummary: string; withName: boolean;
  /** Resolves true when saved; the editor closes itself through the parent then. */
  onSave: (name: string, summary: string) => Promise<boolean>; onCancel: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [summary, setSummary] = useState(initialSummary);
  const [saving, setSaving] = useState(false);
  const save = async (n: string, s: string) => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(n, s);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => { e.preventDefault(); void save(name, summary); }}
    >
      {withName && <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Agent engine" maxLength={80} disabled={saving} />}
      <textarea
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
        placeholder="One sentence: what it does and why it exists"
        maxLength={400}
        rows={3}
        autoFocus
        readOnly={saving}
        className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)] resize-y"
      />
      <div className="flex gap-2">
        <Button type="submit" size="xs" variant="accent" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
        <Button type="button" size="xs" variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Button>
        {initialSummary && (
          <Button type="button" size="xs" variant="ghost" className="ml-auto" disabled={saving} onClick={() => void save("", "")}>Clear</Button>
        )}
      </div>
    </form>
  );
}

function PartPanel({ map, part, onClose, onSelectPart, onSave }: {
  map: CodebaseMap; part: CodebaseMapPart; onClose: () => void; onSelectPart: (id: string) => void;
  onSave: (item: { part?: string; path?: string; name?: string | null; summary: string }) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState<string | null>(null); // "part" or a file path
  // eslint-disable-next-line react-hooks/set-state-in-effect -- close any open editor when another part is selected
  useEffect(() => setEditing(null), [part.id]);

  const uses = map.edges.filter((e) => e.source === part.id).map((e) => ({ id: e.target, weight: e.weight, mutual: e.mutual }));
  const usedBy = map.edges.filter((e) => e.target === part.id).map((e) => ({ id: e.source, weight: e.weight, mutual: e.mutual }));
  const files = map.files
    .filter((f) => f.partId === part.id)
    .sort((a, b) => b.hotspot - a.hotspot || b.lines - a.lines || a.path.localeCompare(b.path));
  const dir = part.id === "." ? "" : part.id.replace(/\/\.$/, "");
  const shortPath = (p: string) => (dir && p.startsWith(`${dir}/`) ? p.slice(dir.length + 1) : p);

  return (
    <div className="p-4 space-y-5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-base text-[var(--text-primary)] break-words">{partTitle(part)}</h3>
          {part.annotation?.name && <div className="font-mono text-2xs text-[var(--text-tertiary)] break-all">{part.label}</div>}
        </div>
        <IconButton label="Close" size="sm" onClick={onClose}><X size={13} /></IconButton>
      </div>

      <section className="space-y-1.5">
        {editing === "part" ? (
          <AnnotationEditor
            withName
            initialName={part.annotation?.name ?? ""}
            initialSummary={part.annotation?.summary ?? ""}
            onCancel={() => setEditing(null)}
            onSave={async (name, summary) => {
              const ok = await onSave({ part: part.id, name: name || null, summary });
              if (ok) setEditing(null);
              return ok;
            }}
          />
        ) : (
          <div className="flex items-start gap-1.5">
            <p className={cn("text-sm leading-relaxed flex-1", part.annotation ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]")}>
              {part.annotation?.summary ?? "No description yet."}
              {part.annotation && (
                <span className="block text-2xs text-[var(--text-tertiary)] mt-0.5">
                  {part.annotation.source === "user" ? "Written by you" : "Written by an agent"}
                </span>
              )}
            </p>
            <IconButton label="Edit description" size="sm" onClick={() => setEditing("part")}><Pencil size={12} /></IconButton>
          </div>
        )}
      </section>

      <section className="space-y-1.5">
        <MicroLabel>Uses</MicroLabel>
        <PartChips ids={uses} map={map} onSelect={onSelectPart} />
      </section>
      <section className="space-y-1.5">
        <MicroLabel>Used by</MicroLabel>
        <PartChips ids={usedBy} map={map} onSelect={onSelectPart} />
      </section>
      {part.externals.length > 0 && (
        <section className="space-y-1.5">
          <MicroLabel>Packages</MicroLabel>
          <div className="flex flex-wrap gap-1">
            {part.externals.map((x) => (
              <span key={x} className="rounded-md bg-[var(--surface-3)] px-1.5 py-0.5 font-mono text-2xs text-[var(--text-secondary)]">{x}</span>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-1.5">
        <MicroLabel>{fmt(files.length)} files</MicroLabel>
        <ul className="space-y-1">
          {files.map((f) => (
            <FileRow
              key={f.path}
              root={map.folder}
              file={f}
              label={shortPath(f.path)}
              editing={editing === f.path}
              onEdit={() => setEditing(f.path)}
              onCancel={() => setEditing(null)}
              onSave={async (summary) => {
                // No name here: leaving it out keeps any name the file already has.
                const ok = await onSave({ path: f.path, summary });
                if (ok) setEditing(null);
                return ok;
              }}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

function FileRow({ root, file, label, editing, onEdit, onCancel, onSave }: {
  root: string; file: CodebaseMapFile; label: string; editing: boolean;
  onEdit: () => void; onCancel: () => void; onSave: (summary: string) => Promise<boolean>;
}) {
  const heat = hotspotColor(file.hotspot);
  const meta = [
    `${fmt(file.lines)} lines`,
    `${fmt(file.fanIn)} importer${file.fanIn === 1 ? "" : "s"}`,
    file.churn > 0 ? `${fmt(file.churn)} commit${file.churn === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <li className="group rounded-md px-2 py-1.5 hover:bg-[var(--surface-2)]">
      <div className="flex items-center gap-1.5 min-w-0">
        {heat && <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: heat }} />}
        <button type="button" className="font-mono text-xs text-[var(--text-primary)] hover:text-[var(--accent)] truncate text-left flex-1" onClick={() => openFile(root, file.path)}>
          {label}
        </button>
        <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          <IconButton label="Edit description" size="sm" onClick={onEdit}><Pencil size={11} /></IconButton>
        </span>
      </div>
      {editing ? (
        <div className="mt-1.5">
          <AnnotationEditor withName={false} initialName="" initialSummary={file.annotation?.summary ?? ""} onCancel={onCancel} onSave={(_n, s) => onSave(s)} />
        </div>
      ) : (
        <>
          {file.annotation && (
            <p className="text-2xs text-[var(--text-secondary)] leading-snug mt-0.5">
              {file.annotation.summary}
              {file.annotation.stale && <span className="text-[var(--warning)]"> (out of date: the file changed since)</span>}
            </p>
          )}
          <p className="text-2xs text-[var(--text-tertiary)] tabular-nums mt-0.5">{meta}</p>
        </>
      )}
    </li>
  );
}
