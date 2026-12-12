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

/** Height of a box that holds `total` slabs. */
export function slabStackHeight(total: number, opts: SlabOptions = SLAB_DEFAULTS): number {
  if (total <= 0) return 0;
  const first = opts.base;
  const last = Math.max(MIN_W, opts.base - opts.taper * (total - 1));
  return (first * opts.squash) / 2 + opts.depth * total + (last * opts.squash) / 2;
}

/**
 * The first `count` slabs of a pile of `total`, bottom first. The box is laid out
 * for all `total` so the bottom slab sits in the same place from the first step.
 */
export function layoutSlabs(count: number, total: number, opts: SlabOptions = SLAB_DEFAULTS): { slabs: Slab[]; height: number } {
  const n = Math.max(0, Math.min(count, total));
  const height = slabStackHeight(total, opts);
  const baseCy = height - opts.depth - (opts.base * opts.squash) / 2;
  const slabs: Slab[] = [];
  for (let i = 0; i < n; i += 1) {
    const w = Math.max(MIN_W, opts.base - opts.taper * i);
    slabs.push({ index: i, cx: opts.width / 2, cy: baseCy - opts.depth * i, w, h: w * opts.squash, depth: opts.depth, top: i === n - 1 });
  }
  return { slabs, height };
}

/** The faces of a slab as closed polygons: the diamond on top and the two sides under it. */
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
