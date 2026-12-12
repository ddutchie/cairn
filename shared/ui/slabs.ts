/**
 * Layout for an isometric Cairn stack: the app icon's pile of square slabs, seen
 * from above at an angle. The first slab is the widest at the bottom; each later
 * one is narrower and sits on the one below. Pure and renderer-free, so both
 * apps draw from it: the iPhone first-run progress (`OnboardingStack`, Skia) and
 * any desktop stack (SVG). Tested in Node.
 *
 * A slab is a diamond (its top face) with two side faces hanging `depth` below
 * its lower edges. Coordinates are canvas px from the top left of a box sized for
 * the whole pile, so the box doesn't grow as slabs are added.
 */

export interface SlabOptions {
  /** Canvas width. */
  width: number;
  /** Corner-to-corner width of the bottom slab's top face. */
  base: number;
  /** How much narrower each slab is than the one under it. */
  taper: number;
  /** Thickness of a slab: how far its sides hang below the top face. */
  depth: number;
  /** Height of the top face as a share of its width (0.5 is true isometric-ish). */
  squash: number;
}

export const SLAB_DEFAULTS: SlabOptions = { width: 176, base: 152, taper: 18, depth: 17, squash: 0.52 };

export interface Slab {
  index: number;
  /** Centre of the top face. */
  cx: number;
  cy: number;
  /** Corner-to-corner width and height of the top face. */
  w: number;
  h: number;
  depth: number;
  /** The newest slab, drawn in the accent colour. */
  top: boolean;
}

export interface Point {
  x: number;
  y: number;
}

/** Narrowest a slab gets, however many steps there are. */
const MIN_W = 44;

/**
 * Thickness of slab `i`: its entry in `thickness` when given (a desktop stack can
 * weight each slab, say by how much it holds), otherwise the shared `depth`.
 */
function depthAt(i: number, opts: SlabOptions, thickness?: readonly number[]): number {
  const d = thickness?.[i];
  return typeof d === "number" && Number.isFinite(d) && d > 0 ? d : opts.depth;
}

function widthAt(i: number, opts: SlabOptions): number {
  return Math.max(MIN_W, opts.base - opts.taper * i);
}

/**
 * Where each slab's top-face centre sits relative to the bottom slab's (which is
 * at 0, with higher slabs at negative y), and the pile's top and bottom edges on
 * that scale. Every slab counts towards the top edge, because a thick slab low
 * down can stick up past thin ones above it.
 */
function pileExtents(total: number, opts: SlabOptions, thickness?: readonly number[]): { centres: number[]; top: number; bottom: number } {
  const centres: number[] = [];
  let cy = 0;
  let top = 0;
  for (let i = 0; i < total; i += 1) {
    if (i > 0) cy -= depthAt(i, opts, thickness);
    centres.push(cy);
    top = Math.min(top, cy - (widthAt(i, opts) * opts.squash) / 2);
  }
  const bottom = (opts.base * opts.squash) / 2 + depthAt(0, opts, thickness);
  return { centres, top, bottom };
}

/** Height of a box that holds `total` slabs, with optional per-slab thickness. */
export function slabStackHeight(total: number, opts: SlabOptions = SLAB_DEFAULTS, thickness?: readonly number[]): number {
  if (total <= 0) return 0;
  const { top, bottom } = pileExtents(total, opts, thickness);
  return bottom - top;
}

/**
 * The first `count` slabs of a pile of `total`, bottom first. The box is laid out
 * for all `total` so the bottom slab sits in the same place from the first step.
 * Each slab rests on the one below, so a thicker slab lifts everything above it;
 * `thickness` is optional, one entry per slab, and missing entries use `depth`.
 */
export function layoutSlabs(
  count: number,
  total: number,
  opts: SlabOptions = SLAB_DEFAULTS,
  thickness?: readonly number[],
): { slabs: Slab[]; height: number } {
  if (total <= 0) return { slabs: [], height: 0 };
  const n = Math.max(0, Math.min(count, total));
  const { centres, top, bottom } = pileExtents(total, opts, thickness);
  const slabs: Slab[] = [];
  for (let i = 0; i < n; i += 1) {
    const w = widthAt(i, opts);
    slabs.push({ index: i, cx: opts.width / 2, cy: centres[i] - top, w, h: w * opts.squash, depth: depthAt(i, opts, thickness), top: i === n - 1 });
  }
  return { slabs, height: bottom - top };
}

/**
 * The faces of a slab as closed polygons, for any renderer (Skia on iPhone, SVG
 * on desktop): `top` is the diamond's four corners (left, top, right, bottom),
 * `left` and `right` the side faces under it, and `outline` the six-point
 * silhouette of the whole slab.
 */
export function slabFaces(s: Slab): { top: Point[]; left: Point[]; right: Point[]; outline: Point[] } {
  const l = { x: s.cx - s.w / 2, y: s.cy };
  const t = { x: s.cx, y: s.cy - s.h / 2 };
  const r = { x: s.cx + s.w / 2, y: s.cy };
  const b = { x: s.cx, y: s.cy + s.h / 2 };
  const down = (p: Point): Point => ({ x: p.x, y: p.y + s.depth });
  return {
    top: [l, t, r, b],
    left: [l, b, down(b), down(l)],
    right: [b, r, down(r), down(b)],
    outline: [l, t, r, down(r), down(b), down(l)],
  };
}
