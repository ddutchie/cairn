/**
 * Niflheim, the frost mists: the second realm up the World Tree (Act II, day 5).
 *
 * Laid out far off the valley's map (`NIFLHEIM_X`), like the Bifröst, as a
 * winding valley of snow, glacier walls, rime ice, and steaming hot springs
 * ending at Hvergelmir, the spring all the rivers come from.
 *
 * Pure layout and queries only: the rules live in `systems/realm.ts` and the
 * drawing in `passes/realm/niflheim.ts`.
 */

import { splitTrail } from "./realm-trail";

/** Where Niflheim sits in world space: well past the valley and the Bifröst. */
export const NIFLHEIM_X = 60000;
/** Total length of the winding frost valley. */
export const NIFLHEIM_LEN = 1800;
/** Half-width of the walkable snow valley. */
export const VALLEY_HALF = 56;
/** Where Hvergelmir's grand basin sits, and how close the hero comes to offer the ember. */
export const HVERGELMIR_Y = NIFLHEIM_LEN - 90;
export const HVERGELMIR_R = 54;
export const HVERGELMIR_REACH = 58;

export interface NiflheimStretch {
  index: 1 | 2 | 3;
  name: string;
  from: number;
  to: number;
  wraiths: number;
  blizzard: boolean;
}

export const N_STRETCHES: readonly NiflheimStretch[] = [
  { index: 1, name: "RIME FLATS", from: 0, to: 600, wraiths: 0, blizzard: false },
  { index: 2, name: "WRAITH HOLLOW", from: 600, to: 1200, wraiths: 3, blizzard: false },
  { index: 3, name: "THE SQUALL", from: 1200, to: HVERGELMIR_Y - 40, wraiths: 2, blizzard: true },
];

export interface HotSpring {
  y: number;
  /** Lateral offset from centreline. */
  lat: number;
  r: number;
}

/** Steaming geothermal pools: standing inside one stops cold drain and shelters from gusts. */
export const HOT_SPRINGS: readonly HotSpring[] = [
  { y: 240, lat: -14, r: 28 },
  { y: 540, lat: 18, r: 28 },
  { y: 860, lat: -16, r: 28 },
  { y: 1180, lat: 14, r: 28 },
  { y: 1470, lat: -8, r: 28 },
];

export interface IcePatch {
  y0: number;
  y1: number;
  lo: number;
  hi: number;
}

/** Slick rime ice patches that keep the hero sliding for a moment after letting go. */
export const ICE_PATCHES: readonly IcePatch[] = [
  { y0: 110, y1: 210, lo: -36, hi: 28 },
  { y0: 310, y1: 490, lo: -26, hi: 38 },
  { y0: 660, y1: 790, lo: -34, hi: 18 },
  { y0: 980, y1: 1120, lo: -18, hi: 36 },
  { y0: 1290, y1: 1420, lo: -32, hi: 30 },
];

/** Winding centreline x at distance `y` along Niflheim. */
export function nCenterX(y: number): number {
  return NIFLHEIM_X + 64 * Math.sin(y / 230) + 22 * Math.cos(y / 410);
}

/** Gentle undulating snow floor height. */
export function nFloorZ(y: number): number {
  return 6 * Math.sin(y / 320);
}

/** Half-width at `y`: widens around Hvergelmir's grand basin. */
export function nHalfWidth(y: number): number {
  if (y >= HVERGELMIR_Y - 120) return VALLEY_HALF + 28;
  return VALLEY_HALF;
}

/** World position of a hot spring's centre. */
export function springSpot(s: HotSpring): { x: number; y: number; z: number; r: number } {
  return { x: nTrail.active(s.y) ? nTrail.mid(s.y, 1) : nCenterX(s.y) + s.lat, y: s.y, z: nFloorZ(s.y), r: s.r };
}

/** World position of Hvergelmir, the ancestral spring at the far end. */
export function hvergelmirSpot(): { x: number; y: number; z: number } {
  return { x: nCenterX(HVERGELMIR_Y), y: HVERGELMIR_Y, z: nFloorZ(HVERGELMIR_Y) };
}

/** Whether `(x, y)` is inside the walkable valley walls. */
export function onNiflheim(x: number, y: number): boolean {
  if (nTrail.active(y)) return nTrail.contains(x, y);
  if (y < -24 || y > NIFLHEIM_LEN + 20) return false;
  return Math.abs(x - nCenterX(y)) <= nHalfWidth(y);
}

/** Whether `(x, y)` is on a slick patch of rime ice. */
export function onIce(x: number, y: number): boolean {
  if (nTrail.active(y)) return x < nCenterX(y) && nTrail.contains(x, y);
  const lat = x - nCenterX(y);
  return ICE_PATCHES.some(p => y >= p.y0 && y <= p.y1 && lat >= p.lo && lat <= p.hi);
}

/** Whether `(x, y)` is warmed by any hot spring or Hvergelmir. */
export function inSpring(x: number, y: number): boolean {
  if (HOT_SPRINGS.some(s => {
    const p = springSpot(s);
    return Math.hypot(x - p.x, y - p.y) <= p.r + 6;
  })) return true;
  const h = hvergelmirSpot();
  return Math.hypot(x - h.x, y - h.y) <= HVERGELMIR_R + 6;
}

/** Which stretch of Niflheim contains `y`. */
export function nStretchAt(y: number): NiflheimStretch | undefined {
  return N_STRETCHES.find(s => y >= s.from && y < s.to);
}

/** Progress along the valley, 0 at the start and 1 at Hvergelmir. */
export function nProgressAt(y: number): number {
  return Math.min(1, Math.max(0, y / HVERGELMIR_Y));
}

export const nTrail = splitTrail({
  start: 624, end: 1056, center: nCenterX, floor: nFloorZ, width: VALLEY_HALF,
  left: [51, 39, 0.48], right: [118, 58, 0.6], labels: ["FAST ICE", "SPRING +2"],
});
