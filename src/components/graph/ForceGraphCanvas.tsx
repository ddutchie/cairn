"use client";

import React, { useRef, useEffect, useCallback, useState, useMemo } from "react";
import { GRAPH_NODE_TYPES } from "../../../shared/types/domain";
import { ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import * as d3 from "d3";
import type { GraphEdge, GraphNode, KnowledgeGraph } from "@/types";
import { createCssVarReader, createAlphaCache, tokenToCssVar } from "@/lib/viz/color";
import { useFontScale, useThemeRepaint, useContainerDims } from "@/lib/viz/hooks";
import {
  nodeTypeToken,
  nodeRadius,
  edgeStyle as sharedEdgeStyle,
  shouldShowLabel,
  labelScreenPx,
  labelMaxLen,
  type ThemeToken,
} from "../../../shared/ui/graph";
import type { LayoutLink } from "./force-layout";
import { planFocusPan, shouldAutoFit } from "./focus-pan";
import {
  createForceLayoutClient,
  rememberLayout,
  recallLayout,
  recallTopology,
  type ForceLayoutClient,
} from "./force-layout-client";
import { IconButton } from "@/components/ui/icon-button";

/** How one edge is drawn, overriding the style its type gets. */
export interface EdgeLook {
  token: ThemeToken;
  opacity: number;
  dash?: boolean;
  /** Stroke width in world px (default 1). */
  width?: number;
  /** Draw an arrowhead at the target end (source acts on target: "manages", "mentors"). */
  directed?: boolean;
}

/** How one node is drawn, overriding the style its type gets. */
export interface NodeLook {
  token?: ThemeToken;
  radius?: number;
  /** Always label this node, whatever the label mode and zoom. */
  label?: boolean;
  /** Hold this node at the centre of the layout. */
  pin?: boolean;
  /** Draw a ring in this colour just outside the node (People "Bridges": someone's only route to others). */
  ring?: ThemeToken;
  /** Fade this node, its label and its links (People view: outside the search or team filter). */
  dim?: boolean;
}

/**
 * Per-graph styling for callers whose edges and nodes mean more than their
 * type says (the People relationship map: a link kind, a former link, "me").
 * Called once per node/edge when the layout is rebuilt, never per frame, and
 * its results are part of the layout fingerprint.
 */
export interface ForceGraphStyling {
  edge?: (e: GraphEdge) => EdgeLook | undefined;
  node?: (n: GraphNode) => NodeLook | undefined;
  /** Text shown when the pointer rests on the edge. */
  edgeText?: (e: GraphEdge) => string | undefined;
}

interface Props {
  graph: KnowledgeGraph;
  /** Optional per-node / per-edge look; see {@link ForceGraphStyling}. */
  styling?: ForceGraphStyling;
  /** A small, static picture inside a page: no zoom buttons, no wheel / drag
   *  navigation (so scrolling the page never zooms it), a tighter fit. */
  compact?: boolean;
  /** Drawn as if hovered (glow and label): the person a keyboard user has focused in a list beside the canvas. */
  focusNodeId?: string | null;
  selectedNodeId: string | null;
  onNodeClick: (node: GraphNode) => void;
  /** Right-click: the node under the cursor, or null for empty canvas. */
  onNodeContextMenu?: (node: GraphNode | null) => void;
  onBackgroundClick: () => void;
  labelMode: "smart" | "all" | "minimal";
  spacing: number;
  semanticThreshold?: number;
  /** Draw convex-hull outlines around each project cluster. */
  showHulls?: boolean;
  /** Remembers this graph's layout in memory under this key (e.g. the
   *  workspace), so reopening the view resumes from the last positions. */
  layoutKey?: string;
  /** Start from the positions remembered under this key without saving back
   *  to it — a neighbourhood starts where its nodes sat in the full graph. */
  seedLayoutKey?: string;
}

// ── colour helpers ──────────────────────────────────────────────────────────
// Colours are resolved through a per-frame `createCssVarReader()` — never a raw
// getComputedStyle per node/edge, which dominated frame time on large graphs.

type VarReader = (varName: string) => string;

/** Resolve a shared graph theme token to a concrete CSS-var colour. */
function tokenColor(read: VarReader, token: ThemeToken): string {
  return read(tokenToCssVar(token));
}

// ── simulation node/link shapes ──────────────────────────────────────────────

type SimNode = d3.SimulationNodeDatum & {
  id: string;
  title: string;
  nodeType: GraphNode["type"];
  projectId?: string;
  look?: NodeLook;
};
type SimLink = d3.SimulationLinkDatum<SimNode> & {
  edgeType: string;
  weight: number;
  look?: EdgeLook;
  text?: string;
};

/** Hull outline in world coords, cached until node positions next change. */
type HullCache = { version: number; nodes: SimNode[]; hulls: [number, number][][] };

/** Compute padded convex hulls for every project cluster in a single pass. */
function computeHulls(nodes: SimNode[]): [number, number][][] {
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
type SceneCache = {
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

function buildScene(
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
function positionsOf(nodes: SimNode[]): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  for (const n of nodes) if (n.x != null && n.y != null) out.set(n.id, { x: n.x, y: n.y });
  return out;
}

const radiusOf = (n: SimNode) => n.look?.radius ?? nodeRadius(n.nodeType);
const NODE_TYPES = GRAPH_NODE_TYPES;
/** Largest label font size (screen px, before font scale). */
const LABEL_MAX_SCREEN_PX = Math.max(...NODE_TYPES.map((t) => labelScreenPx(t)));
/** Conservative widest label (screen px, before font scale): longest allowed text × ~0.62em per char. */
const LABEL_MAX_SCREEN_W = Math.max(...NODE_TYPES.map((t) => labelMaxLen(t, true) * labelScreenPx(t) * 0.62));
/** Largest hit radius any node can have (biggest node radius + 6px slop). */
const PICK_REACH = Math.max(...NODE_TYPES.map((t) => nodeRadius(t))) + 6;

/** Node count above which the canvas shades at reduced DPR (see draw). */
const LARGE_DPR_NODES = 400;
/** Reduced DPR cap for large graphs — roughly a quarter of the pixels per
 *  frame for imperceptible softness. Single place the cap is defined; both
 *  the draw routine and the sizing effect derive from it. */
function dprFor(nodeCount: number, moving = false): number {
  // While the view moves on a large graph, shade at 1x: fill cost scales with
  // pixels, and the frame after the motion stops redraws at the resting DPR.
  if (moving && nodeCount > LARGE_DPR_NODES) return 1;
  return Math.min(nodeCount > LARGE_DPR_NODES ? 1.25 : 2, window.devicePixelRatio || 1);
}

/** Ease from the drawn positions to a newly posted layout (ms). */
const TWEEN_MS = 350;
/** A new layout that moves no node further than this (screen px) snaps instead of easing. */
const SNAP_PX = 3;

/** Largest on-screen distance (px at zoom `k`) between drawn nodes and `positions`. */
function maxMoveOnScreen(nodes: SimNode[], positions: Float32Array, k: number): number {
  let max = 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.x == null || n.y == null) continue;
    const d = Math.hypot(positions[i * 2] - n.x, positions[i * 2 + 1] - n.y);
    if (d > max) max = d;
  }
  return max * k;
}

const ZOOM_BTN_CLASS =
  "w-7 h-7 bg-[var(--surface)] border border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] shadow-elev-1";

function ForceGraphCanvasImpl({
  graph,
  styling,
  compact = false,
  focusNodeId = null,
  selectedNodeId,
  onNodeClick,
  onNodeContextMenu,
  onBackgroundClick,
  labelMode,
  spacing,
  semanticThreshold = 1,
  showHulls = true,
  layoutKey,
  seedLayoutKey,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fs = useFontScale();

  const dims = useContainerDims(containerRef);
  const dimsRef = useRef(dims);
  // eslint-disable-next-line react-hooks/refs -- keep latest value for ref-only consumers (render loop / fit)
  dimsRef.current = dims;
  const [hoveredEdgeText, setHoveredEdgeText] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
  // True until the first real fit-to-view has run, so we don't show a stale
  // top-left framing while the simulation is still settling.
  const didInitialFitRef = useRef(false);
  // Set once the user pans/zooms, so auto-fit stops fighting their navigation.
  const userInteractedRef = useRef(false);
  // Pan/zoom gestures (and zoom transitions) in progress. While anything is
  // moving, dashed edges are drawn solid (see draw).
  const gesturesRef = useRef(0);

  // Mutable refs the render loop reads without re-instantiating the simulation
  const transformRef = useRef<d3.ZoomTransform>(d3.zoomIdentity);
  const hoveredNodeRef = useRef<string | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const linksRef = useRef<SimLink[]>([]);
  const drawRef = useRef<() => void>(() => {});
  // rAF handle for the coalesced repaint (sim ticks, zoom events and hover all
  // request a frame; at most one paint happens per animation frame).
  const frameRef = useRef(0);
  // Bumped whenever positions change (each layout frame); lets the hull cache skip recomputation
  // while the layout is at rest (pan/zoom/hover repaints).
  const posVersionRef = useRef(0);
  const hullCacheRef = useRef<HullCache | null>(null);
  // Last wall-clock time the hulls were recomputed — hulls are throttled
  // separately from positions (see draw) so a settling graph doesn't pay a
  // polygonHull per project per 60fps tick.
  const hullTimeRef = useRef(0);
  // Retained edge/node geometry, rebuilt only when positions / selection / theme change.
  const sceneCacheRef = useRef<SceneCache | null>(null);
  // Last wall-clock auto-fit during settle — zoomFit every tick doubles the
  // per-frame work (transform + extra scheduled draw), so it's throttled.
  const lastFitRef = useRef(0);

  // Coalesce repaint requests (sim ticks, zoom events, hover) into ≤1 paint per
  // animation frame — d3's zoom and timer can each fire several times a frame.
  const scheduleDraw = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      drawRef.current();
    });
  }, []);
  // Clear the handle too: a cancelled frame leaves it set (React StrictMode
  // runs this cleanup in dev), and scheduleDraw would then ignore every request.
  useEffect(() => () => { cancelAnimationFrame(frameRef.current); frameRef.current = 0; }, []);
  const zoomRef = useRef<d3.ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);

  // ── fit-to-view (stable; reads live state from refs) ──
  // `animate`: false = jump, true = the default 400ms transition, a number =
  // that duration. `positions` fits a layout that hasn't been drawn yet
  // (x0, y0, x1, y1, … in node order) instead of the current node positions.
  const zoomFit = useCallback((animate: boolean | number = true, positions?: Float32Array) => {
    const canvas = canvasRef.current, zoom = zoomRef.current;
    if (!canvas || !zoom) return;
    const { width, height } = dimsRef.current;
    // Plain loop — spreading thousands of coords into Math.min/max is slow and
    // can overflow the call stack on very large graphs.
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const include = (x: number | undefined, y: number | undefined) => {
      if (x == null || y == null || Number.isNaN(x) || Number.isNaN(y)) return;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    if (positions) for (let i = 0; i < positions.length; i += 2) include(positions[i], positions[i + 1]);
    else for (const n of nodesRef.current) include(n.x, n.y);
    if (minX === Infinity) return;
    const gw = maxX - minX || 1, gh = maxY - minY || 1;
    const pad = compact ? 28 : 60;
    // A small graph must not blow up to fill the box: cap the scale in compact mode.
    const k = Math.max(0.2, Math.min(compact ? 1.6 : 4, Math.min(
      (width - pad * 2) / gw,
      (height - pad * 2) / gh,
    )));
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const tr = d3.zoomIdentity
      .translate(width / 2, height / 2)
      .scale(k)
      .translate(-cx, -cy);
    // Already framed: skip, so a no-op fit doesn't run a 400ms transition of
    // full redraws.
    const cur = transformRef.current;
    if (Math.abs(cur.k - tr.k) < 1e-3 * tr.k && Math.abs(cur.x - tr.x) < 0.5 && Math.abs(cur.y - tr.y) < 0.5) return;
    const sel = d3.select<HTMLCanvasElement, unknown>(canvas);
    if (animate) sel.transition().duration(animate === true ? 400 : animate).call(zoom.transform, tr);
    else sel.call(zoom.transform, tr);
  }, [compact]);

  // Keep latest prop values available to the render loop without re-creating it
  const propsRef = useRef({ selectedNodeId, labelMode, spacing, semanticThreshold, showHulls, compact, focusNodeId });
  // eslint-disable-next-line react-hooks/refs -- keep latest value for ref-only consumers (render loop / fit)
  propsRef.current = { selectedNodeId, labelMode, spacing, semanticThreshold, showHulls, compact, focusNodeId };

  // ── visible edges (semantic threshold) + degree map ──
  const visibleEdges = useMemo(
    () => graph.edges.filter((e) => e.type !== "semantic" || (e.weight ?? 1) >= semanticThreshold),
    [graph.edges, semanticThreshold],
  );

  const connectedNodeIds = useMemo(() => {
    if (!selectedNodeId) return null;
    const ids = new Set<string>([selectedNodeId]);
    for (const e of visibleEdges) {
      if (e.source === selectedNodeId) ids.add(e.target);
      if (e.target === selectedNodeId) ids.add(e.source);
    }
    return ids;
  }, [selectedNodeId, visibleEdges]);
  const connectedRef = useRef(connectedNodeIds);
  // eslint-disable-next-line react-hooks/refs -- keep latest value for ref-only consumers (render loop / fit)
  connectedRef.current = connectedNodeIds;

  // Stable fingerprints so the simulation only rebuilds when something it
  // copies into the sim nodes/links actually changes. Includes every field the
  // rebuild effect reads (node: id/type/projectId/title; link:
  // endpoints/type/weight) so renamed nodes, retyped/recoloured edges, etc.
  // refresh instead of showing stale data.
  // Memoised: these are O(nodes/edges) string builds and the component
  // re-renders on every edge-tooltip mouse move.
  const nodeLooks = useMemo(() => graph.nodes.map((n) => styling?.node?.(n)), [graph.nodes, styling]);
  const edgeLooks = useMemo(
    () => visibleEdges.map((e) => ({ look: styling?.edge?.(e), text: styling?.edgeText?.(e) })),
    [visibleEdges, styling],
  );
  const nodeFingerprint = useMemo(() => graph.nodes
    .map((n, i) => {
      const k = nodeLooks[i];
      return `${n.id}:${n.type}:${n.projectId ?? ""}:${n.title}${k ? `:${k.token ?? ""}/${k.radius ?? ""}/${k.label ? 1 : 0}/${k.pin ? 1 : 0}/${k.ring ?? ""}/${k.dim ? 1 : 0}` : ""}`;
    })
    .join(","), [graph.nodes, nodeLooks]);
  const edgeFingerprint = useMemo(() => visibleEdges
    .map((e, i) => {
      const { look, text } = edgeLooks[i];
      return `${e.source}-${e.target}:${e.type}:${e.weight ?? 1}${look ? `:${look.token}/${look.opacity}/${look.dash ? 1 : 0}/${look.width ?? ""}/${look.directed ? 1 : 0}` : ""}${text ? `:${text}` : ""}`;
    })
    .join(","), [visibleEdges, edgeLooks]);
  const looksRef = useRef({ nodeLooks, edgeLooks });
  // eslint-disable-next-line react-hooks/refs -- the rebuild effect reads the latest looks; the fingerprints decide when it runs
  looksRef.current = { nodeLooks, edgeLooks };

  // ── force layout (runs in a Web Worker; see force-layout.ts) ──
  const layoutRef = useRef<ForceLayoutClient | null>(null);
  // Increments per rebuild; ticks from an older layout are ignored.
  const genRef = useRef(0);
  // Spacing the running layout was built or last updated with.
  const layoutSpacingRef = useRef(spacing);
  // layoutKey the current nodes were laid out under (for remembering them).
  const layoutKeyUsedRef = useRef<string | undefined>(undefined);

  // Topology (nodes + links) of the running layout, and how far it got: only
  // a settled layout is remembered as resumable for that topology; one that
  // moved but never settled clears it; one that never moved (e.g. StrictMode's
  // throwaway unmount) leaves it alone.
  const topologyRef = useRef("");
  const layoutStateRef = useRef<"seeded" | "moving" | "settled">("seeded");
  const rememberCurrent = useCallback(() => {
    const key = layoutKeyUsedRef.current;
    if (!key) return;
    const state = layoutStateRef.current;
    rememberLayout(key, positionsOf(nodesRef.current), state === "settled" ? topologyRef.current : state === "moving" ? null : undefined);
  }, []);

  // ── ease into a new layout ──
  // The worker settles most layouts before posting (PRESETTLE_MS), so a
  // re-laid-out graph arrives in one jump. Nodes that were already on screen
  // ease from there to it; new nodes appear in place. Ticks that arrive
  // mid-ease retarget it, and the layout's end waits for the ease to finish.
  const tweenRef = useRef<{ gen: number; from: Float32Array; to: Float32Array; start: number; raf: number; endPending: boolean } | null>(null);
  const lastTickGenRef = useRef(0);
  const cancelTween = useCallback(() => {
    if (tweenRef.current) cancelAnimationFrame(tweenRef.current.raf);
    tweenRef.current = null;
  }, []);
  useEffect(() => cancelTween, [cancelTween]);

  // Pan to the keyboard-focused node (defined further down; a ref so the layout callbacks can call it).
  const revealFocusedRef = useRef<(interrupt: boolean) => void>(() => {});
  const revealTimerRef = useRef(0);
  const finishLayout = useCallback(() => {
    layoutStateRef.current = "settled";
    canvasRef.current?.setAttribute("data-layout", "settled");
    // Final animated fit once settled (a no-op when already framed).
    if (shouldAutoFit(userInteractedRef.current, compact)) zoomFit(true);
    didInitialFitRef.current = true;
    rememberCurrent();
    // A focus that landed before the first layout frame had no position to pan to: retry once the fit has landed.
    window.clearTimeout(revealTimerRef.current);
    if (propsRef.current.focusNodeId) revealTimerRef.current = window.setTimeout(() => revealFocusedRef.current(false), 450);
  }, [zoomFit, rememberCurrent, compact]);

  const startTween = useCallback((gen: number, from: Float32Array, to: Float32Array) => {
    const tw = { gen, from, to, start: performance.now(), raf: 0, endPending: false };
    const tick = () => {
      if (tweenRef.current !== tw) return;
      const t = Math.min(1, (performance.now() - tw.start) / TWEEN_MS);
      const e = d3.easeCubicOut(t);
      const nodes = nodesRef.current;
      for (let i = 0; i < nodes.length; i++) {
        const fx = tw.from[i * 2], fy = tw.from[i * 2 + 1];
        const tx = tw.to[i * 2], ty = tw.to[i * 2 + 1];
        nodes[i].x = Number.isNaN(fx) ? tx : fx + (tx - fx) * e;
        nodes[i].y = Number.isNaN(fy) ? ty : fy + (ty - fy) * e;
      }
      posVersionRef.current++;
      drawRef.current();
      if (t < 1) {
        tw.raf = requestAnimationFrame(tick);
        return;
      }
      tweenRef.current = null;
      // Redraw at rest so dashed edges get their dashes back (see draw).
      scheduleDraw();
      if (tw.endPending) finishLayout();
    };
    tweenRef.current = tw;
    tw.raf = requestAnimationFrame(tick);
  }, [finishLayout, scheduleDraw]);

  useEffect(() => {
    const client = createForceLayoutClient({
      onTick: (gen, positions) => {
        if (gen !== genRef.current) return;
        if (layoutStateRef.current === "seeded") layoutStateRef.current = "moving";
        const nodes = nodesRef.current;
        // A keyboard-focused node with no position yet gets its first one in this frame: check it next frame
        // (nodes have their positions by then, eased or not) instead of waiting for the layout to settle.
        const focusId = propsRef.current.focusNodeId;
        // Two frames: a tween started below assigns positions on its own first frame, which this must come after.
        if (focusId && nodes.some((n) => n.id === focusId && n.x == null)) requestAnimationFrame(() => requestAnimationFrame(() => revealFocusedRef.current(false)));
        const firstOfGen = lastTickGenRef.current !== gen;
        lastTickGenRef.current = gen;
        const tw = tweenRef.current;
        if (tw && tw.gen === gen) { tw.to = positions; return; }
        // Ease only when something visibly moves; a revisit re-heating a
        // settled layout shifts nodes by a pixel or two, and easing that is
        // a third of a second of invisible full redraws.
        if (firstOfGen && maxMoveOnScreen(nodes, positions, transformRef.current.k) > SNAP_PX) {
          const from = new Float32Array(nodes.length * 2);
          for (let i = 0; i < nodes.length; i++) {
            from[i * 2] = nodes[i].x ?? NaN;
            from[i * 2 + 1] = nodes[i].y ?? NaN;
          }
          // Frame where the graph is going, over the same time as the ease.
          if (!userInteractedRef.current && !didInitialFitRef.current) zoomFit(TWEEN_MS, positions);
          startTween(gen, from, positions);
          return;
        }
        for (let i = 0; i < nodes.length; i++) {
          nodes[i].x = positions[i * 2];
          nodes[i].y = positions[i * 2 + 1];
        }
        // Until the user takes control (or the first animated fit completes),
        // keep the whole graph framed — throttled (not every tick: each
        // zoomFit triggers its own scheduled draw, doubling per-frame work).
        if (!userInteractedRef.current && !didInitialFitRef.current) {
          const now = performance.now();
          if (now - lastFitRef.current > 200) {
            lastFitRef.current = now;
            zoomFit(false);
          }
        }
        posVersionRef.current++;
        scheduleDraw();
      },
      onEnd: (gen) => {
        if (gen !== genRef.current) return;
        const tw = tweenRef.current;
        if (tw && tw.gen === gen) tw.endPending = true;
        else finishLayout();
      },
    });
    layoutRef.current = client;
    return () => {
      // Mid-ease, remember where the layout is going rather than a halfway frame.
      const tw = tweenRef.current;
      if (tw) {
        const nodes = nodesRef.current;
        for (let i = 0; i < nodes.length; i++) { nodes[i].x = tw.to[i * 2]; nodes[i].y = tw.to[i * 2 + 1]; }
      }
      rememberCurrent();
      client.dispose();
      layoutRef.current = null;
    };
  }, [zoomFit, scheduleDraw, rememberCurrent, finishLayout, startTween]);

  // ── rebuild the layout when topology changes ──
  useEffect(() => {
    // Seed from the nodes already on screen, then from the layout this graph
    // had when the view was last open, so both edits and revisits re-heat
    // gently instead of starting from scratch.
    const sameKey = layoutKeyUsedRef.current === layoutKey;
    if (!sameKey) rememberCurrent();
    const current = sameKey ? positionsOf(nodesRef.current) : new Map<string, { x: number; y: number }>();
    const seedKey = layoutKey ?? seedLayoutKey;
    const recalled = seedKey ? recallLayout(seedKey) : undefined;
    // Revisiting the exact graph a remembered layout settled with (reopening
    // the view, leaving a neighbourhood): resume it rather than re-heat it.
    // Any edit changes the fingerprint, so edits still re-heat.
    // Spacing is part of the fingerprint: a layout settled at another spacing
    // is not the one to resume.
    const spacingNow = propsRef.current.spacing;
    const topology = `${nodeFingerprint}|${edgeFingerprint}|${spacingNow}`;
    // Resume only from the remembered snapshot itself, never from positions of
    // a different graph that is still easing on screen.
    const resume = !!layoutKey && recallTopology(layoutKey) === topology
      && !!recalled && graph.nodes.every((n) => recalled.has(n.id));
    layoutKeyUsedRef.current = layoutKey;
    topologyRef.current = topology;
    layoutStateRef.current = "seeded";

    const nodes: SimNode[] = graph.nodes.map((n, i) => {
      const p = resume ? recalled?.get(n.id) : current.get(n.id) ?? recalled?.get(n.id);
      return {
        id: n.id,
        title: n.title ?? "",
        nodeType: n.type,
        projectId: n.projectId,
        look: looksRef.current.nodeLooks[i],
        x: p?.x, y: p?.y,
      };
    });
    const indexById = new Map(nodes.map((n, i) => [n.id, i]));
    const links: SimLink[] = [];
    const layoutLinks: LayoutLink[] = [];
    for (let ei = 0; ei < visibleEdges.length; ei++) {
      const e = visibleEdges[ei];
      const si = indexById.get(e.source), ti = indexById.get(e.target);
      if (si == null || ti == null) continue;
      const { look, text } = looksRef.current.edgeLooks[ei];
      links.push({ source: nodes[si], target: nodes[ti], edgeType: e.type, weight: e.weight ?? 1, look, text });
      layoutLinks.push({ source: si, target: ti, edgeType: e.type });
    }

    cancelTween();
    nodesRef.current = nodes;
    linksRef.current = links;
    hullCacheRef.current = null;
    // Layout state for tests and benchmarks (tests/perf): "settling" until the
    // layout's end message, then "settled".
    canvasRef.current?.setAttribute("data-layout", "settling");
    posVersionRef.current++;
    scheduleDraw();

    layoutSpacingRef.current = spacingNow;
    layoutRef.current?.init({
      gen: ++genRef.current,
      nodes: nodes.map((n) => ({ id: n.id, nodeType: n.nodeType, projectId: n.projectId, x: n.x, y: n.y, pinned: n.look?.pin })),
      links: layoutLinks,
      spacing: spacingNow,
      resume,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeFingerprint, edgeFingerprint, layoutKey, seedLayoutKey]);

  // ── react to spacing changes without rebuilding the layout ──
  useEffect(() => {
    if (spacing === layoutSpacingRef.current) return;
    layoutSpacingRef.current = spacing;
    // The reheat un-settles the layout; it settles again (at this spacing) on
    // the layout's end, so an early close doesn't save a half-moved layout.
    topologyRef.current = topologyRef.current.replace(/\|[^|]*$/, `|${spacing}`);
    layoutStateRef.current = "moving";
    canvasRef.current?.setAttribute("data-layout", "settling");
    layoutRef.current?.setSpacing(spacing);
  }, [spacing]);

  // ── the draw routine ──
  const draw = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    frameRef.current = 0;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const connected = connectedRef.current;
    const nodes = nodesRef.current;
    const links = linksRef.current;
    const { width, height } = dimsRef.current;
    // A gesture, a zoom transition, or a layout easing in (see the dashes below).
    const moving = gesturesRef.current > 0 || tweenRef.current != null;
    const dpr = dprFor(nodes.length, moving);
    const t = transformRef.current;
    const { selectedNodeId: sel, labelMode: lm, showHulls: hulls, compact: small, focusNodeId: focused } = propsRef.current;
    const hovered = hoveredNodeRef.current;

    // Keep the backing store on the same DPR the draw uses: the node count can
    // cross the large-graph threshold (search, filter, project toggle) without
    // `dims` changing, which used to leave the canvas scaled/cropped and broke
    // hit testing until the next resize.
    const bw = Math.round(width * dpr), bh = Math.round(height * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    // One style read per frame (see createCssVarReader), memoised alpha strings.
    const read = createCssVarReader();
    const alpha = createAlphaCache();

    // Fully reset the transform and clear the ENTIRE backing store (in device
    // pixels) before painting. Clearing in CSS-pixel space after applying the
    // DPR transform can leave a strip unpainted, causing the smear/half-render.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.translate(t.x, t.y);
    ctx.scale(t.k, t.k);

    const bg = read("--background");
    const accent = read("--accent");
    const nodeColor = (n: SimNode) => tokenColor(read, n.look?.token ?? nodeTypeToken(n.nodeType));

    // Visible world-space rect (+ margin for glows/labels) — everything outside
    // it is culled so zoomed-in frames only pay for what's on screen.
    const margin = 40 / t.k + 20;
    const vx0 = -t.x / t.k - margin, vx1 = (width - t.x) / t.k + margin;
    const vy0 = -t.y / t.k - margin, vy1 = (height - t.y) / t.k + margin;
    const inView = (x: number, y: number) => x >= vx0 && x <= vx1 && y >= vy0 && y <= vy1;
    // Labels hang below their node and can be much wider than it, so a label
    // can still be on screen while its node centre is culled. Give labels their
    // own bounds: half the widest possible label sideways, and the label's
    // height above the top edge (a node just above the viewport shows its text).
    const labelHalfW = (LABEL_MAX_SCREEN_W * fs) / 2 / t.k;
    const labelH = (LABEL_MAX_SCREEN_PX * fs + 4) / t.k + 12;
    const inLabelView = (x: number, y: number) =>
      x >= vx0 - labelHalfW && x <= vx1 + labelHalfW && y >= vy0 - labelH && y <= vy1;

    // ── cluster hulls (recomputed at most ~5x/s while settling — a polygonHull
    // per project per 60fps tick dominated settle-time frames; a ≤200ms stale
    // hull during motion is imperceptible) ──
    if (hulls) {
      let cache = hullCacheRef.current;
      if (!cache || cache.nodes !== nodes) {
        // Topology change (or first paint): recompute immediately.
        hullTimeRef.current = performance.now();
        cache = { version: posVersionRef.current, nodes, hulls: computeHulls(nodes) };
        hullCacheRef.current = cache;
      } else if (cache.version !== posVersionRef.current && performance.now() - hullTimeRef.current > 200) {
        hullTimeRef.current = performance.now();
        cache = { version: posVersionRef.current, nodes, hulls: computeHulls(nodes) };
        hullCacheRef.current = cache;
      }
      const curve = d3.line().curve(d3.curveCatmullRomClosed.alpha(0.6)).context(ctx);
      ctx.fillStyle = alpha(accent, 0.05);
      ctx.strokeStyle = alpha(accent, 0.18);
      ctx.lineWidth = 1.2 / t.k;
      for (const hull of cache.hulls) {
        ctx.beginPath();
        curve(hull);
        ctx.fill();
        ctx.stroke();
      }
    }

    // ── edges + plain nodes — world-space Path2D batches, cached ──
    // Building these is O(edges + nodes) of JS (style lookup, string keys, path
    // commands). With positions at rest (pan / zoom / hover repaints) nothing in
    // them changes, so they're rebuilt only when positions, selection, topology
    // or theme do; a repaint then just replays the retained paths (the way the
    // 3D view keeps its geometry on the GPU) and the rasteriser culls
    // off-screen segments itself.
    const themeSig = `${bg}|${accent}|${read("--text-secondary")}`;
    let scene = sceneCacheRef.current;
    if (
      !scene ||
      scene.version !== posVersionRef.current ||
      scene.nodes !== nodes ||
      scene.sel !== sel ||
      scene.connected !== connected ||
      scene.themeSig !== themeSig
    ) {
      scene = buildScene(nodes, links, sel, connected, read, alpha, nodeColor, {
        version: posVersionRef.current,
        themeSig,
      });
      sceneCacheRef.current = scene;
    }

    // Dashed strokes are the costliest thing on the canvas: the rasteriser
    // cuts every dashed edge into short segments on every frame, which made
    // pan and zoom slow on graphs with ~1,000+ dashed edges. While the view is
    // moving (a gesture, a zoom transition, or a layout easing in) they're
    // drawn solid at half opacity, about the same ink, and get their dashes
    // back on the frame after the motion stops.
    const dashPattern = [3 / t.k, 3 / t.k];
    for (const b of scene.edges) {
      ctx.strokeStyle = b.stroke;
      ctx.lineWidth = b.width / t.k;
      if (b.dash && moving) {
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.5;
      } else {
        ctx.setLineDash(b.dash ? dashPattern : []);
        ctx.globalAlpha = 1;
      }
      ctx.stroke(b.path);
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    // Arrowheads keep their screen size at any zoom: 7px long, 5px wide.
    for (const a of scene.arrows) {
      if (!inView(a.x, a.y)) continue;
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(a.angle);
      ctx.scale(1 / t.k, 1 / t.k);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-7, -2.6);
      ctx.lineTo(-7, 2.6);
      ctx.closePath();
      ctx.fillStyle = a.fill;
      ctx.fill();
      ctx.restore();
    }
    for (const f of scene.fills) {
      ctx.fillStyle = f.fill;
      ctx.fill(f.path);
    }
    ctx.lineWidth = 2.2 / t.k;
    for (const rg of scene.rings) {
      ctx.strokeStyle = rg.stroke;
      ctx.stroke(rg.path);
    }

    // Labels need a per-frame visibility pass (they depend on zoom), so only
    // nodes near the viewport are collected. The selected / hovered nodes are
    // drawn on top with their glow.
    const highlighted: SimNode[] = [];
    const labelCandidates: SimNode[] = [];
    for (const n of nodes) {
      if (n.x == null || n.y == null) continue;
      if (inLabelView(n.x, n.y)) labelCandidates.push(n);
      if ((n.id === sel || n.id === hovered || n.id === focused) && inView(n.x, n.y)) highlighted.push(n);
    }
    for (const n of highlighted) {
      const r = radiusOf(n);
      const col = nodeColor(n);
      const isSel = n.id === sel;
      const dim = !isSel && (!!n.look?.dim || (!!sel && connected != null && !connected.has(n.id)));
      const g = ctx.createRadialGradient(n.x!, n.y!, r, n.x!, n.y!, r + 14);
      g.addColorStop(0, alpha(col, 0.35));
      g.addColorStop(1, alpha(col, 0));
      ctx.beginPath();
      ctx.arc(n.x!, n.y!, r + 14, 0, 2 * Math.PI);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(n.x!, n.y!, r, 0, 2 * Math.PI);
      ctx.fillStyle = isSel ? col : alpha(col, dim ? 0.22 : 0.92);
      ctx.fill();
      ctx.lineWidth = 1.6 / t.k;
      ctx.strokeStyle = col;
      ctx.stroke();
    }

    // ── labels (on top of every node so they're never covered) ──
    // Two passes: collect first, then paint. When many labels are visible the
    // text halo (strokeText) costs more than the fill — skipping it past a
    // cutoff roughly halves label time where the halo is visual noise anyway.
    // Highlighted labels (selected/hovered) always keep their halo.
    type LabelDraw = { x: number; y: number; font: string; text: string; fill: string; halo: boolean };
    const toDraw: LabelDraw[] = [];
    for (const n of labelCandidates) {
      const isSel = n.id === sel;
      const isHov = n.id === hovered || n.id === focused;
      // A compact picture cannot be zoomed, so its labels never wait for a zoom level.
      const showLabel = n.look?.label || (small && lm === "all") || shouldShowLabel({
        type: n.nodeType,
        isSelected: isSel,
        isHovered: isHov,
        labelMode: lm,
        zoom: t.k,
      });
      if (!showLabel) continue;
      const isProject = n.nodeType === "project";
      const isHighlight = isSel || isHov;
      const dim = !!n.look?.dim || (!!sel && connected != null && !connected.has(n.id));
      const r = radiusOf(n);
      const fontSize = (labelScreenPx(n.nodeType) * fs) / t.k;
      const maxLen = labelMaxLen(n.nodeType, isHighlight);
      const text = n.title.length > maxLen ? n.title.slice(0, maxLen - 1) + "…" : n.title;
      const font = `${(isProject || isHighlight) ? "600 " : ""}${fontSize}px ui-sans-serif, system-ui, sans-serif`;
      const fill = isHighlight && !isProject
        ? accent
        : dim
          ? alpha(read("--text-tertiary"), 0.5)
          : read(isProject ? "--text-primary" : "--text-secondary");
      toDraw.push({ x: n.x!, y: n.y! + r + 4 / t.k, font, text, fill, halo: isHighlight });
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4 / t.k;
    ctx.strokeStyle = bg;
    const skipHalo = toDraw.length > 80;
    let lastFont = "";
    for (const l of toDraw) {
      if (l.font !== lastFont) { ctx.font = l.font; lastFont = l.font; }
      if (!skipHalo || l.halo) ctx.strokeText(l.text, l.x, l.y);
      ctx.fillStyle = l.fill;
      ctx.fillText(l.text, l.x, l.y);
    }

    ctx.restore();
  }, [fs]);
  useEffect(() => { drawRef.current = draw; }, [draw]);


  // ── canvas sizing (DPR-aware) ──
  // Only touches the backing store when the size actually changes: assigning
  // canvas.width/height clears and reallocates it, which reads as a flash.
  // The DPR itself is owned by the draw routine (node count can cross the
  // large-graph threshold without a resize); this just repaints on resize.
  useEffect(() => {
    drawRef.current();
  }, [dims]);

  // A keyboard user moving through the list beside the canvas: if the focused node is
  // off-screen (or under the edge), pan to it so the highlight is actually visible. This
  // includes compact graphs: the fit stops shrinking at 0.2, so a large one can overflow.
  // Runs on a focus change and again when the layout settles (focus can land before the
  // first layout frame, when the node has no position yet).
  const revealFocused = useCallback((interrupt: boolean) => {
    const id = propsRef.current.focusNodeId;
    const canvas = canvasRef.current, zoom = zoomRef.current;
    if (!id || !canvas || !zoom) return;
    const selection = d3.select<HTMLCanvasElement, unknown>(canvas);
    // A pan to the previous person may still be running; stop it, then judge from where the view is now.
    if (interrupt) selection.interrupt();
    const node = nodesRef.current.find((n) => n.id === id);
    const { width, height } = dimsRef.current;
    if (planFocusPan(node, transformRef.current, width, height) !== "pan" || node?.x == null || node.y == null) return;
    // Moving the view to keep a focused node visible is not the user taking control of it (it would stop later refits).
    if (!compact) userInteractedRef.current = true;
    selection.transition().duration(300).call(zoom.translateTo, node.x, node.y);
  }, [compact]);
  useEffect(() => { revealFocusedRef.current = revealFocused; }, [revealFocused]);
  useEffect(() => { revealFocused(true); }, [focusNodeId, revealFocused]);
  useEffect(() => () => window.clearTimeout(revealTimerRef.current), []);

  // redraw whenever selection / threshold / hull-toggle / label-mode / font scale changes
  useEffect(() => { draw(); }, [selectedNodeId, focusNodeId, semanticThreshold, showHulls, labelMode, draw]);

  // Repaint after a theme change so the canvas picks up the new CSS-var colours.
  useThemeRepaint(drawRef);

  // ── zoom & pan ──
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const selection = d3.select<HTMLCanvasElement, unknown>(canvas);
    const zoom = d3.zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.2, 6])
      .on("zoom", (ev) => { transformRef.current = ev.transform; scheduleDraw(); })
      .on("start", (ev) => {
        gesturesRef.current++;
        // A pointer/wheel-driven zoom means the user has taken control; stop
        // auto-fitting on subsequent simulation ticks.
        if (ev.sourceEvent) userInteractedRef.current = true;
      })
      .on("end", () => {
        gesturesRef.current = Math.max(0, gesturesRef.current - 1);
        // Redraw at rest so dashed edges get their dashes back.
        if (gesturesRef.current === 0) scheduleDraw();
      });
    // Compact: the picture is fixed; the page keeps its wheel and drag.
    if (compact) zoom.filter(() => false);
    zoomRef.current = zoom;
    selection.call(zoom);
    // initial centering (instant) — fit happens once positions settle
    const init = d3.zoomIdentity.translate(dims.width / 2, dims.height / 2).scale(0.85);
    selection.call(zoom.transform, init);
    transformRef.current = init;
    // Seeded from a remembered layout (a revisit or a neighbourhood): frame it
    // straight away rather than drawing it off-centre until the layout lands.
    zoomFit(false);
    return () => { selection.on(".zoom", null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── hit testing for hover + click ──
  // Spatial index for hit testing, rebuilt only when positions changed (at most
  // once per sim tick) instead of scanning every node on every mouse move.
  const pickIndexRef = useRef<{ version: number; nodes: SimNode[]; tree: d3.Quadtree<SimNode> } | null>(null);
  const pick = useCallback((mx: number, my: number): SimNode | null => {
    const t = transformRef.current;
    const x = (mx - t.x) / t.k;
    const y = (my - t.y) / t.k;
    const nodes = nodesRef.current;
    let index = pickIndexRef.current;
    if (!index || index.version !== posVersionRef.current || index.nodes !== nodes) {
      const tree = d3.quadtree<SimNode>()
        .x((n) => n.x!)
        .y((n) => n.y!)
        .addAll(nodes.filter((n) => n.x != null && n.y != null));
      index = { version: posVersionRef.current, nodes, tree };
      pickIndexRef.current = index;
    }
    // Same rule as before (nearest node whose centre is within its radius + 6),
    // but only nodes inside the largest possible hit radius are examined.
    const reach = PICK_REACH;
    let best: SimNode | null = null;
    let bd = Infinity;
    index.tree.visit((quad, x0, y0, x1, y1) => {
      if (!quad.length) {
        let leaf: d3.QuadtreeLeaf<SimNode> | undefined = quad as d3.QuadtreeLeaf<SimNode>;
        do {
          const n = leaf.data;
          const d = Math.hypot(n.x! - x, n.y! - y);
          if (d < radiusOf(n) + 6 && d < bd) { bd = d; best = n; }
          leaf = leaf.next;
        } while (leaf);
      }
      return x0 > x + reach || x1 < x - reach || y0 > y + reach || y1 < y - reach;
    });
    return best;
  }, []);

  // Lookup from node-pair to the source edge (for section titles in the edge
  // tooltip). Memoised so hover doesn't pay an O(edges) scan per mousemove.
  const edgeMetaByPair = useMemo(() => {
    const m = new Map<string, (typeof graph.edges)[number]>();
    for (const e of graph.edges) {
      if (e.type !== "semantic") continue;
      m.set(`${e.source}›${e.target}`, e);
      m.set(`${e.target}›${e.source}`, e);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on edges identity; graph wrapper is stable via useMemo upstream
  }, [graph.edges]);

  // pick the nearest semantic edge for tooltip
  const pickEdge = useCallback((mx: number, my: number): SimLink | null => {
    const t = transformRef.current;
    const x = (mx - t.x) / t.k;
    const y = (my - t.y) / t.k;
    let best: SimLink | null = null;
    let bd = 6 / t.k;
    for (const l of linksRef.current) {
      if (l.edgeType !== "semantic" && !l.text) continue;
      const s = l.source as SimNode, e = l.target as SimNode;
      if (s.x == null || e.x == null) continue;
      // distance point→segment
      const dx = e.x! - s.x!, dy = e.y! - s.y!;
      const len2 = dx * dx + dy * dy || 1;
      let tt = ((x - s.x!) * dx + (y - s.y!) * dy) / len2;
      tt = Math.max(0, Math.min(1, tt));
      const px = s.x! + tt * dx, py = s.y! + tt * dy;
      const d = Math.hypot(px - x, py - y);
      if (d < bd) { bd = d; best = l; }
    }
    return best;
  }, []);

  const handleMouseMove = useCallback((ev: React.MouseEvent<HTMLDivElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
    const node = pick(mx, my);
    const prevHover = hoveredNodeRef.current;
    hoveredNodeRef.current = node ? node.id : null;
    canvas.style.cursor = node ? "pointer" : compact ? "default" : "grab";

    if (!node) {
      const edge = pickEdge(mx, my);
      if (edge?.text) {
        setHoveredEdgeText(edge.text);
        setTooltipPos({ x: mx + 12, y: my + 12 });
      } else if (edge) {
        const s = edge.source as SimNode, tg = edge.target as SimNode;
        const orig = edgeMetaByPair.get(`${s.id}›${tg.id}`);
        const left = orig?.sourceSectionTitle ? `${s.title} › ${orig.sourceSectionTitle}` : s.title;
        const right = orig?.targetSectionTitle ? `${tg.title} › ${orig.targetSectionTitle}` : tg.title;
        setHoveredEdgeText(`${left} ↔ ${right} · ${((edge.weight ?? 1) * 100).toFixed(0)}%`);
        setTooltipPos({ x: mx + 12, y: my + 12 });
      } else {
        // Unconditional clear: React bails out when the value is unchanged,
        // and this drops the hoveredEdgeText dep that recreated this callback.
        setHoveredEdgeText(null);
      }
    } else {
      setHoveredEdgeText(null);
    }

    if (prevHover !== hoveredNodeRef.current) scheduleDraw();
  }, [pick, pickEdge, edgeMetaByPair, scheduleDraw, compact]);

  const handleClick = useCallback((ev: React.MouseEvent<HTMLDivElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const node = pick(ev.clientX - rect.left, ev.clientY - rect.top);
    if (node) {
      const found = graph.nodes.find((n) => n.id === node.id);
      if (found) onNodeClick(found);
    } else {
      onBackgroundClick();
      setHoveredEdgeText(null);
    }
  }, [pick, graph.nodes, onNodeClick, onBackgroundClick]);

  const handleContextMenu = useCallback((ev: React.MouseEvent<HTMLDivElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !onNodeContextMenu) return;
    const rect = canvas.getBoundingClientRect();
    const node = pick(ev.clientX - rect.left, ev.clientY - rect.top);
    onNodeContextMenu(node ? graph.nodes.find((n) => n.id === node.id) ?? null : null);
  }, [pick, graph.nodes, onNodeContextMenu]);

  // ── zoom controls ──
  const zoomBy = useCallback((factor: number) => {
    const canvas = canvasRef.current, zoom = zoomRef.current;
    if (!canvas || !zoom) return;
    // A toolbar zoom is a deliberate user action — flag it so the settling
    // simulation's auto-fit doesn't override it (the D3 source-event handler
    // can't see programmatic transitions).
    userInteractedRef.current = true;
    d3.select<HTMLCanvasElement, unknown>(canvas).transition().duration(300).call(zoom.scaleBy, factor);
  }, []);

  return (
    <div
      ref={containerRef}
      className={compact ? "h-full w-full overflow-hidden relative" : "flex-1 overflow-hidden relative"}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => { hoveredNodeRef.current = null; setHoveredEdgeText(null); scheduleDraw(); }}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
    >
      <canvas ref={canvasRef} className="block" />

      {hoveredEdgeText && (
        <div
          className="pointer-events-none absolute z-20 px-3 py-1.5 rounded-md text-xs bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] shadow-elev-2 max-w-[280px] break-words"
          style={{ left: tooltipPos.x, top: tooltipPos.y }}
        >
          {hoveredEdgeText}
        </div>
      )}

      {/* Zoom controls */}
      {!compact && <div className="absolute bottom-4 right-4 flex flex-col gap-1">
        <IconButton
          label="Zoom in" tooltipSide="left"
          onClick={(e) => { e.stopPropagation(); zoomBy(1.4); }}
          className={ZOOM_BTN_CLASS}
        >
          <ZoomIn size={13} />
        </IconButton>
        <IconButton
          label="Zoom out" tooltipSide="left"
          onClick={(e) => { e.stopPropagation(); zoomBy(1 / 1.4); }}
          className={ZOOM_BTN_CLASS}
        >
          <ZoomOut size={13} />
        </IconButton>
        <IconButton
          label="Fit all" tooltipSide="left"
          onClick={(e) => { e.stopPropagation(); zoomFit(true); }}
          className={ZOOM_BTN_CLASS}
        >
          <Maximize2 size={13} />
        </IconButton>
      </div>}
    </div>
  );
}

// Memoised: KnowledgeGraphView re-renders on unrelated toolbar/store state;
// all props are memoised upstream, so this skips those renders entirely.
export const ForceGraphCanvas = React.memo(ForceGraphCanvasImpl);
