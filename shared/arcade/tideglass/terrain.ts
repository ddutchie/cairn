/**
 * Tideglass's mountain: one cone with a single shelf winding down it three
 * times, from the summit lighthouse to the ebb flats. Pure geometry, shared by
 * the sim (walking), the camera and the renderer, so what is drawn is what is
 * walked on.
 *
 * Points on the mountain are described by `phi`, the angle walked round the
 * spiral from the summit (one turn = TAU), and `across`, 0 at the foot of the
 * wall above and 1 at the lip of the drop below.
 */

import { clamp } from "../pixel/kinds";

export const TAU = Math.PI * 2;
export const WORLD_W = 1600;
export const WORLD_H = 1600;
export const CENTER = { x: 800, y: 800 };
/** World-Z units per height ledge (0..3.2 ledges). */
export const H_SCALE = 70;

/** Summit radius where the shelf leaves it, shelf pitch per turn, and turns to the sea. */
const SUMMIT_RADIUS = 110;
const PITCH = 160;
export const TURNS = 3;
/** World angle of phi = 0 (north of the summit); phi grows clockwise on the map. */
const PHI_ZERO = -Math.PI / 2;

/** The cliff line: the inner edge of the shelf at `psi`, and the outer edge of the shelf one turn earlier. */
export function edgeRadius(psi: number): number {
  return SUMMIT_RADIUS + (PITCH * psi) / TAU + 9 * Math.sin(psi * 3 + 1) + 6 * Math.sin(psi * 7.3);
}

export interface Shelf {
  /** Distance from the summit axis. */
  r: number;
  /** Angle round the mountain, 0..TAU. */
  th: number;
  /** Turn of the spiral: -1 summit, 0..2 the shelf, 3 open sea. */
  n: number;
  /** Angle walked down the spiral (negative on the summit). */
  phi: number;
  /** Radii of the shelf's two edges here. */
  inner: number;
  outer: number;
}

/** Which part of the mountain a world point stands on. */
export function shelfAt(x: number, y: number): Shelf {
  const dx = x - CENTER.x, dy = y - CENTER.y;
  const r = Math.hypot(dx, dy);
  let th = Math.atan2(dy, dx) - PHI_ZERO;
  th = ((th % TAU) + TAU) % TAU;
  if (r < edgeRadius(th)) return { r, th, n: -1, phi: th - TAU, inner: 0, outer: edgeRadius(th) };
  let n = Math.max(0, Math.floor((r - SUMMIT_RADIUS) / PITCH - th / TAU));
  while (n > 0 && r < edgeRadius(th + TAU * n)) n--;
  while (n < TURNS && r >= edgeRadius(th + TAU * (n + 1))) n++;
  const phi = th + TAU * n;
  return { r, th, n, phi, inner: edgeRadius(phi), outer: edgeRadius(phi + TAU) };
}

/** The world point at radius `r`, angle `phi` round the spiral. */
export function polarPoint(phi: number, r: number): { x: number; y: number } {
  return { x: CENTER.x + Math.cos(phi + PHI_ZERO) * r, y: CENTER.y + Math.sin(phi + PHI_ZERO) * r };
}

/** The world point `turns` down the spiral and `across` the shelf (0 inner wall, 1 lip). */
export function spot(turns: number, across: number): { x: number; y: number } {
  const phi = turns * TAU;
  const inner = edgeRadius(phi), outer = edgeRadius(phi + TAU);
  return polarPoint(phi, inner + (outer - inner) * across);
}

/** Shelf altitude (ledges) by turns walked down. */
const PROFILE: [number, number][] = [[0, 3.0], [1, 2.05], [2, 1.1], [2.5, 0.42], [2.78, 0.2], [2.9, 0.05], [3, 0]];

export function profile(turns: number): number {
  if (turns <= 0) return PROFILE[0][1];
  for (let i = 1; i < PROFILE.length; i++) {
    const [t1, h1] = PROFILE[i];
    if (turns <= t1) {
      const [t0, h0] = PROFILE[i - 1];
      return h0 + ((h1 - h0) * (turns - t0)) / (t1 - t0);
    }
  }
  return 0;
}

/** Below this altitude (ledges) the ground is under the sea. */
export const SEA_LEVEL = 0.034;
/** The last shelf shelves into the water over this width, where it is low enough to be a beach. */
const BEACH_WIDTH = 46;
const BEACH_BELOW = 0.75;

/** Altitude on a known part of the mountain; the mesh uses this so its edges are exact. */
export function shelfHeight(n: number, phi: number, r: number, outer: number, x: number, y: number): number {
  if (n >= TURNS) return 0;
  if (n < 0) return PROFILE[0][1] + 0.12 * Math.max(0, 1 - r / 90);
  let h = profile(phi / TAU) + 0.012 * Math.sin(x * 0.05) * Math.sin(y * 0.043);
  if (n === TURNS - 1 && h < BEACH_BELOW) h *= clamp((outer - r) / BEACH_WIDTH, 0, 1);
  return clamp(h, 0, 3.2);
}

/** Altitude in "ledges" (0 shore … ~3 summit) at a world point. */
export function heightAt(x: number, y: number): number {
  const s = shelfAt(x, y);
  return shelfHeight(s.n, s.phi, s.r, s.outer, x, y);
}

export type AltZone = "PEAK" | "ALPINE" | "FOREST" | "SHORE";

export function altZone(h: number): AltZone {
  if (h > 2.2) return "PEAK";
  if (h > 1.4) return "ALPINE";
  if (h > 0.6) return "FOREST";
  return "SHORE";
}

// ── Ribs ────────────────────────────────────────────────────────────
// Walls of rock reach most of the way across the shelf, from alternate sides,
// so the way down weaves instead of running straight.

export interface Spur {
  turns: number;
  from: "in" | "out";
}

export const SPURS: Spur[] = [0.17, 0.48, 0.64, 0.9, 1.08, 1.4, 1.6, 1.9, 2.1, 2.34, 2.68].map((turns, i) => ({ turns, from: i % 2 ? "out" : "in" }));
/** Half the rib's thickness along the path, how far across it reaches, and how high it stands (world units). */
export const SPUR_HALF = 11;
export const SPUR_REACH = 0.64;
export const SPUR_RISE = 26;

/** The across-range a rib covers. */
export function spurSpan(s: Spur): [number, number] {
  return s.from === "in" ? [0, SPUR_REACH] : [1 - SPUR_REACH, 1];
}

export function inSpur(x: number, y: number): boolean {
  return spurAt(shelfAt(x, y));
}

export function spurAt(s: Shelf): boolean {
  if (s.n < 0 || s.n >= TURNS) return false;
  const across = (s.r - s.inner) / (s.outer - s.inner);
  return SPURS.some((sp) => {
    if (Math.abs(s.phi - sp.turns * TAU) * s.r > SPUR_HALF) return false;
    const [lo, hi] = spurSpan(sp);
    return across >= lo && across <= hi;
  });
}

// ── Mill stream ─────────────────────────────────────────────────────

/** The mill stream crosses the first turn from the wall; the outer ledge stays dry. */
export const CHANNEL_TURNS = 0.345;
export const CHANNEL_REACH = 0.72;
const CHANNEL_HALF = 12;

export function inChannel(x: number, y: number): boolean {
  return channelAt(shelfAt(x, y));
}

export function channelAt(s: Shelf): boolean {
  if (s.n !== 0) return false;
  return Math.abs(s.phi - CHANNEL_TURNS * TAU) * s.r < CHANNEL_HALF && (s.r - s.inner) / (s.outer - s.inner) <= CHANNEL_REACH;
}

// ── Trail ───────────────────────────────────────────────────────────

/** Where the trail runs across the shelf: round the open end of each rib. */
export function trailAcross(turns: number): number {
  const keys: [number, number][] = [[0, 0.55], ...SPURS.map((s): [number, number] => [s.turns, s.from === "in" ? 0.82 : 0.18]), [2.88, 0.45], [TURNS, 0.45]];
  for (let i = 1; i < keys.length; i++) {
    const [t1, a1] = keys[i];
    if (turns <= t1) {
      const [t0, a0] = keys[i - 1];
      const k = clamp((turns - t0) / (t1 - t0), 0, 1);
      return a0 + (a1 - a0) * (0.5 - Math.cos(k * Math.PI) / 2);
    }
  }
  return keys[keys.length - 1][1];
}

/** Summit lighthouse and the start of the descent. */
export const LIGHTHOUSE_POS = { x: CENTER.x - 4, y: CENTER.y + 6 };
export const SUMMIT_START = polarPoint(-0.95, 82);
/** June's relay on the summit, until the argument is heard. */
export const JUNE_SUMMIT = polarPoint(0.9 - TAU, 62);
/** Tide mill and radio mast on the first turn, hut and vault on the second, dock and flats at the sea. */
export const MILL_POS = spot(0.3, 0.24);
export const RADIO_POS = spot(0.76, 0.72);
export const HUT_POS = spot(1.24, 0.3);
export const VAULT_POS = spot(1.75, 0.3);
export const DOCK_POS = spot(2.5, 0.6);
export const FLAT_POS = spot(2.955, 0.45);
export const CHEST_POS = spot(2.97, 0.45);
/** The causeway begins here; beyond it the trail is under water until ebb. */
export const CAUSEWAY_TURNS = 2.78;

export const TRAIL: { x: number; y: number }[] = [
  SUMMIT_START,
  ...Array.from({ length: 148 }, (_, i) => {
    const turns = 0.01 + i * 0.02;
    return spot(turns, trailAcross(turns));
  }),
];

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax, vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * vx + (py - ay) * vy) / len2, 0, 1);
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

/** Distance from a world point to the trail. */
export function trailDist(x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i < TRAIL.length - 1; i++) {
    const a = TRAIL[i], b = TRAIL[i + 1];
    const d = distToSegment(x, y, a.x, a.y, b.x, b.y);
    if (d < best) best = d;
  }
  return best;
}

/** Open water, judged on the ground averaged over a few steps so the wet edge is wadeable. */
export function isSea(x: number, y: number): boolean {
  const r = 6;
  const avg = (heightAt(x, y) + heightAt(x - r, y) + heightAt(x + r, y) + heightAt(x, y - r) + heightAt(x, y + r)) / 5;
  return avg < SEA_LEVEL * 0.6;
}

/** The drowned end of the trail: stepping stones bared at ebb. */
export function onCauseway(x: number, y: number): boolean {
  const s = shelfAt(x, y);
  return s.n === TURNS - 1 && s.phi > CAUSEWAY_TURNS * TAU && trailDist(x, y) < 16;
}

// ── Edges ───────────────────────────────────────────────────────────

/** Walkers stand at least this far back from a lip, and further out from a wall's foot so the face never hides them. */
export const LIP_MARGIN = 8;
export const FOOT_MARGIN = 15;
/** A difference in height (ledges) that counts as a wall rather than a slope. */
const WALL = 0.15;

export interface Edges {
  /** Distance to the foot of the wall above, or Infinity where there is none. */
  foot: number;
  /** Distance to the lip of the drop below, or Infinity where there is none. */
  lip: number;
}

export function edgesAt(s: Shelf, h: number): Edges {
  let foot = Infinity, lip = Infinity;
  if (s.n >= 0 && s.n < TURNS) {
    const above = s.n === 0 ? PROFILE[0][1] : profile(s.phi / TAU - 1);
    if (above - h > WALL) foot = s.r - s.inner;
  }
  if (s.n < TURNS) {
    const belowTurns = s.n < 0 ? s.th / TAU : s.phi / TAU + 1;
    const below = s.n === TURNS - 1 ? 0 : profile(belowTurns);
    if (h - below > WALL) lip = s.outer - s.r;
  }
  return { foot, lip };
}

/** Whether two points are on the same stretch of ground, with no cliff between them. */
export function sameShelf(a: Shelf, b: Shelf): boolean {
  return (a.n < 0 && b.n < 0) || Math.abs(a.phi - b.phi) < Math.PI;
}

/** The compass heading (world radians) that looks down the path from a point. */
export function pathHeading(x: number, y: number): number {
  const s = shelfAt(x, y);
  const th = s.n < 0 ? 0 : s.th;
  return th + PHI_ZERO + Math.PI / 2;
}
