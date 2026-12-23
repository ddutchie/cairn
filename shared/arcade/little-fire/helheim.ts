/**
 * Helheim, below the roots: the sixth realm (Act IV, day 10), entered from
 * below through the cavern rather than from the dream camp.
 *
 * No light reaches here except the hero's lantern. Reaching Hel's Hall lets the
 * hero bargain ember fuel for lost supplies — but Hel can never revive a dead
 * hearth.
 *
 * Pure layout and queries only: rules live in `systems/realm.ts` and drawing
 * in `passes/realm/helheim.ts`.
 */

/** Where Helheim sits in world space: past Muspelheim. */
import { splitTrail } from "./realm-trail";

export const HELHEIM_X = 140000;
/** Length of the dark descent to Hel's hall. */
export const HELHEIM_LEN = 1150;
/** Half-width of the narrow hall of bone and dark stone. */
export const HEL_HALF = 50;
/** Where Hel stands, and how close the hero comes to bargain. */
export const HEL_Y = HELHEIM_LEN - 90;
export const HEL_REACH = 62;

export function hCenterX(y: number): number {
  return HELHEIM_X + 24 * Math.sin(y / 280);
}

export function helSpot(): { x: number; y: number; z: number } {
  return { x: hCenterX(HEL_Y), y: HEL_Y, z: 0 };
}

export function hStretchAt(y: number): string {
  if (y >= HEL_Y - 120) return "HEL'S HALL";
  if (y < 400) return "THE DEEP ROOT";
  return "THE PALE ROAD";
}

export function onHelheim(x: number, y: number): boolean {
  if (hTrail.active(y)) return hTrail.contains(x, y);
  if (y < -24 || y > HELHEIM_LEN + 20) return false;
  return Math.abs(x - hCenterX(y)) <= (y >= HEL_Y - 120 ? HEL_HALF + 26 : HEL_HALF);
}

export function hProgressAt(y: number): number {
  return Math.min(1, Math.max(0, y / HEL_Y));
}


export const HEL_PACT_Y = 510;
export const hTrail = splitTrail({
  start: 264, end: 768, center: hCenterX, width: HEL_HALF,
  left: [118, 40, 0.47], right: [54, 36, 0.6], labels: ["SALVAGE WOOD", "FIRE -4"],
});
