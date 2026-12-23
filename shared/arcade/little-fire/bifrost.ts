/**
 * The Bifröst: the first realm up the World Tree. A bridge of light from the
 * tree's first branch to Heimdall's gate, laid out the same for every run.
 *
 * It lives far off the valley's map (`REALM_X`), so nothing on the surface
 * (the fire, the camps, the village) is ever "nearby" while the hero is up
 * here. The bridge runs along +y; its centreline sways gently in x.
 *
 * Pure layout and queries only: the realm's rules are in `systems/realm.ts`
 * and its drawing in `passes/realm/bifrost.ts`.
 */

import { splitTrail } from "./realm-trail";

/** Where the realm sits in world space: far past the valley's edge. */
export const REALM_X = 40000;
/** The bridge's length, from the branch to Heimdall's platform. */
export const BRIDGE_LEN = 2100;
/** Half the deck's width on a span. */
export const DECK_HALF = 15;
/** The start platform on the branch, and Heimdall's platform at the far end. */
const START_END = 70;
const START_HALF = 40;
export const GATE_FROM = BRIDGE_LEN - 100;
const GATE_HALF = 46;
/** Where Heimdall stands, and how close the hero comes before he judges the ember. */
export const HEIMDALL_Y = BRIDGE_LEN - 30;
export const HEIMDALL_REACH = 56;
/** A rune post's platform: half its length along the bridge and half its width. */
const POST_PAD = 26;
const POST_HALF = 28;
/** How the deck arcs: it rises to this height at mid-span and comes back down. */
const ARC = 34;

/** The five rune posts, by distance along the bridge. The sixth span has none. */
export const POSTS: readonly number[] = [300, 620, 940, 1260, 1580];

/** A span: the stretch between two posts (or the branch, or the gate). */
export interface Span {
  /** 1 to 6, in the order the hero crosses them. */
  index: number;
  from: number;
  to: number;
  gusts: boolean;
  /** Snuffers that rise from the void when the hero steps onto this span. */
  snuffers: number;
}

export const SPANS: readonly Span[] = [
  { index: 1, from: START_END, to: POSTS[0], gusts: false, snuffers: 0 },
  { index: 2, from: POSTS[0], to: POSTS[1], gusts: false, snuffers: 0 },
  { index: 3, from: POSTS[1], to: POSTS[2], gusts: true, snuffers: 0 },
  { index: 4, from: POSTS[2], to: POSTS[3], gusts: false, snuffers: 2 },
  { index: 5, from: POSTS[3], to: POSTS[4], gusts: true, snuffers: 2 },
  { index: 6, from: POSTS[4], to: GATE_FROM, gusts: false, snuffers: 3 },
];

/**
 * A broken stretch of deck: from `y0` to `y1` along the bridge, between lateral
 * offsets `lo` and `hi` (negative is left). Every hole leaves a strip to walk.
 */
export interface Hole {
  y0: number;
  y1: number;
  lo: number;
  hi: number;
}

export const HOLES: readonly Hole[] = [
  // Span 2: the first broken planks, one each side.
  { y0: 400, y1: 436, lo: -DECK_HALF, hi: 3 },
  { y0: 520, y1: 556, lo: -3, hi: DECK_HALF },
  // Span 5: two more, closer together.
  { y0: 1340, y1: 1380, lo: -2, hi: DECK_HALF },
  { y0: 1450, y1: 1490, lo: -DECK_HALF, hi: 2 },
  // Span 6, the long dark: four, one after another.
  { y0: 1660, y1: 1700, lo: -DECK_HALF, hi: 4 },
  { y0: 1750, y1: 1790, lo: -4, hi: DECK_HALF },
  { y0: 1840, y1: 1880, lo: -DECK_HALF, hi: -2 },
  { y0: 1920, y1: 1960, lo: 1, hi: DECK_HALF },
];

// ── The dream camp at the tree's roots ──────────────────────────────────────
//
// Inside the tree the hero stands in a dream of their own camp: a clearing
// with a reflection of the hearth (where the ember is taken) and the tent, a
// doorway back out to the valley, and the first branch leading out over the
// void to the bridge's start.

/** The clearing's middle, where the reflected hearth burns, and its radius. */
export const DREAM = { x: REALM_X, y: -230, r: 110 } as const;
/** The tent, to the right of the hearth, and the doorway back out, on the left. */
export const DREAM_TENT = { x: REALM_X + 62, y: -250 } as const;
export const DREAM_DOOR = { x: REALM_X - 96, y: -232 } as const;
/** The first branch: from the clearing's far edge to the bridge's start. */
export const BRANCH_FROM = DREAM.y + DREAM.r - 20;
export const BRANCH_HALF = 13;

/** Ratatoskr's perch on a mossy root stump beside the path to the first branch. */
export const RATATOSKR = { x: DREAM.x - 36, y: DREAM.y + 58 } as const;

export type RealmBranchId = "bifrost" | "niflheim" | "jotunheim" | "svartalfheim" | "muspelheim";

/** A realm branch leaving the dream camp clearing along the northern rim. */
export interface RealmBranch {
  id: RealmBranchId;
  name: string;
  /** The day this realm opens in the story (matches REALMS-PLAN.md). */
  openDay: number;
  actLabel: string;
  /** Angle around the clearing perimeter (degrees, 90° = +y north). */
  deg: number;
  accent: string;
  /** Whether the realm itself is playable yet. */
  built: boolean;
}

/**
 * All branches around the dream camp's northern arc, cleanly clear of the
 * doorway (180°) and the tent (~−10°). Helheim enters from the cavern below.
 */
export const REALM_BRANCHES: readonly RealmBranch[] = [
  { id: "muspelheim", name: "MUSPELHEIM", openDay: 10, actLabel: "ACT IV", deg: 150, accent: "#ff7248", built: true },
  { id: "niflheim", name: "NIFLHEIM", openDay: 5, actLabel: "ACT II", deg: 122, accent: "#9be0ff", built: true },
  { id: "bifrost", name: "BIFROST", openDay: 4, actLabel: "ACT II", deg: 90, accent: "#c8b4ff", built: true },
  { id: "jotunheim", name: "JOTUNHEIM", openDay: 7, actLabel: "ACT III", deg: 60, accent: "#d4b47c", built: true },
  { id: "svartalfheim", name: "SVARTALFHEIM", openDay: 7, actLabel: "ACT III", deg: 34, accent: "#ffa85c", built: true },
];

/** Where a branch meets the clearing's inner rim, facing inward toward the hearth. */
export function branchSpot(branch: RealmBranch): { x: number; y: number; rad: number } {
  const rad = branch.deg * Math.PI / 180;
  const r = DREAM.r - 12;
  return { x: DREAM.x + Math.cos(rad) * r, y: DREAM.y + Math.sin(rad) * r, rad };
}

/** Whether `(x, y)` is in the dream camp or on the branch out of it. */
export function inDreamCamp(x: number, y: number): boolean {
  if (Math.hypot(x - DREAM.x, y - DREAM.y) <= DREAM.r) return true;
  return y >= BRANCH_FROM && y < 0 && Math.abs(x - centerX(y)) <= BRANCH_HALF;
}

/** The centreline's x at distance `y` along the bridge. */
export function centerX(y: number): number {
  return REALM_X + 70 * Math.sin(y / 260);
}

/** The bridge's heading at `y` (radians from +y toward +x). */
export function heading(y: number): number {
  return Math.atan((70 / 260) * Math.cos(y / 260));
}

/** The deck's height at distance `y`: an arch over the void. */
export function deckZ(y: number): number {
  const t = Math.min(1, Math.max(0, (y - START_END) / (GATE_FROM - START_END)));
  return ARC * Math.sin(Math.PI * t);
}

/** Signed distance from the centreline, across the bridge (positive is right, looking along it). */
export function lateral(x: number, y: number): number {
  return (x - centerX(y)) * Math.cos(heading(y));
}

/** Half the walkable width at `y`: wide on the branch, the posts and the gate, narrow on the spans. */
export function halfWidth(y: number): number {
  if (y < START_END) return START_HALF;
  if (y >= GATE_FROM) return GATE_HALF;
  for (const p of POSTS) if (Math.abs(y - p) <= POST_PAD) return POST_HALF;
  return DECK_HALF;
}

/** Whether `(x, y)` is on the bridge, holes included: the sides and both ends are walls. */
export function onBridge(x: number, y: number): boolean {
  if (bTrail.active(y)) return bTrail.contains(x, y);
  if (y < -20 || y > BRIDGE_LEN + 40) return false;
  return Math.abs(lateral(x, y)) <= halfWidth(y);
}

/** The hole at `(x, y)`, if the deck is broken there. */
export function holeAt(x: number, y: number): Hole | undefined {
  const side = lateral(x, y);
  return HOLES.find(h => y >= h.y0 && y <= h.y1 && side >= h.lo && side <= h.hi);
}

/** The span the hero is on at `y`; undefined on the branch and at the gate. */
export function spanAt(y: number): Span | undefined {
  return SPANS.find(s => y >= s.from && y < s.to);
}

/** The post platform at `y`, as an index into `POSTS`. */
export function postAt(y: number): number {
  return POSTS.findIndex(p => Math.abs(y - p) <= POST_PAD);
}

/** The point on the centreline `y` along the bridge, with its deck height. */
export function bridgePoint(y: number): { x: number; y: number; z: number } {
  return { x: centerX(y), y, z: deckZ(y) };
}

/** Where a rune post stands: at the platform's left edge, so the deck stays clear. */
export function postSpot(i: number): { x: number; y: number; z: number } {
  const y = POSTS[i];
  const r = heading(y);
  const off = -(POST_HALF - 6);
  return { x: centerX(y) + Math.cos(r) * off, y: y - Math.sin(r) * off, z: deckZ(y) };
}

/** How far along the bridge, 0 at the branch and 1 at the gate. */
export function progressAt(y: number): number {
  return Math.min(1, Math.max(0, y / HEIMDALL_Y));
}

export const bTrail = splitTrail({
  start: 672, end: 888, center: centerX, floor: deckZ, step: 12, width: DECK_HALF,
  left: [42, 21, 0.55], right: [78, 26, 0.46], labels: ["WIND · +3", "SHELTER"],
});
