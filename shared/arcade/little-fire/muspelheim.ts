/**
 * Muspelheim, the realm of fire: the fifth realm up the World Tree (Act IV, day 10).
 *
 * The upside-down realm: the lantern gains fuel here instead of losing it.
 * Past the lantern's limit (`EMBER_MAX`) it flares, risking a surge back to the
 * hearth. Vent sparks on purpose to stay below the limit, avoid lava vents, and
 * reach Surtr's Gate for the Muspel Coal.
 *
 * Pure layout and queries only: rules live in `systems/realm.ts` and drawing
 * in `passes/realm/muspelheim.ts`.
 */

import { splitTrail } from "./realm-trail";

/** Where Muspelheim sits in world space: well past Svartalfheim. */

export const MUSPELHEIM_X = 120000;
/** Total length of the volcanic ash-and-lava field. */
export const MUSPELHEIM_LEN = 1650;
/** Half-width of the obsidian causeway. */
export const VENT_RADIUS = 30;
export const LAVA_HALF = 56;
/** Where Surtr's Gate stands, and how close the hero comes to be judged. */
export const SURTR_Y = MUSPELHEIM_LEN - 90;
export const SURTR_REACH = 64;

export interface LavaVent {
  id: number;
  y: number;
  lat: number;
  r: number;
}

/** Six glowing magma vents that spike the ember faster when stepped near. */
export const LAVA_VENTS: readonly LavaVent[] = [
  { id: 0, y: 240, lat: -18, r: VENT_RADIUS },
  { id: 1, y: 470, lat: 20, r: VENT_RADIUS },
  { id: 2, y: 740, lat: -14, r: VENT_RADIUS },
  { id: 3, y: 980, lat: 18, r: VENT_RADIUS },
  { id: 4, y: 1210, lat: -22, r: VENT_RADIUS },
  { id: 5, y: 1390, lat: 16, r: VENT_RADIUS },
];

export function mCenterX(y: number): number {
  return MUSPELHEIM_X + 44 * Math.sin(y / 250);
}

export function ventSpot(v: LavaVent): { x: number; y: number; z: number; r: number } {
  return { x: mTrail.active(v.y) ? mTrail.mid(v.y, -1) : mCenterX(v.y) + v.lat, y: v.y, z: 0, r: v.r };
}

export function surtrSpot(): { x: number; y: number; z: number } {
  return { x: mCenterX(SURTR_Y), y: SURTR_Y, z: 0 };
}

export function mStretchAt(y: number): string {
  if (y >= SURTR_Y - 120) return "SURTR'S GATE";
  if (y < 520) return "ASHEN APPROACH";
  if (y < 1080) return "LAVA VENTS";
  return "THE FLARE ROAD";
}

export function onMuspelheim(x: number, y: number): boolean {
  if (mTrail.active(y)) return mTrail.contains(x, y);
  if (y < -24 || y > MUSPELHEIM_LEN + 20) return false;
  return Math.abs(x - mCenterX(y)) <= (y >= SURTR_Y - 120 ? LAVA_HALF + 28 : LAVA_HALF);
}

export function nearVent(x: number, y: number): boolean {
  return LAVA_VENTS.some(v => {
    const p = ventSpot(v);
    return Math.hypot(x - p.x, y - p.y) <= p.r;
  });
}

export function mProgressAt(y: number): number {
  return Math.min(1, Math.max(0, y / SURTR_Y));
}


export const mTrail = splitTrail({
  start: 552, end: 1080, center: mCenterX, width: LAVA_HALF,
  left: [45, 54, 0.49], right: [134, 35, 0.57], labels: ["HOT SHORTCUT", "COOL SHELF"],
});
