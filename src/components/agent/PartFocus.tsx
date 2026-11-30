"use client";

/**
 * PartFocus — one part of the codebase map, or a folder inside it, read left
 * to right: what uses it, what's inside it, and what it uses (other parts and
 * packages). Inside, each file or folder sits left of the ones it uses. Links
 * leave from ports on a card's right side and enter on the left, routed at
 * right angles through the gaps, so they read as wiring rather than a tangle.
 */

import { useMemo, useState } from "react";
import { FileCode, FlaskConical, Folder, Layers, Package, Undo2 } from "lucide-react";
import type { CodebaseFocus, CodebaseFocusNode, CodebaseFocusOuter } from "../../../shared/types/codebase";
import { cn } from "@/lib/utils";
import { assignPorts, Lanes, roundedPath, type Pt } from "./parts-routing";

interface Props {
  focus: CodebaseFocus;
  fontScale: number;
  onOpenPart: (partId: string) => void;
  onDrill: (path: string) => void;
  onOpenFile: (path: string) => void;
}

const OUT_W = 188;
const OUT_H = 34;
const OUT_GAP = 10;
const NODE_W = 236;
const NODE_H = 92;
const NODE_GAP = 16;
const COL_GAP = 104;
const PAD = 24;
const HEAD = 40;
const MAX_PER_COL = 7;

const fmt = (n: number) => n.toLocaleString("en-US");

interface Box { id: string; col: number; x: number; y: number; w: number; h: number }

interface Layout {
  boxes: Map<string, Box>;
  cols: Array<{ x: number; w: number }>;
  insideCols: [number, number];
  width: number;
  height: number;
  contentTop: number;
  contentBottom: number;
}

function layoutFocus(focus: CodebaseFocus, nodeH: number): Layout {
  // Inside columns: highest layer on the left, long layers wrapped.
  const byLayer = new Map<number, CodebaseFocusNode[]>();
  for (const n of focus.nodes) {
    if (!byLayer.has(n.layer)) byLayer.set(n.layer, []);
    byLayer.get(n.layer)!.push(n);
  }
  const insideCols: CodebaseFocusNode[][] = [];
  for (const layer of [...byLayer.keys()].sort((a, b) => b - a)) {
    const ns = byLayer.get(layer)!;
    for (let i = 0; i < ns.length; i += MAX_PER_COL) insideCols.push(ns.slice(i, i + MAX_PER_COL));
  }
  if (insideCols.length === 0) insideCols.push([]);

  const columns: Array<{ ids: string[]; w: number; h: number; gap: number }> = [
    { ids: focus.usedBy.map((o) => o.id), w: OUT_W, h: OUT_H, gap: OUT_GAP },
    ...insideCols.map((c) => ({ ids: c.map((n) => n.id), w: NODE_W, h: nodeH, gap: NODE_GAP })),
    { ids: focus.uses.map((o) => o.id), w: OUT_W, h: OUT_H, gap: OUT_GAP },
  ];

  // Order each column by where the things linking into it sit (one pass, left to right).
  const sources = new Map<string, string[]>();
  for (const e of focus.edges) {
    if (!sources.has(e.target)) sources.set(e.target, []);
    sources.get(e.target)!.push(e.source);
  }
  const yOf = new Map<string, number>();
  const heightOf = (c: (typeof columns)[number]) => c.ids.length * c.h + Math.max(0, c.ids.length - 1) * c.gap;
  const tallest = Math.max(1, ...columns.map(heightOf));
  const contentTop = PAD + HEAD;
  const boxes = new Map<string, Box>();
  const cols: Layout["cols"] = [];
  let x = PAD;
  columns.forEach((c, ci) => {
    if (ci > 0) {
      const score = (id: string) => {
        const ys = (sources.get(id) ?? []).map((s) => yOf.get(s)).filter((v): v is number => v != null);
        return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : Number.POSITIVE_INFINITY;
      };
      c.ids.sort((a, b) => score(a) - score(b));
    }
    let y = contentTop + (tallest - heightOf(c)) / 2;
    for (const id of c.ids) {
      boxes.set(id, { id, col: ci, x, y, w: c.w, h: c.h });
      yOf.set(id, y + c.h / 2);
      y += c.h + c.gap;
    }
    cols.push({ x, w: c.w });
    x += c.w + COL_GAP;
  });
  const contentBottom = contentTop + tallest;
  return {
    boxes, cols, insideCols: [1, columns.length - 2],
    width: x - COL_GAP + PAD, height: contentBottom + PAD + 28, contentTop, contentBottom,
  };
}

interface Route { key: string; source: string; target: string; d: string; ends: Pt[]; back: boolean; width: number }

function routeEdges(focus: CodebaseFocus, layout: Layout): Route[] {
  const { boxes, cols } = layout;
  const edges = focus.edges.filter((e) => boxes.has(e.source) && boxes.has(e.target));

  // Ports: links leave on the right and arrive on the left, ordered by the other end's height.
  const outEnds = new Map<string, Array<{ key: string; other: number }>>();
  const inEnds = new Map<string, Array<{ key: string; other: number }>>();
  for (const e of edges) {
    const s = boxes.get(e.source)!, t = boxes.get(e.target)!;
    const key = `${e.source}>${e.target}`;
    if (!outEnds.has(s.id)) outEnds.set(s.id, []);
    outEnds.get(s.id)!.push({ key, other: t.y + t.h / 2 });
    if (!inEnds.has(t.id)) inEnds.set(t.id, []);
    inEnds.get(t.id)!.push({ key, other: s.y + s.h / 2 });
  }
  const outPort = new Map<string, number>();
  const inPort = new Map<string, number>();
  for (const [id, ends] of outEnds) { const b = boxes.get(id)!; for (const [k, y] of assignPorts(ends, b.y, b.h)) outPort.set(k, y); }
  for (const [id, ends] of inEnds) { const b = boxes.get(id)!; for (const [k, y] of assignPorts(ends, b.y, b.h)) inPort.set(k, y); }

  const lanes = new Lanes(6, 7);
  const gapMid = (afterCol: number) => cols[afterCol].x + cols[afterCol].w + COL_GAP / 2;
  const mid = (layout.contentTop + layout.contentBottom) / 2;

  return edges.map((e) => {
    const s = boxes.get(e.source)!, t = boxes.get(e.target)!;
    const key = `${e.source}>${e.target}`;
    const sx = s.x + s.w, sy = outPort.get(key)!;
    const tx = t.x, ty = inPort.get(key)!;
    const back = t.col <= s.col;
    let pts: Pt[];
    if (!back && t.col === s.col + 1) {
      const lx = gapMid(s.col) + lanes.next(`gap${s.col}`);
      pts = [[sx, sy], [lx, sy], [lx, ty], [tx, ty]];
    } else {
      // Around the columns in between: out into the gap, along a gutter above or below, back into the target's gap.
      const x1 = gapMid(s.col) + lanes.next(`gap${s.col}`);
      const x2 = gapMid(t.col - 1) + lanes.next(`gap${t.col - 1}`);
      const below = back || (sy + ty) / 2 > mid;
      const gy = below
        ? layout.contentBottom + 18 + Math.abs(lanes.next("bottom"))
        : layout.contentTop - 18 - Math.abs(lanes.next("top"));
      pts = [[sx, sy], [x1, sy], [x1, gy], [x2, gy], [x2, ty], [tx, ty]];
    }
    return {
      key, source: e.source, target: e.target, d: roundedPath(pts, 7), ends: [[sx, sy], [tx, ty]], back,
      width: 1.25 + Math.min(1.75, Math.log2(e.weight + 1) * 0.45),
    };
  });
}

// ── Component ───────────────────────────────────────────────────────────────

export function PartFocus({ focus, fontScale, onOpenPart, onDrill, onOpenFile }: Props) {
  const [hovered, setHovered] = useState<string | null>(null);
  const nodeH = Math.round(NODE_H * fontScale);
  const layout = useMemo(() => layoutFocus(focus, nodeH), [focus, nodeH]);
  const routes = useMemo(() => routeEdges(focus, layout), [focus, layout]);
  const linked = useMemo(() => {
    const s = new Set<string>();
    if (!hovered) return s;
    for (const r of routes) {
      if (r.source === hovered) s.add(r.target);
      if (r.target === hovered) s.add(r.source);
    }
    return s;
  }, [routes, hovered]);

  const [firstInside, lastInside] = layout.insideCols;
  const insideX = layout.cols[firstInside].x;
  const insideRight = layout.cols[lastInside].x + layout.cols[lastInside].w;
  const lastCol = layout.cols[layout.cols.length - 1];

  const dim = (id: string) => hovered != null && hovered !== id && !linked.has(id);

  return (
    <div className="relative" style={{ width: layout.width, height: layout.height }}>
      <ColumnHeading x={layout.cols[0].x} w={OUT_W} label="Used by" />
      <ColumnHeading x={insideX} w={insideRight - insideX} label={`Inside ${focus.title}`} />
      <ColumnHeading x={lastCol.x} w={OUT_W} label="Uses" />

      <svg className="absolute inset-0 pointer-events-none" width={layout.width} height={layout.height} aria-hidden>
        {routes.map((r) => {
          const on = hovered != null && (r.source === hovered || r.target === hovered);
          const stroke = r.back ? "var(--danger)" : on ? "var(--accent)" : "var(--text-tertiary)";
          return (
            <g key={r.key} opacity={hovered == null ? (r.back ? 0.8 : 0.5) : on ? 1 : 0.08}>
              <path d={r.d} fill="none" stroke={stroke} strokeWidth={r.width} />
              {r.ends.map(([px, py], i) => (
                <circle key={i} cx={px} cy={py} r={2.75} fill="var(--background)" stroke={stroke} strokeWidth={1.25} />
              ))}
            </g>
          );
        })}
      </svg>

      {focus.usedBy.length === 0 && (
        <p className="absolute text-xs text-[var(--text-tertiary)]" style={{ left: layout.cols[0].x, top: layout.contentTop, width: OUT_W }}>
          Nothing outside uses it.
        </p>
      )}
      {focus.uses.length === 0 && (
        <p className="absolute text-xs text-[var(--text-tertiary)]" style={{ left: lastCol.x, top: layout.contentTop, width: OUT_W }}>
          It uses nothing outside itself.
        </p>
      )}

      {[...focus.usedBy, ...focus.uses].map((o) => {
        const b = layout.boxes.get(o.id);
        if (!b) return null;
        return <OuterChip key={`${b.col}:${o.id}`} outer={o} box={b} dimmed={dim(o.id)} onHover={setHovered} onOpenPart={onOpenPart} />;
      })}
      {focus.nodes.map((n) => {
        const b = layout.boxes.get(n.id);
        if (!b) return null;
        return (
          <NodeCard
            key={n.id}
            node={n}
            box={b}
            dimmed={dim(n.id)}
            onHover={setHovered}
            onClick={() => (n.kind === "group" ? onDrill(n.path) : onOpenFile(n.path))}
          />
        );
      })}

      {focus.hiddenFiles > 0 && (
        <p className="absolute text-2xs text-[var(--text-tertiary)]" style={{ left: insideX, top: layout.contentBottom + 40 }}>
          {fmt(focus.hiddenFiles)} more file{focus.hiddenFiles === 1 ? "" : "s"} not drawn. They&apos;re listed in the side panel.
        </p>
      )}
    </div>
  );
}

function ColumnHeading({ x, w, label }: { x: number; w: number; label: string }) {
  return (
    <div className="absolute flex items-center gap-2 text-xs text-[var(--text-tertiary)]" style={{ left: x, top: PAD, width: w }}>
      <span className="h-px flex-1 bg-[var(--border-subtle)]" />
      <span className="truncate max-w-[80%]">{label}</span>
      <span className="h-px flex-1 bg-[var(--border-subtle)]" />
    </div>
  );
}

const OUTER_ICON = { part: Layers, rest: Undo2, tests: FlaskConical, package: Package } as const;

function OuterChip({ outer, box, dimmed, onHover, onOpenPart }: {
  outer: CodebaseFocusOuter; box: Box; dimmed: boolean;
  onHover: (id: string | null) => void; onOpenPart: (partId: string) => void;
}) {
  const Icon = OUTER_ICON[outer.kind];
  const clickable = outer.partId != null;
  const className = cn(
    "absolute flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 text-xs text-[var(--text-secondary)] shadow-elev-1 transition-opacity",
    clickable && "hover:border-[var(--accent)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
    dimmed && "opacity-40",
  );
  const style = { left: box.x, top: box.y, width: box.w, height: box.h };
  const body = (
    <>
      <Icon size={13} className={cn("flex-shrink-0", outer.kind === "package" ? "text-[var(--text-tertiary)]" : "text-[var(--accent)]")} />
      <span className={cn("truncate", outer.kind === "package" && "font-mono")}>{outer.label}</span>
    </>
  );
  const hover = { onMouseEnter: () => onHover(outer.id), onMouseLeave: () => onHover(null) };
  return clickable ? (
    <button type="button" className={className} style={style} {...hover} onFocus={() => onHover(outer.id)} onBlur={() => onHover(null)} onClick={() => onOpenPart(outer.partId!)}>
      {body}
    </button>
  ) : (
    <div className={className} style={style} {...hover}>{body}</div>
  );
}

function NodeCard({ node, box, dimmed, onHover, onClick }: {
  node: CodebaseFocusNode; box: Box; dimmed: boolean; onHover: (id: string | null) => void; onClick: () => void;
}) {
  const Icon = node.kind === "group" ? Folder : FileCode;
  const heat = node.hotspot >= 0.8 ? "var(--danger)" : node.hotspot >= 0.5 ? "var(--warning)" : null;
  const fallback = node.kind === "group" ? `${fmt(node.files)} files, ${fmt(node.lines)} lines` : "No description yet";
  return (
    <button
      type="button"
      className={cn(
        "absolute text-left rounded-lg border bg-[var(--surface-2)] shadow-elev-1 hover:shadow-elev-2 px-3 py-2 flex flex-col gap-1 transition-[opacity,box-shadow,border-color]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
        node.changedRecently ? "border-[color-mix(in_srgb,var(--success)_55%,transparent)]" : "border-[var(--border-subtle)]",
        dimmed && "opacity-40",
      )}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onMouseEnter={() => onHover(node.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(node.id)}
      onBlur={() => onHover(null)}
      onClick={onClick}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="w-5 h-5 rounded flex items-center justify-center bg-[var(--surface-3)] flex-shrink-0">
          <Icon size={11} className="text-[var(--text-secondary)]" />
        </span>
        <span className={cn("text-sm font-medium text-[var(--text-primary)] truncate", !node.name && node.kind === "file" && "font-mono text-xs")}>
          {node.name || node.label}
        </span>
        {heat && <span className="w-2 h-2 rounded-full flex-shrink-0 ml-auto" style={{ background: heat }} />}
      </span>
      <span className={cn("text-xs leading-snug line-clamp-2", node.summary ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]")}>
        {node.summary ?? fallback}
      </span>
      <span className="mt-auto flex items-center gap-1.5 text-2xs">
        {node.kind === "group" && node.summary && <span className="text-[var(--text-tertiary)] tabular-nums">{fmt(node.files)} files</span>}
        {node.stale && <Badge tone="warning">Out of date</Badge>}
        {node.changedRecently && <Badge tone="success">Changed this week</Badge>}
      </span>
    </button>
  );
}

function Badge({ tone, children }: { tone: "success" | "warning"; children: React.ReactNode }) {
  return (
    <span
      className="ml-auto inline-flex items-center gap-1 rounded-full px-1.5 py-px"
      style={{ color: `var(--${tone})`, background: `color-mix(in srgb, var(--${tone}) 14%, transparent)` }}
    >
      <span className="w-1 h-1 rounded-full" style={{ background: `var(--${tone})` }} />
      {children}
    </span>
  );
}
