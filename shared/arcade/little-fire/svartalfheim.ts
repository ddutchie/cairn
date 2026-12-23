/**
 * Svartalfheim, the dwarf forges: the fourth realm up the World Tree (Act III, day 7).
 *
 * The spending realm: fuel is a currency, not just a timer. Cold dwarf forges
 * sit inside three subterranean halls; lighting a forge from the lantern spends
 * ember fuel, warms the room, and opens the heavy iron gate to the next hall.
 * Ends at the Master Smith's anvil.
 *
 * Pure layout and queries only: rules live in `systems/realm.ts` and drawing
 * in `passes/realm/svartalfheim.ts`.
 */

import { splitTrail } from "./realm-trail";

/** Where Svartalfheim sits in world space: well past Jötunheim. */
export const SVARTALFHEIM_X = 100000;
/** Total tunnel length. */
export const SVARTALFHEIM_LEN = 1650;
/** Half-width of the carved dwarf halls. */
export const HALL_HALF = 56;
/** Where the Master Smith stands by his anvil, and how close the hero comes to be greeted. */
export const SMITH_Y = SVARTALFHEIM_LEN - 90;
export const SMITH_REACH = 62;

export interface ForgeSpec {
  id: number;
  name: string;
  hall: 1 | 2 | 3;
  y: number;
  lat: number;
  /** Ember fuel cost to light this forge. */
  cost: number;
  /** Which gate index (0..2) lighting this forge opens. */
  opensGate: number;
}

/** Four cold forges across three halls; Hall 3 offers a choice of two forges for Gate 2. */
export const FORGES: readonly ForgeSpec[] = [
  { id: 0, name: "IRON HEARTH", hall: 1, y: 260, lat: -18, cost: 3, opensGate: 0 },
  { id: 1, name: "BELLOWS FORGE", hall: 2, y: 690, lat: 18, cost: 4, opensGate: 1 },
  { id: 2, name: "GATE FORGE", hall: 3, y: 1120, lat: -24, cost: 3, opensGate: 2 },
  { id: 3, name: "RUNE FORGE", hall: 3, y: 1120, lat: 24, cost: 6, opensGate: 2 },
];

/** The heavy dwarf gates separating the halls. */
export const GATES_Y: readonly number[] = [420, 860, 1280];

export function sCenterX(y: number): number {
  return SVARTALFHEIM_X + 28 * Math.sin(y / 300);
}

export function forgeSpot(f: ForgeSpec): { x: number; y: number; z: number } {
  return { x: sTrail.active(f.y) ? sTrail.mid(f.y, f.lat < 0 ? -1 : 1) : sCenterX(f.y) + f.lat, y: f.y, z: 0 };
}

export function smithSpot(): { x: number; y: number; z: number } {
  return { x: sCenterX(SMITH_Y), y: SMITH_Y, z: 0 };
}

export function sHallAt(y: number): { index: 1 | 2 | 3; name: string } {
  if (y >= SMITH_Y - 120) return { index: 3, name: "MASTER SMITH" };
  if (y < GATES_Y[0]) return { index: 1, name: "HALL OF IRON" };
  if (y < GATES_Y[1]) return { index: 2, name: "BELLOWS HALL" };
  return { index: 3, name: "TWIN FORGES" };
}

/** Whether `(x, y)` is inside the tunnel walls and not blocked by a closed gate. */
export function onSvartalfheim(x: number, y: number, openGates: readonly boolean[] = [], lift?: readonly number[]): boolean {
  if (sTrail.active(y)) return sTrail.contains(x, y);
  if (y < -24 || y > SVARTALFHEIM_LEN + 20) return false;
  if (Math.abs(x - sCenterX(y)) > HALL_HALF) return false;
  for (let i = 0; i < GATES_Y.length; i++) {
    if ((!openGates[i] || (lift?.[i] ?? 1) < 1) && y >= GATES_Y[i] - 8 && y <= GATES_Y[i] + 8) return false;
  }
  return true;
}

/** Whether any lit forge warms `(x, y)`. */
export function nearLitForge(x: number, y: number, litForges: readonly boolean[]): boolean {
  return FORGES.some(f => {
    if (!litForges[f.id]) return false;
    const p = forgeSpot(f);
    return Math.hypot(x - p.x, y - p.y) <= 44;
  });
}

export function sProgressAt(y: number): number {
  return Math.min(1, Math.max(0, y / SMITH_Y));
}

export const sTrail = splitTrail({
  start: 936, end: 1248, center: sCenterX, width: HALL_HALF,
  left: [58, 45, 0.54], right: [103, 46, 0.6], labels: ["GATE -3", "RUNE -6 · +10"],
});
