/** Constants and small helpers more than one render pass uses. */
import { drawRig, type RigKit, type ShatterStyle } from "../../pixel/rig";
import { foeTable } from "../foes";
import type { FoeKind } from "../models";
export { treeWind } from "../weather";

/** Rig parts for heroes and foes (slice 21): torso is the root; legs hang from the hips. */
/** Shatter character per foe kind: rock slumps heavy and low, flesh tosses high, ember pieces scatter and burn out fast. */
export const DEATH_STYLE: Record<FoeKind, ShatterStyle> = foeTable((_t, look) => look.deathStyle);

/** Where each foe was last drawn, so a kill can shatter the posed rig. */
export interface LiveFoe { kind: FoeKind; cave: boolean; giant?: boolean; kit?: RigKit; x: number; y: number; z: number; yaw: number; xf: ReturnType<typeof drawRig> }

/** Set dressing is small: drawn only nearer than the trees (square test). */
export const DECOR_RADIUS = 225;

/** Loot pop: height above the rest bob `age` ticks after a drop appears (three shrinking hops, then 0). */
export function dropHop(age: number): number {
  if (age < 0 || age >= 42) return 0;
  const hop = Math.floor(age / 14), u = (age % 14) / 14;
  return 14 * Math.pow(0.4, hop) * 4 * u * (1 - u);
}

export const PROP_RADIUS = 325;

/** How long a cave boss's landed blow keeps rippling across the floor, animT ticks. */
export const CAVE_IMPACT_TICKS = 24;

/** Test a prop against the widening sight line from the eye to one character's torso. */
export function blocksSpeaker(
  eye: { ex: number; ey: number; ez: number },
  actor: { x: number; y: number; z: number },
  x: number, y: number, top: number, radius: number,
): boolean {
  const sx = actor.x - eye.ex, sy = actor.y - eye.ey;
  const dx = x - eye.ex, dy = y - eye.ey;
  const length2 = sx * sx + sy * sy;
  if (!length2) return false;
  const t = (dx * sx + dy * sy) / length2;
  if (t < 0 || t >= 1) return false;
  const width = radius + 6 * t;
  const cross = dx * sy - dy * sx;
  return cross * cross <= width * width * length2 && top >= eye.ez + (actor.z + 5 - eye.ez) * t;
}
