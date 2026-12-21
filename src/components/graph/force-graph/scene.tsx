"use client";

/**
 * Force graph: scene.
 *
 * Split out of `../ForceGraphCanvas.tsx`, which re-exports every part so
 * existing imports keep working.
 */
import { GRAPH_NODE_TYPES } from "../../../../shared/types/domain";
import { edgeStyle as sharedEdgeStyle, labelMaxLen, labelScreenPx, nodeRadius } from "../../../../shared/ui/graph";
import type { ThemeToken } from "../../../../shared/ui/graph";
import { tokenToCssVar } from "@/lib/viz/color";
import * as d3 from "d3";
import type { SimLink, SimNode } from "./canvas";

type VarReader = (varName: string) => string;

/** Resolve a shared graph theme token to a concrete CSS-var colour. */

export function tokenColor(read: VarReader, token: ThemeToken): string {
  return read(tokenToCssVar(token));
}

// ── simulation node/link shapes ──────────────────────────────────────────────

export type HullCache = { version: number; nodes: SimNode[]; hulls: [number, number][][] };

/** Compute padded convex hulls for every project cluster in a single pass. */

export function computeHulls(nodes: SimNode[]): [number, number][][] {
  const byProject = new Map<string, [number, number][]>();
  for (const n of nodes) {
    if (n.x == null || n.y == null) continue;
    const key = n.nodeType === "project" ? n.id : n.projectId;
    if (!key) continue;
    let pts = byProject.get(key);
    if (!pts) byProject.set(key, (pts = []));
    pts.push([n.x, n.y]);
  }
  const projectIds = new Set(nodes.filter((n) => n.nodeType === "project").map((n) => n.id));
  const out: [number, number][][] = [];
  for (const [pid, pts] of byProject) {
    if (!projectIds.has(pid) || pts.length < 3) continue;
    const hull = d3.polygonHull(pts);
    if (!hull) continue;
    let cx = 0, cy = 0;
    for (const [x, y] of hull) { cx += x; cy += y; }
    cx /= hull.length; cy /= hull.length;
    const pad = 22;
    out.push(hull.map(([x, y]) => {
      const dx = x - cx, dy = y - cy, m = Math.hypot(dx, dy) || 1;
      return [x + (dx / m) * pad, y + (dy / m) * pad] as [number, number];
    }));
  }
  return out;
}

/** Retained world-space geometry for edges and plain nodes (see draw). */

export type SceneCache = {
  version: number;
  nodes: SimNode[];
  sel: string | null;
  connected: Set<string> | null;
  themeSig: string;
  edges: { stroke: string; width: number; dash: boolean; path: Path2D }[];
  fills: { fill: string; path: Path2D }[];
  rings: { stroke: string; path: Path2D }[];
  /** Arrowheads of directed edges: tip position (world), heading and colour. Drawn at a fixed screen size. */
  arrows: { x: number; y: number; angle: number; fill: string }[];
};

export function buildScene(
  nodes: SimNode[],
  links: SimLink[],
  sel: string | null,
  connected: Set<string> | null,
  read: VarReader,
  alpha: (color: string, opacity: number) => string,
  nodeColor: (n: SimNode) => string,
  meta: { version: number; themeSig: string },
): SceneCache {
  // One path per distinct stroke style.
  const edgeBatches = new Map<string, { stroke: string; width: number; dash: boolean; path: Path2D }>();
  const arrows: SceneCache["arrows"] = [];
  for (const l of links) {
    const s = l.source as SimNode, tg = l.target as SimNode;
    if (s.x == null || s.y == null || tg.x == null || tg.y == null) continue;
    const st = l.look ? { token: l.look.token, opacity: l.look.opacity, dash: !!l.look.dash } : sharedEdgeStyle(l.edgeType);
    let op = st.opacity;
    if (s.look?.dim || tg.look?.dim) op *= 0.25;
    let w = l.look?.width ?? (l.edgeType === "wikilink" ? 1.6 : 1);
    if (l.edgeType === "semantic" && l.weight < 1) w = 0.5 + l.weight;
    if (sel) {
      const on = connected && connected.has(s.id) && connected.has(tg.id);
      op = on ? Math.max(op, 0.9) : op * 0.1;
      if (on) w *= 1.4;
    }
    const stroke = alpha(tokenColor(read, st.token), op);
    const key = `${stroke}|${w}|${st.dash ? 1 : 0}`;
    let b = edgeBatches.get(key);
    if (!b) edgeBatches.set(key, (b = { stroke, width: w, dash: st.dash, path: new Path2D() }));
    b.path.moveTo(s.x, s.y);
    b.path.lineTo(tg.x, tg.y);
    if (l.look?.directed) {
      // The head stops at the target node's rim, not its centre.
      const dx = tg.x - s.x, dy = tg.y - s.y, len = Math.hypot(dx, dy);
      if (len > 0) {
        const rim = radiusOf(tg) + 1.5;
        arrows.push({ x: tg.x - (dx / len) * rim, y: tg.y - (dy / len) * rim, angle: Math.atan2(dy, dx), fill: stroke });
      }
    }
  }

  // Plain circles batched by fill; the selected node is drawn separately
  // (with its glow), the hovered one is simply redrawn on top.
  const fillBatches = new Map<string, Path2D>();
  const ringBatches = new Map<string, Path2D>();
  for (const n of nodes) {
    if (n.x == null || n.y == null) continue;
    if (n.look?.ring) {
      const stroke = tokenColor(read, n.look.ring);
      let rp = ringBatches.get(stroke);
      if (!rp) ringBatches.set(stroke, (rp = new Path2D()));
      const rr = radiusOf(n) + 3.5;
      rp.moveTo(n.x + rr, n.y);
      rp.arc(n.x, n.y, rr, 0, 2 * Math.PI);
    }
    if (n.id === sel) continue;
    const dim = !!n.look?.dim || (!!sel && connected != null && !connected.has(n.id));
    const fill = alpha(nodeColor(n), dim ? 0.22 : 0.92);
    let p = fillBatches.get(fill);
    if (!p) fillBatches.set(fill, (p = new Path2D()));
    const r = radiusOf(n);
    p.moveTo(n.x + r, n.y);
    p.arc(n.x, n.y, r, 0, 2 * Math.PI);
  }

  return {
    version: meta.version,
    nodes,
    sel,
    connected,
    themeSig: meta.themeSig,
    edges: [...edgeBatches.values()],
    fills: [...fillBatches].map(([fill, path]) => ({ fill, path })),
    rings: [...ringBatches].map(([stroke, path]) => ({ stroke, path })),
    arrows,
  };
}

/** Current positions by node id (nodes the layout hasn't placed yet are skipped). */

export function positionsOf(nodes: SimNode[]): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  for (const n of nodes) if (n.x != null && n.y != null) out.set(n.id, { x: n.x, y: n.y });
  return out;
}

export const radiusOf = (n: SimNode) => n.look?.radius ?? nodeRadius(n.nodeType);

const NODE_TYPES = GRAPH_NODE_TYPES;
/** Largest label font size (screen px, before font scale). */

export const LABEL_MAX_SCREEN_PX = Math.max(...NODE_TYPES.map((t) => labelScreenPx(t)));
/** Conservative widest label (screen px, before font scale): longest allowed text × ~0.62em per char. */

export const LABEL_MAX_SCREEN_W = Math.max(...NODE_TYPES.map((t) => labelMaxLen(t, true) * labelScreenPx(t) * 0.62));
/** Largest hit radius any node can have (biggest node radius + 6px slop). */

export const PICK_REACH = Math.max(...NODE_TYPES.map((t) => nodeRadius(t))) + 6;

/** Node count above which the canvas shades at reduced DPR (see draw). */

const LARGE_DPR_NODES = 400;
/** Reduced DPR cap for large graphs — roughly a quarter of the pixels per
 *  frame for imperceptible softness. Single place the cap is defined; both
 *  the draw routine and the sizing effect derive from it. */

export function dprFor(nodeCount: number, moving = false): number {
  // While the view moves on a large graph, shade at 1x: fill cost scales with
  // pixels, and the frame after the motion stops redraws at the resting DPR.
  if (moving && nodeCount > LARGE_DPR_NODES) return 1;
  return Math.min(nodeCount > LARGE_DPR_NODES ? 1.25 : 2, window.devicePixelRatio || 1);
}

/** Ease from the drawn positions to a newly posted layout (ms). */

export const TWEEN_MS = 350;
/** A new layout that moves no node further than this (screen px) snaps instead of easing. */

export const SNAP_PX = 3;

/** Largest on-screen distance (px at zoom `k`) between drawn nodes and `positions`. */

export function maxMoveOnScreen(nodes: SimNode[], positions: Float32Array, k: number): number {
  let max = 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.x == null || n.y == null) continue;
    const d = Math.hypot(positions[i * 2] - n.x, positions[i * 2 + 1] - n.y);
    if (d > max) max = d;
  }
  return max * k;
}

export const ZOOM_BTN_CLASS =
  "w-7 h-7 bg-[var(--surface)] border border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] shadow-elev-1";
