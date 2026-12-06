/** Constants and small helpers more than one render pass uses. */
import { drawRig, type RigKit, type ShatterStyle } from "../../pixel/rig";
import { foeTable } from "../foes";
import type { FoeKind } from "../models";
import type { WeatherKind } from "../sim";

/** Rig parts for heroes and foes (slice 21): torso is the root; legs hang from the hips. */
/** Shatter character per foe kind: rock slumps heavy and low, flesh tosses high, ember pieces scatter and burn out fast. */
export const DEATH_STYLE: Record<FoeKind, ShatterStyle> = foeTable((_t, look) => look.deathStyle);

/** Where each foe was last drawn, so a kill can shatter the posed rig. */
export interface LiveFoe { kind: FoeKind; cave: boolean; giant?: boolean; kit?: RigKit; x: number; y: number; z: number; yaw: number; xf: ReturnType<typeof drawRig> }

/** Crown sway in world units at full gust for the day's weather (slice 16). Pure. */
export function treeWind(weather: WeatherKind): number {
  return weather === "storm" || weather === "blizzard" ? -4.2 : weather === "squall" ? -3.2 : weather === "breeze" ? -2 : weather === "snow" ? -1.4 : -0.7;
}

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
