/**
 * Jötunheim, the giants' hills: the third realm up the World Tree (Act III, day 7).
 *
 * The stealth realm. Sleeping giants lie along the rolling highland ridge and
 * wake if the hero's open lantern light touches them. Shutter the lantern to
 * dim its glow, slow its drain, and slip past half-blind. Ends at the Giant's
 * Hall, where a friendly giantess sits by her own hearth.
 *
 * Pure layout and queries only: rules live in `systems/realm.ts` and drawing
 * in `passes/realm/jotunheim.ts`.
 */

import { splitTrail } from "./realm-trail";

/** Where Jötunheim sits in world space: well past Niflheim. */
export const JOTUNHEIM_X = 80000;
/** Length of the rolling highland ridge. */
export const JOTUNHEIM_LEN = 1800;
/** Half-width of the walkable ridge path. */
export const RIDGE_HALF = 58;
/** Where the Giant's Hall hearth sits, and how close the hero comes to be greeted. */
export const HALL_Y = JOTUNHEIM_LEN - 90;
export const HALL_REACH = 62;

export interface JotunheimStretch {
  index: 1 | 2 | 3;
  name: string;
  from: number;
  to: number;
  darkCauseway: boolean;
}

export const J_STRETCHES: readonly JotunheimStretch[] = [
  { index: 1, name: "SLUMBERING RIDGE", from: 0, to: 600, darkCauseway: false },
  { index: 2, name: "TURNING WATCH", from: 600, to: 1200, darkCauseway: false },
  { index: 3, name: "DARK CAUSEWAY", from: 1200, to: HALL_Y - 40, darkCauseway: true },
];

export interface GiantPlacement {
  id: number;
  y: number;
  /** Lateral offset from centreline. */
  lat: number;
  /** Whether the giant shifts/turns in its sleep. */
  turns: boolean;
}

/** Seven sleeping giants spaced along the three stretches, always leaving room to slip past. */
export const GIANTS: readonly GiantPlacement[] = [
  { id: 0, y: 260, lat: -22, turns: false },
  { id: 1, y: 470, lat: 24, turns: false },
  { id: 2, y: 740, lat: -18, turns: true },
  { id: 3, y: 940, lat: 22, turns: true },
  { id: 4, y: 1120, lat: -20, turns: true },
  { id: 5, y: 1360, lat: 18, turns: true },
  { id: 6, y: 1550, lat: -16, turns: false },
];

/** Winding centreline x at distance `y` along Jötunheim. */
export function jCenterX(y: number): number {
  return JOTUNHEIM_X + 52 * Math.sin(y / 280);
}

/** Rolling highland floor height. */
export function jFloorZ(y: number): number {
  return 10 * Math.sin(y / 240);
}

/** Half-width at `y`: widens around the Giant's Hall. */
export function jHalfWidth(y: number): number {
  if (y >= HALL_Y - 120) return RIDGE_HALF + 28;
  return RIDGE_HALF;
}

/** World position of a sleeping giant. */
export function giantSpot(g: GiantPlacement): { x: number; y: number; z: number } {
  return { x: (jTrail.active(g.y) ? jTrail.mid(g.y, -1) : jCenterX(g.y)) + g.lat, y: g.y, z: jFloorZ(g.y) };
}

/** World position of the friendly giantess's hearth at the Giant's Hall. */
export function hallSpot(): { x: number; y: number; z: number } {
  return { x: jCenterX(HALL_Y), y: HALL_Y, z: jFloorZ(HALL_Y) };
}

/** Whether `(x, y)` is within the walkable highland ridge. */
export function onJotunheim(x: number, y: number): boolean {
  if (jTrail.active(y)) return jTrail.contains(x, y);
  if (y < -24 || y > JOTUNHEIM_LEN + 20) return false;
  return Math.abs(x - jCenterX(y)) <= jHalfWidth(y);
}

/** Which stretch contains `y`. */
export function jStretchAt(y: number): JotunheimStretch | undefined {
  return J_STRETCHES.find(s => y >= s.from && y < s.to);
}

/** Progress along Jötunheim, 0 at start and 1 at the Giant's Hall. */
export function jProgressAt(y: number): number {
  return Math.min(1, Math.max(0, y / HALL_Y));
}

export const jTrail = splitTrail({
  start: 552, end: 1056, center: jCenterX, floor: jFloorZ, width: RIDGE_HALF,
  left: [49, 56, 0.55], right: [147, 34, 0.4], labels: ["SLEEPERS", "HIGH PASS"],
});
